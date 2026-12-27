// Decides how much may be sent. WebRTC's own estimate treats any growing delay as a full link, and
// falls to a few percent of a fast one when the receiver merely takes packets in unevenly.
#pragma once
#include <algorithm>
#include <deque>
#include <memory>
#include <optional>
#include <utility>

#include "api/transport/goog_cc_factory.h"
#include "engine.h"
#include "pace.h"

class SteadyRate : public webrtc::NetworkControllerInterface {
  using Update = webrtc::NetworkControlUpdate;
  using Rate = webrtc::DataRate;
  using Time = webrtc::Timestamp;
  using Span = webrtc::TimeDelta;

 public:
  SteadyRate(std::unique_ptr<webrtc::NetworkControllerInterface> inner, webrtc::TargetRateConstraints limits,
             std::shared_ptr<Pace> pace)
      : inner_(std::move(inner)), limits_(limits), pace_(std::move(pace)) {}

  Update OnNetworkAvailability(webrtc::NetworkAvailability m) override {
    Update u = seen(inner_->OnNetworkAvailability(m));
    // At 0.9 and 1.8 Mbps, these would flood a slow link and hold up the first picture on a quick one.
    u.probe_cluster_configs.clear();
    return u;
  }
  Update OnNetworkRouteChange(webrtc::NetworkRouteChange m) override {
    delays_.clear();
    lowest_ = trip_ = {};
    waited_.clear();
    came_ = Time::MinusInfinity();
    arrived_.clear();
    lost_ = 0;
    got_ = webrtc::DataSize::Zero();
    full_ = false;
    before_ = Rate::Zero();
    held_ = Rate::Zero();
    limits_ = m.constraints;
    return seen(inner_->OnNetworkRouteChange(m));
  }
  Update OnProcessInterval(webrtc::ProcessInterval m) override { return steady(inner_->OnProcessInterval(m), m.at_time); }
  Update OnRemoteBitrateReport(webrtc::RemoteBitrateReport m) override { return seen(inner_->OnRemoteBitrateReport(m)); }
  Update OnRoundTripTimeUpdate(webrtc::RoundTripTimeUpdate m) override { return seen(inner_->OnRoundTripTimeUpdate(m)); }
  Update OnSentPacket(webrtc::SentPacket m) override {
    {
      std::lock_guard lock(pace_->mutex);
      pace_->sent(m.send_time.us(), m.sequence_number, m.size.bytes(), underway_.empty());
    }
    underway_.emplace_back(m.send_time, m.size);
    underway_size_ += m.size;
    return seen(inner_->OnSentPacket(m));
  }
  Update OnReceivedPacket(webrtc::ReceivedPacket m) override { return seen(inner_->OnReceivedPacket(m)); }
  Update OnStreamsConfig(webrtc::StreamsConfig m) override { return seen(inner_->OnStreamsConfig(m)); }
  Update OnTargetRateConstraints(webrtc::TargetRateConstraints m) override {
    limits_ = m;
    Update u = inner_->OnTargetRateConstraints(m);
    if (!m.starting_rate) return seen(std::move(u));
    quick_ = *m.starting_rate >= Rate::KilobitsPerSec(3'000);
    held_ = quick_ ? *m.starting_rate : Rate::Zero();
    // This tests twice the speed. With sound and no picture yet, it would be only twice what the sound needs.
    for (auto& p : u.probe_cluster_configs) p.target_data_rate = *m.starting_rate * 2;
    // WebRTC's pacer counts from before the connection. Only a probe, here of one packet, keeps it from sending the
    // whole first picture at once, which overflows the queues of a slow link.
    if (u.probe_cluster_configs.empty()) {
      webrtc::ProbeClusterConfig p;
      p.at_time = m.at_time;
      p.target_data_rate = *m.starting_rate;
      p.target_duration = Span::Millis(1);
      p.target_probe_count = 1;
      p.id = next_id_++;
      u.probe_cluster_configs.push_back(p);
    }
    return seen(std::move(u));
  }
  Update OnTransportLossReport(webrtc::TransportLossReport m) override { return seen(inner_->OnTransportLossReport(m)); }
  Update OnNetworkStateEstimate(webrtc::NetworkStateEstimate m) override { return seen(inner_->OnNetworkStateEstimate(m)); }
  bool SupportsEcnAdaptation() const override { return inner_->SupportsEcnAdaptation(); }

  Update OnTransportPacketsFeedback(webrtc::TransportPacketsFeedback m) override {
    measure(m);
    return steady(inner_->OnTransportPacketsFeedback(m), m.feedback_time);
  }

 private:
  /** The lowest of the values that came during the last ten seconds. */
  struct Lowest {
    Span add(Time now, Span value) {
      if (seconds.empty() || now - seconds.back().first > Span::Seconds(1)) seconds.emplace_back(now, value);
      else seconds.back().second = std::min(seconds.back().second, value);
      if (seconds.size() > 10) seconds.pop_front();
      return least(seconds);
    }
    std::deque<std::pair<Time, Span>> seconds;
  };
  static Span least(const std::deque<std::pair<Time, Span>>& list) {
    return std::min_element(list.begin(), list.end(), [](auto& a, auto& b) { return a.second < b.second; })->second;
  }

  // A packet that waits behind others is late by the length of the queue. When even the fastest of
  // the last ones was late, there is a queue. The two clocks differ by an unknown but constant time.
  void measure(const webrtc::TransportPacketsFeedback& m) {
    const Time now = heard_at_ = m.feedback_time;
    Time newest = Time::MinusInfinity();
    int64_t number = 0;
    Span lowest = Span::Zero(), late = Span::Zero();
    // On the slowest links a single packet already takes long.
    const Span most = std::max(Span::Millis(30), webrtc::DataSize::Bytes(2'400) / rate());
    for (const auto& p : m.packet_feedbacks) {
      if (!p.sent_packet.send_time.IsFinite()) continue;
      answer(p);
      arrived_.push_back({now, p.IsReceived(), p.sent_packet.size});
      lost_ += !p.IsReceived();
      if (p.IsReceived()) got_ += p.sent_packet.size;
      if (!p.IsReceived()) continue;
      const Span delay = p.receive_time - p.sent_packet.send_time;
      delays_.emplace_back(now, delay);
      lowest = lowest_.add(now, delay);
      // The link had no break since the packet before, or this one would not have waited.
      if (came_.IsFinite() && p.receive_time >= came_ && delay - lowest > most) waited_.push_back({now, p.receive_time - came_, p.sent_packet.size});
      came_ = std::max(came_, p.receive_time);
      if (p.sent_packet.send_time < newest) continue;
      newest = p.sent_packet.send_time;
      number = p.sent_packet.sequence_number;
      late = delay - lowest;
    }
    // Of a few packets, two lost by chance would already be many.
    while (!arrived_.empty() && now - arrived_.front().at > (arrived_.size() > 30 ? kSoon : Span::Seconds(3))) {
      lost_ -= !arrived_.front().ok;
      if (arrived_.front().ok) got_ -= arrived_.front().size;
      arrived_.pop_front();
    }
    if (newest.IsFinite()) tell(now, newest, number, late);
    // Within a picture, packets wait for each other. That is no queue, so look at the start of several.
    const Span recent = std::clamp(Span::Seconds(3 * pace_->last_seconds), Span::Millis(200), Span::Seconds(1));
    while (!delays_.empty() && now - delays_.front().first > recent) delays_.pop_front();
    Span busy = Span::Zero();
    for (const auto& w : waited_) busy += w.gap;
    while (!waited_.empty() && (now - waited_.front().at > Span::Seconds(3) || (busy > Span::Seconds(1) && waited_.size() > 10))) {
      busy -= waited_.front().gap;
      waited_.pop_front();
    }
    if (delays_.empty()) return;
    queue_ = least(delays_) - least(lowest_.seconds);
    worst_ = std::max(worst_, queue_);
    // The first picture is alone on the link, so its own packets show at once when that is slower than expected.
    waiting_ = queue_ > most || (!pace_->known && !carried().IsZero());
    // Bad radio loses packets at any speed.
    full_ = waiting_ || (arrived_.size() > 20 && loss() > 0.2);
    if (full_ && now - full_at_ > kSoon) full_since_ = now;
    if (full_) full_at_ = now;
  }

  // What left after the newest packet that arrived is still underway, except for what the link has carried since.
  void tell(Time now, Time newest, int64_t number, Span late) {
    while (!underway_.empty() && underway_.front().first <= newest) {
      underway_size_ -= underway_.front().second;
      underway_.pop_front();
    }
    const Span trip = trip_.add(now, now - newest);
    // Networks are never quite even.
    const Span carried = now - newest - std::max(Span::Zero(), late - Span::Millis(20));
    const Time busy = now + std::max(Span::Zero(), underway_size_ / rate() - carried);
    std::lock_guard lock(pace_->mutex);
    pace_->heard(now.us(), busy.us(), underway_.empty() ? 0 : underway_.front().first.us(), number, trip.seconds<double>(),
                 got_.bytes());
  }

  // How fast the packets of our own probe arrived. Networks deliver unevenly, so this waits for most of them, and what
  // one probe shows must not contradict the one before, nor count for more than twice the speed so far.
  void answer(const webrtc::PacketResult& p) {
    const auto& sent = p.sent_packet;
    if (sent.pacing_info.probe_cluster_id != next_id_ - 1) return;
    probe_left_ -= sent.size;
    if (!p.IsReceived()) return;
    if (!probed_++) {
      first_sent_ = sent.send_time;
      first_came_ = p.receive_time;
      return;
    }
    probe_size_ += sent.size;
    const Span took = std::max({sent.send_time - first_sent_, p.receive_time - first_came_, Span::Millis(5)});
    if (probed_ < 4 || probe_left_ > webrtc::DataSize::Zero()) return;
    answer_ = probe_size_ / took * 0.85;
    found_ = std::min({answer_, limit_, asked_from_ * 2});
    if (answer_ > limit_ * 1.2) pause_ = kSoon;
  }

  /** What the link carries, as far as waiting packets have shown it, or zero. */
  Rate carried() const {
    if (waited_.size() < 5) return Rate::Zero();
    // Mobile networks and wifi stall now and then, so the longest gap does not count.
    const auto longest = std::max_element(waited_.begin(), waited_.end(), [](auto& a, auto& b) { return a.gap < b.gap; });
    Span time = Span::Zero() - longest->gap;
    webrtc::DataSize size = webrtc::DataSize::Zero();
    for (const auto& w : waited_) {
      time += w.gap;
      if (&w != &*longest) size += w.size;
    }
    return time < Span::Millis(20) ? Rate::Zero() : size / time * 0.95;
  }

  Rate rate() const { return std::max(said_.target_rate, Rate::KilobitsPerSec(30)); }
  double loss() const { return arrived_.empty() ? 0 : double(lost_) / arrived_.size(); }

  Update seen(Update u) {
    if (u.target_rate) {
      said_ = *u.target_rate;
      target_ = said_.target_rate;
    }
    if (u.pacer_config) u.pacer_config = pacer(u.pacer_config->at_time);
    // WebRTC may insist on less for long, for example after a loss.
    if (target_ >= held_ * 0.9 && !(full_ && target_ > held_)) return u;
    if (u.target_rate) return say(std::move(u), u.target_rate->at_time);
    if (u.pacer_config) return say(std::move(u), u.pacer_config->at_time);
    return u;
  }

  Update steady(Update u, Time now) {
    if (u.target_rate) u = seen(std::move(u));
    if (!underway_.empty()) silent_ = std::max(silent_, now - std::max(heard_at_, underway_.front().first));
    if (now - noted_at_ > Span::Seconds(1)) {
      if (!delays_.empty())
        note("WebRTC wants %.1f Mbps, set %.1f, longest queue %.0f ms, lost %.1f%%, kept up %d times, silent %.0f ms, dropped %d",
             target_.bps() / 1e6, said_.target_rate.bps() / 1e6, worst_.ms<double>(), 100 * loss(), kept_, silent_.ms<double>(),
             pace_->dropped.exchange(0));
      noted_at_ = now;
      worst_ = silent_ = Span::Zero();
      kept_ = 0;
    }
    if (delays_.empty() || target_.IsZero()) return u;
    if (full_) {
      if (held_ > target_) before_ = std::max(before_, held_);
      // WebRTC takes what was sent lately for what the link carries, and a desktop sends little most of the time.
      const Rate real = carried(), aim = real.IsZero() ? target_ : std::min(real, limits_.max_data_rate.value_or(Rate::PlusInfinity()));
      // The last search found too much.
      const bool wrong = now - rose_at_ < least(trip_.seconds) + Span::Seconds(1) && (waiting_ || loss() > 0.4);
      if (wrong) rose_at_ = Time::MinusInfinity();
      if (!pace_->known || held_ <= aim) {
        held_ = pace_->known ? aim : std::min(aim, target_);
      } else if (wrong) {
        held_ = std::min(held_, std::max(aim, rose_from_));
      } else if (now - fell_at_ > Span::Millis(250)) {
        held_ = std::max(aim, held_ * 0.8);
        fell_at_ = now;
      }
      // Much is lost and what is sent does not fit: send only what arrives.
      const Rate got = arrived_.empty() ? Rate::Zero() : got_ / std::max(kSoon, now - arrived_.front().at);
      if (real.IsZero() && loss() > 0.1 && now - full_since_ > kSoon && got < target_ * 0.8 && got > target_ * 0.7 * (1 - loss())) held_ = got * 0.9;
      held_ = std::max(held_, Rate::KilobitsPerSec(30));
      found_ = Rate::Zero();
      pause_ = kSoon;
      if (wrong || (!real.IsZero() && held_ < kSlow)) {
        // This showed as well what the link can do, and the slowest have no room for a search.
        rest_until_ = now + Span::Seconds(8);
        asked_from_ = held_;
      }
      if (target_ > held_) correct(now);
      return say(std::move(u), now);
    }
    const Rate was = held_;
    held_ = std::max({held_, target_, std::min(found_, limits_.max_data_rate.value_or(Rate::PlusInfinity()))});
    found_ = Rate::Zero();
    if (held_ > was * 1.3 && !was.IsZero()) {
      rose_at_ = now;
      rose_from_ = was;
    }
    if (held_ >= before_) before_ = Rate::Zero();
    if (target_ >= held_ * 0.9) return probe(std::move(u), now);
    // It fell although no queue has formed, or a probe found more. Put it back.
    if (now - put_at_ > kSoon) correct(now);
    return probe(say(std::move(u), now), now);
  }

  /** WebRTC goes on from the rate that was found here. Its own new probes would delay ours, so they are left out. */
  void correct(Time now) {
    put_at_ = now;
    kept_++;
    webrtc::TargetRateConstraints c = limits_;
    c.at_time = now;
    c.starting_rate = held_;
    const Update back = inner_->OnTargetRateConstraints(c);
    if (back.target_rate) target_ = back.target_rate->target_rate;
  }

  Update say(Update u, Time now) {
    said_.at_time = now;
    said_.target_rate = held_;
    u.target_rate = said_;
    u.pacer_config = pacer(now);
    return u;
  }

  // A slow link should not get a picture much faster than it carries it, or its queue overflows and the growing delay
  // looks like a full link. For the first picture the speed is only a guess, so that one may be a little quicker.
  webrtc::PacerConfig pacer(Time now) const {
    const Rate rate = std::max({held_, target_, Rate::KilobitsPerSec(30)});
    return webrtc::PacerConfig::Create(now, rate * std::clamp(rate.bps<double>() / 5e5, pace_->known ? 1.1 : 1.5, 2.5), Rate::Zero());
  }

  // WebRTC looks for more room only while little is sent. A picture that fills a low rate would keep
  // it low for many seconds, so ask here as well: a few packets show what the link can do.
  Update probe(Update u, Time now) {
    // WebRTC's own probes are too short for networks that deliver unevenly, and often start from too little.
    if (quick_ || pace_->known) u.probe_cluster_configs.clear();
    if (!pace_->known) return u;
    const Rate most = limits_.max_data_rate.value_or(Rate::PlusInfinity());
    // The answer to the last one must be in.
    if (now - probed_at_ < std::max(pause_, least(trip_.seconds) + Span::Millis(300)) || now - full_at_ < kSoon || now < rest_until_ ||
        now - heard_at_ > Span::Seconds(1) || held_ > most * 0.8)
      return u;
    const Rate rate = std::max(held_ * 3.0, before_ * 1.2);
    // When the last one found nothing more, ask less often. A slow link needs half a second for it.
    const bool slow = held_ < kSlow;
    pause_ = answer_.IsZero() || held_ > asked_from_ * 1.2 || held_ < asked_from_ * 0.8 ? kSoon : std::clamp(pause_ * 2, Span::Seconds(slow ? 8 : 1), Span::Seconds(slow ? 30 : 8));
    asked_from_ = held_;
    probed_at_ = now;
    webrtc::ProbeClusterConfig p;
    p.at_time = now;
    p.target_data_rate = std::min(rate, most);
    before_ = before_ * 0.7;  // Trust the past less each time.
    // As fast as it was sent says nothing about a limit.
    limit_ = answer_.IsZero() || answer_ > probe_rate_ * 0.75 ? Rate::PlusInfinity() : answer_ * 1.1;
    answer_ = Rate::Zero();
    probe_rate_ = p.target_data_rate;
    probed_ = 0;
    probe_size_ = webrtc::DataSize::Zero();
    // With fewer packets the answer says little. The longer it takes, the more should come of it.
    const double size = slow ? 6'000 : 12'000 * std::clamp(least(trip_.seconds) / Span::Millis(400), 1.0, 2.0);
    p.target_duration = std::max(Span::Millis(15), webrtc::DataSize::Bytes(size) / p.target_data_rate);
    probe_left_ = p.target_data_rate * p.target_duration * 0.8;
    p.min_probe_delta = Span::Millis(2);
    p.target_probe_count = 5;
    p.id = next_id_++;
    u.probe_cluster_configs.push_back(p);
    return u;
  }

  static constexpr Span kSoon = Span::Millis(500);
  static constexpr Rate kSlow = Rate::KilobitsPerSec(333);
  const std::unique_ptr<webrtc::NetworkControllerInterface> inner_;
  webrtc::TargetRateConstraints limits_;
  const std::shared_ptr<Pace> pace_;
  std::deque<std::pair<Time, webrtc::DataSize>> underway_;  // What left after the newest packet that arrived.
  webrtc::DataSize underway_size_ = webrtc::DataSize::Zero();
  std::deque<std::pair<Time, Span>> delays_;
  Lowest lowest_, trip_;
  Span queue_ = Span::Zero(), worst_ = Span::Zero(), silent_ = Span::Zero();
  struct Arrival {
    Time at;
    bool ok;
    webrtc::DataSize size;
  };
  std::deque<Arrival> arrived_;
  struct Wait {
    Time at;
    Span gap;
    webrtc::DataSize size;
  };
  std::deque<Wait> waited_;  // Packets that waited behind others, and how long after those they arrived.
  Time came_ = Time::MinusInfinity();
  int lost_ = 0, probed_ = 0;
  webrtc::DataSize got_ = webrtc::DataSize::Zero(), probe_size_ = webrtc::DataSize::Zero(), probe_left_ = webrtc::DataSize::Zero();
  webrtc::TargetTransferRate said_;
  Span pause_ = kSoon;
  Rate asked_from_ = Rate::Zero();
  bool quick_ = false, full_ = false, waiting_ = false;
  Rate target_ = Rate::Zero(), held_ = Rate::Zero(), before_ = Rate::Zero(), found_ = Rate::Zero(), rose_from_ = Rate::Zero(),
       answer_ = Rate::Zero(), limit_ = Rate::PlusInfinity(), probe_rate_ = Rate::Zero();
  Time first_sent_ = Time::Zero(), first_came_ = Time::Zero(), full_since_ = Time::MinusInfinity();
  Time full_at_ = Time::MinusInfinity(), probed_at_ = Time::MinusInfinity(), noted_at_ = Time::MinusInfinity(),
       put_at_ = Time::MinusInfinity(), fell_at_ = Time::MinusInfinity(), rose_at_ = Time::MinusInfinity(), rest_until_ = Time::MinusInfinity(),
       heard_at_ = Time::MinusInfinity();
  int next_id_ = 1'000'000, kept_ = 0;  // WebRTC numbers its own probes from 1.
};

class SteadyRates : public webrtc::NetworkControllerFactoryInterface {
 public:
  explicit SteadyRates(std::function<std::shared_ptr<Pace>()> pace) : pace_(std::move(pace)) {}
  std::unique_ptr<webrtc::NetworkControllerInterface> Create(webrtc::NetworkControllerConfig config) override {
    const auto limits = config.constraints;
    return std::make_unique<SteadyRate>(inner_.Create(config), limits, pace_());
  }
  webrtc::TimeDelta GetProcessInterval() const override { return inner_.GetProcessInterval(); }

 private:
  const std::function<std::shared_ptr<Pace>()> pace_;  // Of the session that is starting.
  webrtc::GoogCcNetworkControllerFactory inner_;
};
