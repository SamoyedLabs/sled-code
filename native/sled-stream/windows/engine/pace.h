// Decides when the next picture goes out and how large it may be, so that pictures never queue in the
// network. The rules are those of DesktopVideoSource.swift and DesktopBlur.swift, which serve Macs.
#pragma once
#include <algorithm>
#include <atomic>
#include <cmath>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <mutex>

/** Every call needs `mutex`. Times are in microseconds, except where a name says seconds. */
class Pace {
 public:
  std::mutex mutex;
  std::condition_variable woken;  // Something may allow a picture sooner than expected.
  bool fresh = false;             // Whether a picture that shows something new waits.
  /** Up to `full`, pictures get blurrier rather than fewer. At `slow` one may take a tenth of a second. */
  int full = 28, slow = 36;
  double frame_seconds = 1.0 / 60;
  /** For rate.h, without the lock: whether the first picture has arrived, how long the last one takes, and how many
      WebRTC has dropped. */
  std::atomic<bool> known{false};
  std::atomic<double> last_seconds{0};
  std::atomic<int> dropped{0};

  void connected(double trip_seconds) {
    trip_ = trip_seconds;
    connected_ = true;
    woken.notify_all();
  }
  bool is_connected() const { return connected_; }

  /** What WebRTC allows for pictures. A tenth stays free, so that a queue in the network can empty. */
  void allow(int64_t now, double bits_per_second) {
    const double speed = bits_per_second / 8e6 * 0.9;
    // What still has to go out then takes more or less time.
    if (free_ > now && speed > 0 && speed_ > 0) free_ = now + int64_t(double(free_ - now) * speed_ / speed);
    speed_ = speed;
    woken.notify_all();
  }

  /** A packet left. `alone` means that every one before it has been answered. */
  void sent(int64_t now, int64_t number, size_t bytes, bool alone) {
    if (alone) asked_ = now;
    unheard_ += bytes;
    if (!first_ || first_end_ || (first_bytes_ -= int64_t(bytes)) > 0) return;
    first_end_ = number;
  }
  /** The viewer told what arrived. The link is busy until `busy`. `asked` is when the first packet left that is
      still unanswered, or 0, and `number` that of the newest one that arrived. `lately` is how many bytes did. */
  void heard(int64_t now, int64_t busy, int64_t asked, int64_t number, double trip_seconds, double lately) {
    trip_ = trip_seconds;
    heard_ = now;
    asked_ = asked;
    unheard_ = 0;
    lately_ = lately;
    free_ = std::max(free_, busy);
    if (first_end_ && number >= first_end_) known = true;
    woken.notify_all();
  }

  /** When the next picture may go. A repeated one only makes the screen sharper. */
  int64_t due(int64_t now, int64_t changed) {
    if (!connected_ || speed_ <= 0) return now + 1'000'000;
    // WebRTC may drop a picture without telling, above all while it still prepares the encoder.
    const int64_t lost = handed_ + (begun_ ? 100'000 : 5'000);
    if (encoding_ && lost > now) return lost;
    if (encoding_) dropped++;
    fresh = fresh || encoding_;
    encoding_ = false;
    int64_t at = fresh ? free_ - 8'000 : std::max(free_, std::max(changed, handed_) + pause());
    // More pictures could flood a slow link as long as nobody knows how slow it is.
    if (first_ && !known) at = std::max(at, first_ + int64_t((first_seconds_ + 2 * trip_ + 0.2) * 1e6));
    // Nothing gets through. The newest picture tries again now and then. While the network is down, WebRTC drops it at
    // once, and then the next one may be the first to get through. But sometimes only the answers are held up, so what
    // was a steady flow goes on for a while, as long as the link could still carry all of it quickly.
    if (const double quiet = quiet_seconds(now); quiet > 0) {
      const bool steady = asked_ - heard_ < 300'000 && unheard_ < std::min(2 * lately_, speed_ * 250'000);
      const double wait = !steady ? std::clamp(quiet / 2, 0.2, std::max(1.0, trip_ + 0.3)) : quiet > 0.6 ? 0.2 : 0;
      at = std::max(at, tried_ + int64_t(wait * 1e6));
    }
    return at;
  }

  /** The next picture goes to the encoder. True if it has to make sense without the ones before. */
  bool hand_over(int64_t now) {
    encoding_ = true;
    handed_ = now;
    return quiet_seconds(now) > 1;
  }
  void begun() { begun_ = true; }

  /** How long the next picture may take on its way. */
  double budget(int64_t now, bool repeated, double pixels) const {
    const double speed = std::max(speed_, 1e-6) * 1e6, step = std::max(0.06, trip_ / 4);
    if (repeated) return std::max(frame_seconds, step);
    // The last pictures tell best what this one costs. After a pause it could be anything, so it gets what a new page
    // needs at least. If only a letter changed, the encoder sharpens the rest meanwhile.
    if (now - costed_ > 300'000) return std::clamp(pixels * 0.13 * size(kWorst) / speed, frame_seconds, std::max(frame_seconds, step));
    // While something moves, quick pictures matter more than sharp ones.
    const double cost = std::min(cost_, before_), most = cost * size(48) / speed <= 0.07 ? 0.07 : 10;
    int qp = kBest;
    while (qp < kWorst && cost * size(qp) / speed > patience(qp)) qp++;
    return std::max(frame_seconds, std::min(most, patience(qp)));
  }

  void encoded(int64_t now, size_t bytes, int qp, bool repeated, bool whole) {
    encoding_ = false;
    tried_ = now;
    const double seconds = speed_ > 0 ? bytes / speed_ / 1e6 : 0;
    free_ = std::max(free_, now) + int64_t(std::min(10.0, seconds) * 1e6);
    last_seconds = seconds;
    if (!first_) {
      first_ = now;
      first_seconds_ = seconds;
      first_bytes_ = int64_t(bytes);
    }
    qp_ = qp;
    if (!repeated && !whole) {
      // A single new page says nothing about the next picture, so the cheaper of two counts.
      before_ = now - costed_ > 300'000 ? 0 : cost_;
      cost_ = bytes / size(std::max(qp, kBest));
      costed_ = now;
    }
    woken.notify_all();
  }

  double trip() const { return trip_; }

  /** Whether something else, such as details, may use the link now. The picture comes first. */
  bool idle(int64_t now) const { return !fresh && known && sharp() && free_ < now + 50'000 && quiet_seconds(now) <= 0; }
  /** Books the link for this many bytes. False if that would hold up the next picture for too long. */
  bool reserve(int64_t now, size_t bytes) {
    const double took = speed_ > 0 ? bytes / speed_ : 0;
    if (took > 150'000) return false;
    free_ = std::max(free_, now) + int64_t(took);
    return true;
  }

  static constexpr int kBest = 18, kWorst = 51;

 private:
  bool sharp() const { return qp_ >= 0 && qp_ <= kBest + 1; }
  /** Film changes 24 times a second. Only what stands still for longer gets sharper. */
  int64_t pause() const { return sharp() ? 1'000'000 : qp_ > slow ? 50'000 : 100'000; }
  /** For how long an answer is overdue. */
  double quiet_seconds(int64_t now) const {
    if (!asked_) return 0;
    const double overdue = (now - std::max(heard_, asked_ + int64_t(trip_ * 1e6))) / 1e6 - 0.2 - last_seconds;
    return std::max(0.0, overdue);
  }
  /** How the size of a picture depends on its blur, compared with a QP of 30. */
  static double size(int qp) {
    const double x = qp - 30;
    return std::exp2(-0.11 * x - 0.0013 * x * x);
  }
  double patience(int qp) const {
    // Nobody notices a tenth of the round trip more.
    const double least = std::max(frame_seconds, std::min(0.05, trip_ / 10));
    if (qp <= full) return least;
    return qp >= slow ? 0.1 * std::exp2((qp - slow) / 6.0) : least * std::pow(0.1 / least, double(qp - full) / (slow - full));
  }

  bool connected_ = false, encoding_ = false, begun_ = false;
  double speed_ = 0;  // In bytes per microsecond.
  double trip_ = 0.1, first_seconds_ = 0;
  int64_t free_ = 0;  // When the link will have carried everything it was given.
  int64_t handed_ = 0, tried_ = 0, first_ = 0, heard_ = 0, asked_ = 0;
  int64_t first_bytes_ = 0, first_end_ = 0;  // How much of the first picture still waits here, and its last packet.
  double unheard_ = 0, lately_ = 0;  // The bytes that left since the last answer, and those that arrived before it.
  double cost_ = 0, before_ = 0;  // Of the last two pictures that showed something new, in bytes at a QP of 30.
  int64_t costed_ = 0;
  int qp_ = -1;
};
