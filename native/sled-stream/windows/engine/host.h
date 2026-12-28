// Boundary between the WebRTC half (rtc.cpp, portable) and the graphics half (gpu.cpp, Windows).
#pragma once
#include <cstdint>
#include <exception>
#include <functional>
#include <memory>
#include <string>
#include <vector>

/** What to send, in physical pixels. A window is named by its handle, a monitor by its bounds. */
struct Target {
  int x = 0, y = 0, width = 0, height = 0;
  uint64_t window = 0;
};

/** One captured picture, already in the size and colours to send. It never leaves the GPU. */
struct Frame {
  virtual ~Frame() = default;
  int width = 0, height = 0;
};

struct Encoded {
  std::vector<uint8_t> bytes;
  int qp = -1;
};

struct Encoder {
  virtual ~Encoder() = default;
  virtual bool start(int width, int height, uint32_t bps, bool high_profile) = 0;
  /** From now on a picture may have what a link of this speed carries in this time. */
  virtual void allow(double seconds, uint32_t bps) = 0;
  /** Blocks until the H.264 bytes are ready. */
  virtual bool encode(const Frame& frame, bool keyframe, Encoded& out) = 0;
};

struct Details {
  virtual ~Details() = default;
};
struct DetailEvents {
  std::function<bool(std::string)> send;  // False if the link would need too long for it.
  std::function<bool()> room;             // Whether the link can take more tiles now.
};

struct Capture {
  virtual ~Capture() = default;  // No callback runs after this returns.
};
struct CaptureEvents {
  std::function<void(std::shared_ptr<const Frame>)> picture;
  std::function<void()> ended;
};

struct Graphics {
  virtual ~Graphics() = default;
  virtual std::unique_ptr<Encoder> encoder() = 0;
  /** An empty picture of the size that capturing this monitor will give. */
  virtual std::shared_ptr<const Frame> blank(const Target& target, int longest_side) = 0;
  /** Null when the graphics card cannot do it. */
  virtual std::shared_ptr<Details> details(DetailEvents events) = 0;
  // Null while the monitor or window does not exist.
  virtual std::unique_ptr<Capture> capture(const Target& target, int longest_side, int fps,
                                           std::shared_ptr<Details> details, CaptureEvents events) = 0;
};
/** Null when this PC cannot capture or encode on its graphics card. */
std::unique_ptr<Graphics> open_graphics();

/** Appends a line with the time to the file named by SLED_STREAM_LOG, if there is one. */
void note(const char* format, ...);
/** The reason of the exception that is being handled. One that leaves a thread ends the process, so catch them
    all: C++/WinRT reports missing memory as std::bad_alloc, not as hresult_error. */
std::string caught(std::exception_ptr e = std::current_exception());
/** The graphics card stopped working. Ends this process, so that the app replaces it. */
[[noreturn]] void give_up(const char* why);
