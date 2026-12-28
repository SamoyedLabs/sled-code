// One process serves every session, one at a time. Everything about a session happens on the
// signaling thread, so nothing here needs a lock except the pictures, which come from other threads.
#include <winsock2.h>
#include <windows.h>
#include <timeapi.h>
#include <winrt/base.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <map>
#include <mutex>
#include <optional>
#include <thread>

#include "api/audio/create_audio_device_module.h"
#include "api/audio/builtin_audio_processing_builder.h"
#include "api/audio_codecs/builtin_audio_decoder_factory.h"
#include "api/audio_codecs/builtin_audio_encoder_factory.h"
#include "api/async_dns_resolver.h"
#include "api/create_modular_peer_connection_factory.h"
#include "api/enable_media.h"
#include "api/environment/environment_factory.h"
#include "api/field_trials_view.h"
#include "api/jsep.h"
#include "api/make_ref_counted.h"
#include "api/notifier.h"
#include "api/peer_connection_interface.h"
#include "api/stats/rtcstats_objects.h"
#include "api/task_queue/pending_task_safety_flag.h"
#include "api/video/i420_buffer.h"
#include "api/video_codecs/sdp_video_format.h"
#include "api/video_codecs/video_decoder_factory.h"
#include "api/video_codecs/video_encoder.h"
#include "api/video_codecs/video_encoder_factory.h"
#include "engine.h"
#include "media/base/adapted_video_track_source.h"
#include "modules/video_coding/include/video_codec_interface.h"
#include "modules/video_coding/include/video_error_codes.h"
#include "p2p/base/basic_packet_socket_factory.h"
#include "p2p/client/basic_port_allocator.h"
#include "rtc_base/network.h"
#include "rtc_base/rtc_certificate_generator.h"
#include "rtc_base/ssl_adapter.h"
#include "rtc_base/ssl_fingerprint.h"
#include "rtc_base/thread.h"
#include "rtc_base/time_utils.h"
#include "pace.h"
#include "rate.h"
#include "sound.h"

using namespace webrtc;

namespace {
constexpr size_t kMaxDescription = 65536, kMaxCandidates = 64;

struct Quality {
  int bitrate, fps, longest_side;
  int full, slow;  // How blurry pictures get before they become fewer. See pace.h.
};
Quality quality_named(const std::string& name) {
  if (name == "smooth") return {60'000'000, 120, 4096, 34, 44};
  if (name == "saver") return {2'500'000, 30, 1600, 32, 40};
  return {40'000'000, 120, 4096, 28, 36};
}

// ---- Pictures ----

/** What the encoder and the session tell each other. */
struct Link {
  Pace pace;
  std::atomic<int> qp{-1};
  std::atomic<uint32_t> bps{0};
  std::atomic<uint64_t> encoded{0}, captured{0}, encode_us{0}, bytes{0};
  std::atomic<bool> high{true};  // The profile that this viewer will use.
  std::mutex mutex;
  std::unique_ptr<Encoder> warm;  // Started before the viewer has connected, because that is slow.
  int warm_width = 0, warm_height = 0;
  bool warm_high = true;
};
std::mutex current_mutex;
std::shared_ptr<Link> current_link;  // of the only session, for encoders that WebRTC creates.

class Picture : public VideoFrameBuffer {
 public:
  Picture(std::shared_ptr<const Frame> frame, bool repeated, bool whole)
      : frame(std::move(frame)), repeated(repeated), whole(whole) {}
  Type type() const override { return Type::kNative; }
  int width() const override { return frame->width; }
  int height() const override { return frame->height; }
  // Only reached if WebRTC wants pixels on the CPU, which this engine never asks for.
  scoped_refptr<I420BufferInterface> ToI420() override {
    auto black = I420Buffer::Create(width(), height());
    I420Buffer::SetBlack(black.get());
    return black;
  }
  const std::shared_ptr<const Frame> frame;
  const bool repeated;
  const bool whole;  // Whether it has to make sense without the ones before.
};

class Source : public AdaptedVideoTrackSource {
 public:
  explicit Source(std::function<void()> refresh) : refresh_(std::move(refresh)) {}
  bool is_screencast() const override { return false; }
  std::optional<bool> needs_denoising() const override { return false; }
  SourceState state() const override { return kLive; }
  bool remote() const override { return false; }
  void RequestRefreshFrame() override {
    std::lock_guard lock(mutex_);
    if (refresh_) refresh_();
  }
  // WebRTC can keep this longer than the feed behind it.
  void detach() {
    std::lock_guard lock(mutex_);
    refresh_ = nullptr;
  }
  void push(std::shared_ptr<const Frame> frame, bool repeated, bool whole) {
    OnFrame(VideoFrame::Builder()
                .set_video_frame_buffer(make_ref_counted<Picture>(std::move(frame), repeated, whole))
                .set_timestamp_us(TimeMicros())
                .set_rotation(kVideoRotation_0)
                .build());
  }

 private:
  std::mutex mutex_;
  std::function<void()> refresh_;
};

// Hands WebRTC the newest picture once the link has carried the ones before it, and repeats the last one while the
// screen is still: Windows then sends nothing, but a repeat gets sharper and lets a viewer that lost data recover.
class Feed {
 public:
  Feed(std::shared_ptr<Link> link, Graphics& graphics, Quality quality)
      : link_(std::move(link)), pace_(link_->pace), graphics_(graphics), quality_(quality),
        source_(make_ref_counted<Source>([this] {
          std::lock_guard lock(pace_.mutex);
          pace_.fresh = true;
          pace_.woken.notify_all();
        })) {
    timeBeginPeriod(1);  // Otherwise a wait can take 15 ms longer.
    thread_ = std::thread([this] { run(); });
  }
  ~Feed() {
    source_->detach();
    {
      std::lock_guard lock(pace_.mutex);
      stop_ = true;
      pace_.woken.notify_all();
    }
    thread_.join();
    timeEndPeriod(1);
  }
  const scoped_refptr<Source>& source() const { return source_; }

  void picture(std::shared_ptr<const Frame> frame) {
    bool first;
    link_->captured++;
    {
      std::lock_guard lock(pace_.mutex);
      first = !latest_;
      latest_ = std::move(frame);
      pace_.fresh = true;
      changed_ = TimeMicros();
      if (first) note("first picture %dx%d", latest_->width, latest_->height);
    }
    // Otherwise the thread below sends it when it is time. Before the first one it prepares the encoder.
    if (first || !advance()) pace_.woken.notify_all();
  }

  /** Says what size to expect, so that the encoder is ready before the first picture. */
  void expect(std::shared_ptr<const Frame> blank) {
    std::lock_guard lock(pace_.mutex);
    blank_ = std::move(blank);
    pace_.woken.notify_all();
  }

 private:
  /** Sends the newest picture if it is time. */
  bool advance() {
    std::lock_guard one_at_a_time(sending_);
    std::shared_ptr<const Frame> frame;
    bool repeated, whole;
    {
      std::lock_guard lock(pace_.mutex);
      const int64_t now = TimeMicros();
      if (stop_ || !latest_ || pace_.due(now, changed_) > now) return false;
      repeated = !std::exchange(pace_.fresh, false);
      whole = pace_.hand_over(now);
      frame = latest_;
    }
    source_->push(std::move(frame), repeated, whole);
    return true;
  }

  void run() {
    std::unique_lock lock(pace_.mutex);
    while (!stop_) {
      if (auto frame = latest_ ? latest_ : blank_; frame && !pace_.is_connected()) warm_up(lock, frame);
      const int64_t now = TimeMicros(), due = latest_ ? pace_.due(now, changed_) : now + 1'000'000;
      if (stop_) break;
      if (due > now) {
        pace_.woken.wait_for(lock, std::chrono::microseconds(due - now));
        continue;
      }
      lock.unlock();
      advance();
      lock.lock();
    }
  }

  // Opening an encoder takes longer than connecting, so do it with the first picture.
  void warm_up(std::unique_lock<std::mutex>& lock, std::shared_ptr<const Frame> frame) {
    {
      std::lock_guard shared(link_->mutex);
      if (link_->warm && link_->warm_width == frame->width && link_->warm_height == frame->height) return;
    }
    if (tried_width_ == frame->width && tried_height_ == frame->height) return;
    tried_width_ = frame->width;
    tried_height_ = frame->height;
    lock.unlock();
    auto encoder = graphics_.encoder();
    Encoded out;
    const uint32_t bps = std::min(quality_.bitrate, 8'000'000);
    const bool high = link_->high;
    if (encoder->start(frame->width, frame->height, bps, high) && encoder->encode(*frame, true, out)) {
      note("encoder ready");
      std::lock_guard shared(link_->mutex);
      link_->warm = std::move(encoder);
      link_->warm_width = frame->width;
      link_->warm_height = frame->height;
      link_->warm_high = high;
    }
    lock.lock();
  }

  const std::shared_ptr<Link> link_;
  Pace& pace_;  // Its mutex also guards what follows.
  Graphics& graphics_;
  const Quality quality_;
  std::shared_ptr<const Frame> latest_, blank_;
  bool stop_ = false;
  int64_t changed_ = 0;
  int tried_width_ = 0, tried_height_ = 0;
  std::mutex sending_;  // Taken before the other one, so that no older picture overtakes a newer one.
  const scoped_refptr<Source> source_;
  std::thread thread_;
};

// ---- Encoder ----

class H264 : public VideoEncoder {
 public:
  H264(Graphics& graphics, std::shared_ptr<Link> link, bool high)
      : graphics_(graphics), link_(std::move(link)), high_(high) {}
  int InitEncode(const VideoCodec* codec, const Settings&) override {
    if (!codec || codec->width < 2 || codec->height < 2) return WEBRTC_VIDEO_CODEC_ERR_PARAMETER;
    width_ = codec->width;
    height_ = codec->height;
    bps_ = std::max(100u, codec->startBitrate) * 1000;
    first_ = true;
    encoder_ = nullptr;
    {
      std::lock_guard lock(link_->mutex);
      if (link_->warm && link_->warm_high == high_ && link_->warm_width == width_ && link_->warm_height == height_)
        encoder_ = std::move(link_->warm);
      link_->warm = nullptr;
    }
    const bool warm = encoder_ != nullptr;
    if (!warm) {
      encoder_ = graphics_.encoder();
      if (!encoder_->start(width_, height_, bps_, high_)) {
        // At a normal size this means trouble with the driver, which the app's other engine avoids.
        if (width_ >= 160 && height_ >= 64 && width_ <= 4096 && height_ <= 4096) give_up("no encoder");
        encoder_ = nullptr;
        return WEBRTC_VIDEO_CODEC_ERROR;
      }
    }
    note("encoder %dx%d %u kbps%s%s", width_, height_, bps_ / 1000, high_ ? " high" : "", warm ? " warm" : "");
    return WEBRTC_VIDEO_CODEC_OK;
  }
  int32_t RegisterEncodeCompleteCallback(EncodedImageCallback* callback) override {
    callback_ = callback;
    return WEBRTC_VIDEO_CODEC_OK;
  }
  int32_t Release() override {
    encoder_ = nullptr;
    return WEBRTC_VIDEO_CODEC_OK;
  }
  void SetRates(const RateControlParameters& p) override {
    const uint32_t bps = p.bitrate.get_sum_bps();
    paused_ = bps == 0;
    link_->bps = bps;
    if (!paused_) bps_ = bps;
    std::lock_guard lock(link_->pace.mutex);
    link_->pace.allow(TimeMicros(), bps);
  }
  int32_t Encode(const VideoFrame& frame, const std::vector<VideoFrameType>* types) override {
    if (!encoder_ || !callback_) return WEBRTC_VIDEO_CODEC_UNINITIALIZED;
    if (paused_ || frame.video_frame_buffer()->type() != VideoFrameBuffer::Type::kNative)
      return WEBRTC_VIDEO_CODEC_NO_OUTPUT;
    const auto& picture = static_cast<const Picture&>(*frame.video_frame_buffer());
    const int64_t began = TimeMicros();
    // On a slow link the viewer asks again before the last one can have arrived.
    const bool asked = types && !types->empty() && (*types)[0] == VideoFrameType::kVideoFrameKey;
    const bool key = first_ || picture.whole || (asked && began > key_until_);
    // Right after a resize, one picture can still have the old size.
    if (picture.width() != width_ || picture.height() != height_) return WEBRTC_VIDEO_CODEC_NO_OUTPUT;
    Pace& pace = link_->pace;
    double seconds;
    {
      std::lock_guard lock(pace.mutex);
      pace.begun();
      seconds = pace.budget(began, picture.repeated, double(width_) * height_);
    }
    // The tenth that stays free, see Pace::allow.
    encoder_->allow(seconds, bps_ / 10 * 9);
    if (!encoder_->encode(*picture.frame, key, out_)) {
      if (++failures_ == 10) give_up("encoding keeps failing");
      first_ = true;
      return WEBRTC_VIDEO_CODEC_ERROR;
    }
    failures_ = 0;
    const int64_t now = TimeMicros();
    link_->encode_us += now - began;
    link_->bytes += out_.bytes.size();
    link_->qp = out_.qp;
    first_ = false;
    {
      std::lock_guard lock(pace.mutex);
      pace.encoded(now, out_.bytes.size(), out_.qp, picture.repeated, key);
      if (key) key_until_ = now + int64_t((pace.last_seconds + 2 * pace.trip() + 0.1) * 1e6);
    }
    if (!link_->encoded++) note("first encoded picture, %zu bytes", out_.bytes.size());
    EncodedImage image;
    image.SetEncodedData(EncodedImageBuffer::Create(out_.bytes.data(), out_.bytes.size()));
    image._encodedWidth = width_;
    image._encodedHeight = height_;
    image.SetRtpTimestamp(frame.rtp_timestamp());
    image.ntp_time_ms_ = frame.ntp_time_ms();
    image.capture_time_ms_ = frame.render_time_ms();
    image.qp_ = out_.qp;
    image.SetFrameType(key ? VideoFrameType::kVideoFrameKey : VideoFrameType::kVideoFrameDelta);
    image.SetPlayoutDelay(VideoPlayoutDelay::Minimal());
    CodecSpecificInfo info;
    info.codecType = kVideoCodecH264;
    info.codecSpecific.H264.packetization_mode = H264PacketizationMode::NonInterleaved;
    info.codecSpecific.H264.temporal_idx = 0xff;
    info.codecSpecific.H264.idr_frame = key;
    callback_->OnEncodedImage(image, &info);
    return WEBRTC_VIDEO_CODEC_OK;
  }
  EncoderInfo GetEncoderInfo() const override {
    EncoderInfo info;
    info.supports_native_handle = true;
    info.implementation_name = "sled-nvenc";
    info.scaling_settings = ScalingSettings::kOff;
    info.is_hardware_accelerated = true;
    info.has_trusted_rate_controller = true;
    // Leaving out enable_cpu_overuse_detection = false: this library version then crashes.
    info.supports_simulcast = false;
    info.preferred_pixel_formats = {VideoFrameBuffer::Type::kNative};
    return info;
  }

 private:
  Graphics& graphics_;
  const std::shared_ptr<Link> link_;
  const bool high_;
  std::unique_ptr<Encoder> encoder_;
  EncodedImageCallback* callback_ = nullptr;
  Encoded out_;
  int width_ = 0, height_ = 0;
  uint32_t bps_ = 0;
  int64_t key_until_ = 0;
  int failures_ = 0;
  bool first_ = true, paused_ = false;
};

std::string profile_of(const SdpVideoFormat& format) {
  const auto found = format.parameters.find("profile-level-id");
  return found == format.parameters.end() ? "42e01f" : found->second;
}

class Encoders : public VideoEncoderFactory {
 public:
  explicit Encoders(Graphics& graphics) : graphics_(graphics) {}
  std::vector<SdpVideoFormat> GetSupportedFormats() const override {
    std::vector<SdpVideoFormat> formats;
    // Browsers ask for High and Apple's devices for Constrained High.
    for (const char* profile : {"640034", "640c34", "42e034", "420034"})
      formats.push_back(SdpVideoFormat("H264", {{"profile-level-id", profile},
                                                {"level-asymmetry-allowed", "1"},
                                                {"packetization-mode", "1"}}));
    return formats;
  }
  std::unique_ptr<VideoEncoder> Create(const Environment&, const SdpVideoFormat& format) override {
    std::lock_guard lock(current_mutex);
    return std::make_unique<H264>(graphics_, current_link ? current_link : std::make_shared<Link>(),
                                  profile_of(format).starts_with("64"));
  }

 private:
  Graphics& graphics_;
};

class NoDecoders : public VideoDecoderFactory {
 public:
  std::vector<SdpVideoFormat> GetSupportedFormats() const override { return {}; }
  std::unique_ptr<VideoDecoder> Create(const Environment&, const SdpVideoFormat&) override { return nullptr; }
};

// ---- Sound ----

class SoundSource : public Notifier<AudioSourceInterface> {
 public:
  SourceState state() const override { return kLive; }
  bool remote() const override { return false; }
  bool is_external_source() const override { return true; }
  const AudioOptions options() const override {
    AudioOptions plain;  // Voice clean-up would spoil music.
    plain.echo_cancellation = plain.auto_gain_control = plain.noise_suppression = plain.highpass_filter = false;
    return plain;
  }
  void AddSink(AudioTrackSinkInterface* sink) override {
    std::lock_guard lock(mutex_);
    sinks_.push_back(sink);
  }
  void RemoveSink(AudioTrackSinkInterface* sink) override {
    std::lock_guard lock(mutex_);
    std::erase(sinks_, sink);
  }
  void push(const int16_t* samples, size_t frames) {
    std::lock_guard lock(mutex_);
    for (auto* sink : sinks_) sink->OnData(samples, 16, 48000, 2, frames, TimeMillis());
  }

 private:
  std::mutex mutex_;
  std::vector<AudioTrackSinkInterface*> sinks_;
};

// ---- Descriptions ----

std::vector<std::string> lines_of(const std::string& text) {
  std::vector<std::string> lines;
  for (size_t at = 0; at < text.size();) {
    size_t end = text.find('\n', at);
    if (end == std::string::npos) end = text.size();
    std::string line = text.substr(at, end - at);
    if (!line.empty() && line.back() == '\r') line.pop_back();
    lines.push_back(std::move(line));
    at = end + 1;
  }
  return lines;
}

std::string lower(std::string text) {
  for (char& c : text)
    if (c >= 'A' && c <= 'Z') c += 32;
  return text;
}

/** The only certificate a description names, or nothing. The rules of desktopFingerprint in rtc.ts. */
std::string fingerprint_of(const std::string& sdp) {
  std::string found;
  for (const auto& line : lines_of(sdp)) {
    if (!lower(line.substr(0, 14)).starts_with("a=fingerprint:")) continue;
    if (!found.empty() && found != line) return "";
    found = line;
  }
  const std::string start = "a=fingerprint:sha-256 ";
  found = lower(found);
  if (found.size() != start.size() + 95 || !found.starts_with(start)) return "";
  for (size_t i = start.size(), k = 0; i < found.size(); i++, k++)
    if (k % 3 == 2 ? found[i] != ':' : !std::isxdigit(static_cast<unsigned char>(found[i]))) return "";
  return found.substr(start.size());
}

struct Offer {
  std::string sdp;
  bool audio = false;
  bool high = true;  // The best profile that the viewer knows.
};

// Accepts one video, then perhaps one sound, and data channels. The answer keeps the viewer's order of
// codecs, which often starts with the weakest profile, so this puts the best first.
std::optional<Offer> read_offer(const std::string& sdp) {
  if (sdp.size() > kMaxDescription || fingerprint_of(sdp).empty()) return std::nullopt;
  auto lines = lines_of(sdp);
  std::vector<std::string> kinds;
  std::map<std::string, std::string> codecs, parameters;  // by payload type, of the video
  size_t video = 0, candidates = 0;
  std::string opus;
  for (size_t i = 0; i < lines.size(); i++) {
    const std::string& line = lines[i];
    if (line.starts_with("m=")) {
      kinds.push_back(line.substr(2, line.find(' ') - 2));
      if (kinds.back() == "video") video = i;
    }
    candidates += line.starts_with("a=candidate:");
    if (kinds.empty()) continue;
    const size_t space = line.find(' ');
    if (space == std::string::npos) continue;
    if (line.starts_with("a=rtpmap:")) {
      const std::string type = line.substr(9, space - 9), codec = lower(line.substr(space + 1));
      if (kinds.back() == "video") codecs[type] = codec;
      if (kinds.back() == "audio" && codec.starts_with("opus/48000")) opus = type;
    }
    if (line.starts_with("a=fmtp:") && kinds.back() == "video")
      parameters[line.substr(7, space - 7)] = lower(line.substr(space + 1));
  }
  std::vector<std::string> media;
  for (const auto& kind : kinds)
    if (kind != "application") media.push_back(kind);
  if (candidates > kMaxCandidates || kinds.size() - media.size() > 1 || media.empty() || media.size() > 2 ||
      media[0] != "video" || (media.size() == 2 && media[1] != "audio"))
    return std::nullopt;

  auto rank = [&](const std::string& type) {
    const auto codec = codecs.find(type);
    const auto fmtp = parameters.find(type);
    if (codec == codecs.end() || codec->second != "h264/90000" || fmtp == parameters.end() ||
        fmtp->second.find("packetization-mode=1") == std::string::npos)
      return 3;
    const size_t at = fmtp->second.find("profile-level-id=");
    const std::string profile = at == std::string::npos ? "" : fmtp->second.substr(at + 17, 2);
    return profile == "64" ? 0 : profile == "42" ? 1 : 2;
  };
  std::vector<std::string> words;
  for (size_t at = 0; at <= lines[video].size();) {
    size_t end = lines[video].find(' ', at);
    if (end == std::string::npos) end = lines[video].size();
    words.push_back(lines[video].substr(at, end - at));
    at = end + 1;
  }
  if (words.size() < 4) return std::nullopt;
  std::stable_sort(words.begin() + 3, words.end(),
                   [&](const auto& a, const auto& b) { return rank(a) < rank(b); });
  if (rank(words[3]) > 1) return std::nullopt;
  lines[video] = words[0];
  for (size_t i = 1; i < words.size(); i++) lines[video] += " " + words[i];

  Offer offer{"", media.size() == 2, rank(words[3]) == 0};
  for (auto& line : lines) {
    if (!opus.empty() && line.starts_with("a=fmtp:" + opus + " ") && line.find("stereo=") == std::string::npos)
      line += ";stereo=1";
    if (!line.empty()) offer.sdp += line + "\r\n";
  }
  return offer;
}

PeerConnectionInterface::RTCConfiguration configure(PeerConnectionInterface::RTCConfiguration config,
                                                    const Command& c) {
  config.servers.clear();
  for (const auto& server : c.servers) {
    PeerConnectionInterface::IceServer s;
    s.urls = server.urls;
    s.username = server.username;
    s.password = server.credential;
    config.servers.push_back(s);
  }
  config.type = c.relay_only ? PeerConnectionInterface::kRelay : PeerConnectionInterface::kAll;
  config.bundle_policy = PeerConnectionInterface::kBundlePolicyMaxBundle;
  config.sdp_semantics = SdpSemantics::kUnifiedPlan;
  return config;
}

// ---- Sessions ----

template <class Interface>
struct Done : Interface {
  explicit Done(std::function<void(bool)> then) : then(std::move(then)) {}
  void report(const RTCError& e) {
    if (!e.ok()) note("description: %s", e.message());
    then(e.ok());
  }
  const std::function<void(bool)> then;
};
struct LocalDone : Done<SetLocalDescriptionObserverInterface> {
  using Done::Done;
  void OnSetLocalDescriptionComplete(RTCError e) override { report(e); }
};
struct RemoteDone : Done<SetRemoteDescriptionObserverInterface> {
  using Done::Done;
  void OnSetRemoteDescriptionComplete(RTCError e) override { report(e); }
};

/** The number of UTF-16 units, which is how the app counts. */
size_t units(const CopyOnWriteBuffer& text) {
  size_t count = 0;
  for (size_t i = 0; i < text.size(); i++) count += (text.cdata()[i] & 0xc0) != 0x80, count += text.cdata()[i] >= 0xf0;
  return count;
}

/**
 * Looks up a viewer's address on a thread of its own. Browsers hide their addresses behind .local
 * names. WebRTC's own lookup stops the whole connection for each name if Apple's Bonjour is installed.
 */
class Lookup : public AsyncDnsResolverInterface, public AsyncDnsResolverResult {
 public:
  void Start(const SocketAddress& address, absl::AnyInvocable<void()> done) override {
    Start(address, AF_UNSPEC, std::move(done));
  }
  void Start(const SocketAddress& address, int family, absl::AnyInvocable<void()> done) override {
    address_ = address;
    done_ = std::move(done);
    std::thread([this, alive = safety_.flag(), caller = TaskQueueBase::Current(), name = address.hostname(), family] {
      addrinfo hints{}, *list = nullptr;
      hints.ai_family = family;
      hints.ai_socktype = SOCK_DGRAM;
      const int error = getaddrinfo(name.c_str(), nullptr, &hints, &list);
      std::vector<IPAddress> found;
      IPAddress ip;
      for (auto* a = error ? nullptr : list; a; a = a->ai_next)
        if (IPFromAddrInfo(a, &ip)) found.push_back(ip);
      if (list) freeaddrinfo(list);
      // The caller's thread lives as long as the process, but this object may be gone by now.
      caller->PostTask(SafeTask(alive, [this, error, found = std::move(found)] {
        error_ = error;
        found_ = found;
        done_();
      }));
    }).detach();
  }
  const AsyncDnsResolverResult& result() const override { return *this; }
  bool GetResolvedAddress(int family, SocketAddress* address) const override {
    for (const auto& ip : found_) {
      if (ip.family() != family) continue;
      *address = address_;
      address->SetResolvedIP(ip);
      return true;
    }
    return false;
  }
  int GetError() const override { return error_; }

 private:
  SocketAddress address_;
  absl::AnyInvocable<void()> done_;
  std::vector<IPAddress> found_;
  int error_ = -1;
  ScopedTaskSafety safety_;
};
struct Lookups : AsyncDnsResolverFactoryInterface {
  std::unique_ptr<AsyncDnsResolverInterface> Create() override { return std::make_unique<Lookup>(); }
  std::unique_ptr<AsyncDnsResolverInterface> CreateAndResolve(const SocketAddress& address,
                                                              absl::AnyInvocable<void()> done) override {
    return CreateAndResolve(address, AF_UNSPEC, std::move(done));
  }
  std::unique_ptr<AsyncDnsResolverInterface> CreateAndResolve(const SocketAddress& address, int family,
                                                              absl::AnyInvocable<void()> done) override {
    auto lookup = Create();
    lookup->Start(address, family, std::move(done));
    return lookup;
  }
};

/** Finds this PC's addresses. WebRTC pauses twice for 50 ms meanwhile, to spare STUN servers. */
class Addresses : public BasicPortAllocator {
  using BasicPortAllocator::BasicPortAllocator;
  PortAllocatorSession* CreateSessionInternal(absl::string_view content, int component, absl::string_view ufrag,
                                              absl::string_view pwd) override {
    set_step_delay(0);
    return BasicPortAllocator::CreateSessionInternal(content, component, ufrag, pwd);
  }
};

struct Engine {
  std::function<void(EngineEvent)> emit;
  std::unique_ptr<Thread> network, worker, signaling;
  std::unique_ptr<Graphics> graphics;
  std::optional<Environment> env;
  NetworkManager* networks = nullptr;  // Both owned by the factory.
  PacketSocketFactory* sockets = nullptr;
  scoped_refptr<PeerConnectionFactoryInterface> factory;
  scoped_refptr<RTCCertificate> certificate;
  std::shared_ptr<class Session> session;
};
Engine* engine;

class Channel : public DataChannelObserver {
 public:
  Channel(scoped_refptr<DataChannelInterface> channel, std::function<void(const DataBuffer&)> message,
          std::function<void()> closed, std::function<void(uint64_t)> sent = {})
      : channel_(std::move(channel)), message_(std::move(message)), closed_(std::move(closed)), sent_(std::move(sent)) {
    channel_->RegisterObserver(this);
  }
  ~Channel() { channel_->UnregisterObserver(); }
  void OnStateChange() override {
    if (channel_->state() == DataChannelInterface::kClosed) closed_();
  }
  void OnMessage(const DataBuffer& buffer) override { message_(buffer); }
  void OnBufferedAmountChange(uint64_t bytes) override {
    if (sent_) sent_(bytes);
  }
  bool open() const { return channel_->state() == DataChannelInterface::kOpen; }
  uint64_t waiting() const { return channel_->buffered_amount(); }
  bool send(const std::string& data, bool binary) {
    return channel_->Send(DataBuffer(CopyOnWriteBuffer(data.data(), data.size()), binary));
  }

 private:
  const scoped_refptr<DataChannelInterface> channel_;
  const std::function<void(const DataBuffer&)> message_;
  const std::function<void()> closed_;
  const std::function<void(uint64_t)> sent_;
};

// Windows refuses packets while a socket's buffer is full. WebRTC drops those without a word.
class Refused : public RTCStatsCollectorCallback {
  void OnStatsDelivered(const scoped_refptr<const RTCStatsReport>& report) override {
    uint64_t all = 0;
    for (const auto* pair : report->GetStatsOfType<RTCIceCandidatePairStats>()) all += pair->packets_discarded_on_send.value_or(0);
    if (all > told_) note("Windows refused %llu packets, %llu in all", static_cast<unsigned long long>(all - told_), static_cast<unsigned long long>(all));
    told_ = all;
  }
  uint64_t told_ = 0;
};

/** Tells how long an answer takes on the path that the connection uses. */
class Trip : public RTCStatsCollectorCallback {
 public:
  explicit Trip(std::function<void(double)> then) : then_(std::move(then)) {}

 private:
  void OnStatsDelivered(const scoped_refptr<const RTCStatsReport>& report) override {
    double seconds = 0.1;
    for (const auto* transport : report->GetStatsOfType<RTCTransportStats>())
      if (const auto* pair = transport->selected_candidate_pair_id ? report->GetAs<RTCIceCandidatePairStats>(*transport->selected_candidate_pair_id) : nullptr)
        seconds = pair->current_round_trip_time.value_or(seconds);
    then_(seconds);
  }
  const std::function<void(double)> then_;
};

class Session : public PeerConnectionObserver, public std::enable_shared_from_this<Session> {
 public:
  explicit Session(const Command& c)
      : id_(c.session), quality_(quality_named(c.quality)), wants_audio_(c.audio), viewer_(fingerprint_of(c.offer)) {
    link_ = std::make_shared<Link>();
    fps_ = std::clamp(int(c.refresh), 1, quality_.fps);
    link_->pace.full = quality_.full;
    link_->pace.slow = quality_.slow;
    link_->pace.frame_seconds = 1.0 / fps_;
    {
      std::lock_guard lock(current_mutex);
      current_link = link_;
    }
    feed_ = std::make_unique<Feed>(link_, *engine->graphics, quality_);
  }

  const std::string& id() const { return id_; }
  bool ended() const { return ended_; }

  void begin(const Command& c) {
    note("start accepted");
    renew(c.expires_ms);
    auto config = configure({}, c);
    config.certificates = {engine->certificate};
    PeerConnectionDependencies deps(this);
    deps.allocator = std::make_unique<Addresses>(*engine->env, engine->networks, engine->sockets);
    deps.async_dns_resolver_factory = std::make_unique<Lookups>();
    auto created = engine->factory->CreatePeerConnectionOrError(config, std::move(deps));
    if (!created.ok()) return end(false);
    peer_ = created.MoveValue();
    start_with(300'000);

    if (!channel(0, "sled-input-v1", input_, [this](const DataBuffer& message) { on_input(message); },
                 [this] { end(false); }))
      return end(false);
    if (c.files && !channel(4, "sled-files-v1", files_, [this](const DataBuffer& message) { on_file(message); }, [] {}))
      return end(false);
    if (c.details && c.quality != "saver") {
      if (!channel(2, "sled-detail-v1", details_channel_, [](const DataBuffer&) {}, [] {},
                   [this](uint64_t bytes) { details_waiting_ -= int64_t(bytes); }))
        return end(false);
      details_ = engine->graphics->details(
          {.send =
               [weak = weak_from_this()](std::string packet) {
                 auto self = weak.lock();
                 if (!self) return false;
                 {
                   std::lock_guard lock(self->link_->pace.mutex);
                   if (!self->link_->pace.reserve(TimeMicros(), packet.size())) return false;
                 }
                 self->details_waiting_ += int64_t(packet.size());
                 self->later(0, [self = self.get(), packet = std::move(packet)] {
                   if (!self->details_channel_->send(packet, true)) self->details_waiting_ -= int64_t(packet.size());
                 });
                 return true;
               },
           .room =
               [weak = weak_from_this()] {
                 auto self = weak.lock();
                 if (!self || !self->connected_ || self->details_waiting_ >= 65'536) return false;
                 std::lock_guard lock(self->link_->pace.mutex);
                 return self->link_->pace.idle(TimeMicros());
               }});
    }
    answer(c);
  }

  void answer(const Command& c) {
    const bool restart = c.type == "restart";
    if (request_.empty() == false) return end(false);
    if (fingerprint_of(c.offer) != viewer_) return end(false);
    const auto offer = read_offer(c.offer);
    if (!offer) {
      note("offer refused");
      return end(false);
    }
    if (restart) {
      renew(c.expires_ms);
      if (!peer_->SetConfiguration(configure(peer_->GetConfiguration(), c)).ok()) return end(false);
    }
    link_->high = offer->high;
    request_ = c.request;
    offered_ = c.offer;
    SdpParseError error;
    auto description = CreateSessionDescription(SdpType::kOffer, offer->sdp, &error);
    if (!description) {
      note("offer: %s", error.description.c_str());
      return end(false);
    }
    gathering_ = enough_ = false;
    relay_ = c.relay_only || std::any_of(c.servers.begin(), c.servers.end(), [](const auto& server) {
      return std::any_of(server.urls.begin(), server.urls.end(), [](const auto& url) { return url.starts_with("turn"); });
    });
    peer_->SetRemoteDescription(std::move(description), observer<RemoteDone, SetRemoteDescriptionObserverInterface>([this, restart](bool ok) {
                                  if (!ok || !tracks(restart)) return end(false);
                                  peer_->SetLocalDescription(observer<LocalDone, SetLocalDescriptionObserverInterface>([this](bool ok) {
                                    if (!ok) return end(false);
                                    gathering_ = true;
                                    // An adapter that cannot reach the STUN server would hold the answer up for seconds.
                                    later(1000, [this, request = request_] {
                                      if (request_ != request || relay_) return;
                                      enough_ = true;
                                      reply_soon(20);
                                    });
                                    reply_soon(150);
                                    // Some networks never answer. What is there by then will do.
                                    later(5000, [this, request = request_] {
                                      if (request_ == request) reply(true);
                                    });
                                    reply(false);
                                  }));
                                }));
  }

  void renew(double ms) {
    const int64_t left = static_cast<int64_t>(std::clamp(ms, 0.0, 31'000.0));
    deadline_ = TimeMillis() + left;
    later(left, [this] {
      if (TimeMillis() >= deadline_) end(false);
    });
  }

  void capture(const Target& target) {
    captured_ = true;
    screen_ = nullptr;
    target_ = target;
    look_until_ = TimeMillis() + 5000;
    look_++;
    feed_->expect(engine->graphics->blank(target, quality_.longest_side));
    note("capture %d,%d %dx%d window %llu", target.x, target.y, target.width, target.height, target.window);
    look();
  }

  void send(const std::string& name, const std::string& data, bool binary) {
    if (name == "files") {
      if (files_ && files_->open() && data.size() <= 262'144) files_->send(data, binary);
      return;
    }
    if (captured_ && connected_ && input_ && input_->open() && input_->waiting() < 65'536 && !binary &&
        !input_->send(data, false))
      end(false);
  }

  void end(bool lost) {
    if (ended_) return;
    ended_ = true;
    note("ended%s", lost ? ", lost" : "");
    screen_ = nullptr;
    details_ = nullptr;
    sound_ = nullptr;
    feed_ = nullptr;
    input_ = nullptr;
    files_ = nullptr;
    details_channel_ = nullptr;
    if (peer_) peer_->Close();
    engine->emit({.type = "ended", .id = id_, .lost = lost});
    // This may run inside one of the connection's own callbacks.
    engine->signaling->PostTask([self = shared_from_this()] {
      if (engine->session == self) engine->session = nullptr;
      self->peer_ = nullptr;
    });
  }

  void OnSignalingChange(PeerConnectionInterface::SignalingState) override {}
  void OnDataChannel(scoped_refptr<DataChannelInterface>) override {}
  void OnIceCandidate(const IceCandidate* candidate) override {
    const auto& found = candidate->candidate();
    // With the same public address, both are behind one router. The viewer then needs no other way in.
    const bool home =
        found.is_stun() && offered_.find(" " + found.address().ipaddr().ToString() + " ") != std::string::npos;
    // A viewer's relay reaches any PC with a public address, so that PC needs none of its own.
    const bool reachable = found.is_stun() && (!relay_ || offered_.find(" typ relay") != std::string::npos);
    // The state can still say "complete" for a search that a restart ended, so an address alone doesn't mean the end.
    if (home || reachable || found.is_relay()) enough_ = true;
    reply_soon(home ? 0 : 150);
  }
  void OnIceGatheringChange(PeerConnectionInterface::IceGatheringState) override { reply(false); }
  void OnConnectionChange(PeerConnectionInterface::PeerConnectionState state) override {
    using S = PeerConnectionInterface::PeerConnectionState;
    if (ended_) return;
    connected_ = state == S::kConnected;
    if (connected_) {
      note("link connected");
      if (!measured_)
        peer_->GetStats(make_ref_counted<Trip>([weak = weak_from_this()](double seconds) {
          if (auto self = weak.lock(); self && !self->ended_) self->measured(seconds);
        }).get());
      listen();
    }
    if (state == S::kDisconnected) engine->emit({.type = "message", .id = id_, .channel = "input", .data = "release"});
    if (state == S::kFailed || state == S::kClosed) later(0, [this, lost = state == S::kFailed] { end(lost); });
  }

  /** The link is ready, and an answer takes this long. */
  void measured(double trip_seconds) {
    if (std::exchange(measured_, true)) return;
    // The first picture must not flood a slow link, and those also take long to answer. WebRTC then finds out within
    // a few round trips what the link can really do.
    const int bps = std::clamp(int(250'000 / std::max(0.01, trip_seconds)), 300'000, std::min(8'000'000, quality_.bitrate));
    start_with(bps);
    note("round trip %.0f ms, starting with %d kbps", trip_seconds * 1000, bps / 1000);
    std::lock_guard lock(link_->pace.mutex);
    link_->pace.allow(TimeMicros(), bps);
    link_->pace.connected(trip_seconds);
  }

 private:
  void start_with(int bps) {
    BitrateSettings bitrate;
    bitrate.start_bitrate_bps = bps;
    bitrate.max_bitrate_bps = quality_.bitrate + 2'000'000;
    peer_->SetBitrate(bitrate);
  }

  template <class Work>
  void later(int64_t ms, Work work) {
    auto task = [weak = weak_from_this(), work = std::move(work)] {
      if (auto self = weak.lock(); self && !self->ended_) work();
    };
    if (ms > 0) engine->signaling->PostDelayedTask(std::move(task), TimeDelta::Millis(ms));
    else engine->signaling->PostTask(std::move(task));
  }
  template <class Class, class Interface>
  scoped_refptr<Interface> observer(std::function<void(bool)> then) {
    // The connection must not be closed inside this callback, so act on the result afterwards.
    return scoped_refptr<Interface>(make_ref_counted<Class>([weak = weak_from_this(), then = std::move(then)](bool ok) {
      if (auto self = weak.lock()) self->later(0, [then, ok] { then(ok); });
    }).get());
  }

  bool channel(int id, const char* name, std::unique_ptr<Channel>& into, std::function<void(const DataBuffer&)> message,
               std::function<void()> closed, std::function<void(uint64_t)> sent = {}) {
    DataChannelInit init;
    init.negotiated = true;
    init.id = id;
    auto created = peer_->CreateDataChannelOrError(name, &init);
    if (!created.ok()) return false;
    // A channel must not be destroyed inside its own callback.
    into = std::make_unique<Channel>(created.MoveValue(), std::move(message),
                                     [this, closed = std::move(closed)] { later(0, closed); }, std::move(sent));
    return true;
  }

  bool tracks(bool restart) {
    const auto transceivers = peer_->GetTransceivers();
    const std::string remote = [&] {
      std::string sdp;
      peer_->remote_description()->ToString(&sdp);
      return sdp;
    }();
    if (fingerprint_of(remote) != viewer_ || transceivers.empty() || transceivers.size() > 2 ||
        transceivers[0]->media_type() != MediaType::VIDEO ||
        (transceivers.size() == 2 && transceivers[1]->media_type() != MediaType::AUDIO))
      return false;
    if (restart) return true;
    auto video = transceivers[0];
    auto track = engine->factory->CreateVideoTrack(feed_->source(), "screen");
    track->set_content_hint(VideoTrackInterface::ContentHint::kFluid);
    if (!video->SetDirectionWithError(RtpTransceiverDirection::kSendOnly).ok() || !video->sender()->SetTrack(track.get()))
      return false;
    auto parameters = video->sender()->GetParameters();
    // The size never changes with the link. Pace decides between fewer and blurrier pictures.
    parameters.degradation_preference = DegradationPreference::MAINTAIN_FRAMERATE_AND_RESOLUTION;
    for (auto& encoding : parameters.encodings) {
      encoding.max_framerate = fps_;
      encoding.max_bitrate_bps = quality_.bitrate;
    }
    if (!video->sender()->SetParameters(parameters).ok()) return false;
    if (transceivers.size() < 2) return true;
    auto audio = transceivers[1];
    if (!wants_audio_) return audio->SetDirectionWithError(RtpTransceiverDirection::kInactive).ok();
    sound_source_ = make_ref_counted<SoundSource>();
    auto heard = engine->factory->CreateAudioTrack("sound", sound_source_.get());
    if (!audio->SetDirectionWithError(RtpTransceiverDirection::kSendOnly).ok() || !audio->sender()->SetTrack(heard.get()))
      return false;
    parameters = audio->sender()->GetParameters();
    for (auto& encoding : parameters.encodings) encoding.max_bitrate_bps = sound_bps_;
    return audio->sender()->SetParameters(parameters).ok();
  }

  /** Once the PC's public or relay address is known, others such as TCP or a second uplink get a moment to follow. */
  void reply_soon(int64_t ms) {
    if (!enough_ || !gathering_) return;
    later(ms, [this, request = request_] {
      if (request_ == request) reply(true, false);
    });
  }

  // Signaling sends one complete description, so wait for every address, as gatherDescription does.
  void reply(bool late, bool last = true) {
    if (ended_ || request_.empty() || !gathering_) return;
    const auto* local = peer_->local_description();
    std::string sdp;
    if (!local || !local->ToString(&sdp)) return;
    const bool any = sdp.find("\na=candidate:") != std::string::npos;
    if (!late && (!any || peer_->ice_gathering_state() != PeerConnectionInterface::kIceGatheringComplete)) return;
    if (!any) return last ? end(false) : void();
    // A PC with many network adapters could name more addresses than the app accepts.
    std::string kept;
    size_t count = 0;
    for (const auto& line : lines_of(sdp))
      if (!line.starts_with("a=candidate:") || ++count <= kMaxCandidates) kept += line + "\r\n";
    note("answer ready, %zu addresses", count);
    // The iOS viewer cannot read the colours from the video itself.
    engine->emit({.type = "answer", .id = std::exchange(request_, ""), .data = kept + "a=x-sled-matrix:bt709\r\n"});
  }

  void look() {
    auto weak = weak_from_this();
    screen_ = engine->graphics->capture(
        target_, quality_.longest_side, fps_, details_,
        {.picture = [feed = feed_.get()](auto frame) { feed->picture(std::move(frame)); },
         .ended =
             [weak] {
               engine->signaling->PostTask([weak] {
                 if (auto self = weak.lock()) self->end(false);
               });
             }});
    if (screen_) {
      note("monitor found");
      listen();
      watch();
    } else if (TimeMillis() < look_until_) {
      // A virtual display takes a moment to appear.
      later(5, [this, look = look_] {
        if (look == look_) this->look();
      });
    } else {
      end(false);
    }
  }

  void watch() {
    if (std::exchange(watching_, true)) return;
    static const bool logged = std::getenv("SLED_STREAM_LOG") != nullptr;
    if (logged) report();
  }
  void report() {
    if (connected_) {
      const uint64_t n = link_->encoded, us = link_->encode_us, bytes = link_->bytes, seen = link_->captured;
      const double seconds = (TimeMillis() - was_at_) / 1000.0;
      was_at_ = TimeMillis();
      if (n - was_[0] > 5)
        note("captured %.0f encoded %.0f encode %.2f ms, %.1f of %.1f Mbps, quality %d", (seen - was_[3]) / seconds, (n - was_[0]) / seconds,
             (us - was_[1]) / 1000.0 / (n - was_[0]), (bytes - was_[2]) * 8 / 1e6 / seconds, link_->bps / 1e6, link_->qp.load());
      was_[0] = n, was_[1] = us, was_[2] = bytes, was_[3] = seen;
      peer_->GetStats(refused_.get());
    }
    later(1000, [this] { report(); });
  }

  void listen() {
    if (!connected_ || !screen_ || !sound_source_ || sound_) return;
    // WebRTC would search for the speed of the link with these small packets, before there is a picture to do it with.
    if (!link_->pace.known && link_->encoded < 2) return later(50, [this] { listen(); });
    sound_ = open_sound([source = sound_source_](const int16_t* samples, size_t frames) { source->push(samples, frames); });
    share();
  }
  // On a slow link the picture matters more than good sound.
  void share() {
    const int bps = std::clamp(int(link_->bps / 8), 24'000, 128'000);
    if (std::abs(double(bps) / sound_bps_ - 1) > 0.2) {
      sound_bps_ = bps;
      auto sender = peer_->GetTransceivers()[1]->sender();
      auto parameters = sender->GetParameters();
      for (auto& encoding : parameters.encodings) encoding.max_bitrate_bps = bps;
      sender->SetParameters(parameters);
    }
    later(500, [this] { share(); });
  }

  void on_input(const DataBuffer& message) {
    if (!captured_ || !connected_ || message.binary || message.size() > 3 * 8210) return;
    if (engine_undelivered() > 8'000'000) return later(0, [this] { end(false); });
    const size_t length = units(message.data);
    const std::string text(message.data.cdata<char>(), message.data.size());
    if (length <= 512 || (length <= 8210 && text.starts_with("clip:")))
      engine->emit({.type = "message", .id = id_, .channel = "input", .data = text});
  }
  void on_file(const DataBuffer& message) {
    if (message.size() > 262'144) return;
    // A viewer can send faster than this process hands on. Memory must not fill up with it.
    if (engine_undelivered() > 128'000'000) return later(0, [this] { end(false); });
    engine->emit({.type = "message", .id = id_, .channel = "files",
                  .data = std::string(message.data.cdata<char>(), message.data.size()), .binary = message.binary});
  }

  const std::string id_;
  const Quality quality_;
  const bool wants_audio_;
  const std::string viewer_;
  int fps_ = 60, look_ = 0, sound_bps_ = 24'000;
  uint64_t was_[4] = {};
  int64_t was_at_ = TimeMillis();
  std::string request_;  // The offer that still needs an answer.
  std::string offered_;
  std::atomic<bool> connected_ = false;
  std::atomic<int64_t> details_waiting_ = 0;
  bool gathering_ = false, enough_ = false, relay_ = false, captured_ = false, ended_ = false, watching_ = false,
       measured_ = false;
  int64_t deadline_ = 0, look_until_ = 0;
  Target target_;
  std::shared_ptr<Link> link_;
  scoped_refptr<PeerConnectionInterface> peer_;
  scoped_refptr<SoundSource> sound_source_;
  std::unique_ptr<Channel> input_, files_, details_channel_;
  std::shared_ptr<Details> details_;
  std::unique_ptr<Feed> feed_;
  std::unique_ptr<Sound> sound_;
  std::unique_ptr<Capture> screen_;
  const scoped_refptr<Refused> refused_ = make_ref_counted<Refused>();
};

// A desktop rarely fills the link, so without extra probes the rate stays low long after a slow
// moment. The numbers are WebRTC's defaults.
struct Probing : FieldTrialsView {
  std::string Lookup(absl::string_view key) const override {
    if (key == "WebRTC-Bwe-InjectedCongestionController") return "Enabled";  // Or it ignores rate.h.
    // Windows can take 50 ms and more to free what it has sent. With WebRTC's 256 KB it then refuses packets.
    // More would mean seconds of delay when this PC's own network suddenly gets slow.
    if (key == "WebRTC-SendBufferSizeBytes") return "500000";
    // Repairs lost packets without asking again, which takes most of a second over a satellite.
    if (key == "WebRTC-FlexFEC-03" || key == "WebRTC-FlexFEC-03-Advertised") return "Enabled";
    // Bad radio loses packets at any speed, so less than a fifth lost is no reason to slow down.
    if (key == "WebRTC-Bwe-LossBasedBweV2") return "Enabled:false";
    if (key == "WebRTC-BweLossExperiment") return "Enabled-0.1,0.2,0";
    return key == "WebRTC-StrictPacingAndProbing" ? "2.5,2000,65,80,50,0" : "";
  }
  std::unique_ptr<FieldTrialsView> CreateCopy() const override { return std::make_unique<Probing>(); }
};

std::string pin_of(const RTCCertificate& certificate) {
  const auto hash = SSLFingerprint::CreateFromCertificate(certificate);
  if (!hash || hash->algorithm != "sha-256" || hash->digest.size() != 32) return "";
  static const char* digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  std::string pin;
  uint32_t bits = 0;
  int count = 0;
  for (size_t i = 0; i < 32; i++) {
    bits = bits << 8 | hash->digest.cdata()[i];
    for (count += 8; count >= 6; count -= 6) pin += digits[bits >> (count - 6) & 63];
  }
  return pin + digits[bits << (6 - count) & 63];
}

void prepare() {
  winrt::init_apartment(winrt::apartment_type::multi_threaded);
  SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  std::thread graphics([] {
    winrt::init_apartment(winrt::apartment_type::multi_threaded);
    engine->graphics = open_graphics();
    note("graphics ready");
  });
  InitializeSSL();
  engine->certificate = RTCCertificateGenerator::GenerateCertificate(KeyParams::ECDSA(EC_NIST_P256), std::nullopt);
  graphics.join();
  if (!engine->graphics) give_up("no hardware capture or encoder");
  PeerConnectionFactoryDependencies deps;
  deps.env = CreateEnvironment(std::make_unique<Probing>());
  deps.network_controller_factory = std::make_unique<SteadyRates>([] {
    std::lock_guard lock(current_mutex);
    return current_link ? std::shared_ptr<Pace>(current_link, &current_link->pace) : std::make_shared<Pace>();
  });
  deps.network_thread = engine->network.get();
  deps.worker_thread = engine->worker.get();
  deps.signaling_thread = engine->signaling.get();
  // Plays and records nothing. Sound comes from sound.cpp.
  deps.adm = engine->worker->BlockingCall(
      [&] { return CreateAudioDeviceModule(*deps.env, AudioDeviceModule::kDummyAudio); });
  deps.audio_encoder_factory = CreateBuiltinAudioEncoderFactory();
  deps.audio_decoder_factory = CreateBuiltinAudioDecoderFactory();
  deps.audio_processing_builder = std::make_unique<BuiltinAudioProcessingBuilder>();
  deps.video_encoder_factory = std::make_unique<Encoders>(*engine->graphics);
  deps.video_decoder_factory = std::make_unique<NoDecoders>();
  EnableMedia(deps);
  engine->env = deps.env;
  auto* server = engine->network->socketserver();
  deps.network_manager = std::make_unique<BasicNetworkManager>(*deps.env, server);
  deps.packet_socket_factory = std::make_unique<BasicPacketSocketFactory>(server);
  engine->networks = deps.network_manager.get();
  engine->sockets = deps.packet_socket_factory.get();
  engine->factory = CreateModularPeerConnectionFactory(std::move(deps));
  const std::string pin = engine->certificate ? pin_of(*engine->certificate) : "";
  if (!engine->factory || pin.size() != 43) give_up("no connection factory");
  note("ready");
  engine->emit({.type = "ready", .id = pin});
}

void obey(const Command& c) {
  auto session = engine->session;
  if (c.type == "start") {
    if (session) session->end(false);
    session = engine->session = std::make_shared<Session>(c);
    return session->begin(c);
  }
  // A session that has ended stays here until its own callbacks are done.
  if (!session || session->ended() || session->id() != c.session) return;
  if (c.type == "stop") return session->end(false);
  if (c.type == "restart") return session->answer(c);
  if (c.type == "renew") return session->renew(c.expires_ms);
  if (c.type == "capture") return session->capture(c.target);
  if (c.type == "send") return session->send(c.channel, c.data, c.binary);
}
}  // namespace

void engine_start(std::function<void(EngineEvent)> emit) {
  WSADATA sockets;
  if (engine || WSAStartup(MAKEWORD(2, 2), &sockets)) return;
  SetPriorityClass(GetCurrentProcess(), HIGH_PRIORITY_CLASS);
  // Windows 11 slows processes without a visible window down and lets their waits take 15 ms longer. Older versions
  // know only the first half.
  for (const auto usual : {PROCESS_POWER_THROTTLING_EXECUTION_SPEED | PROCESS_POWER_THROTTLING_IGNORE_TIMER_RESOLUTION,
                            PROCESS_POWER_THROTTLING_EXECUTION_SPEED}) {
    PROCESS_POWER_THROTTLING_STATE never{PROCESS_POWER_THROTTLING_CURRENT_VERSION, ULONG(usual), 0};
    if (SetProcessInformation(GetCurrentProcess(), ProcessPowerThrottling, &never, sizeof never)) break;
  }
  engine = new Engine;  // Lives as long as the process.
  engine->emit = std::move(emit);
  engine->network = Thread::CreateWithSocketServer();
  engine->worker = Thread::Create();
  engine->signaling = Thread::Create();
  engine->network->Start();
  engine->worker->Start();
  engine->signaling->Start();
  engine->signaling->PostTask(prepare);
}

void engine_command(Command command) {
  if (engine) engine->signaling->PostTask([c = std::move(command)] { obey(c); });
}
