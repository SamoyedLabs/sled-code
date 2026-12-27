#pragma once
#include <cstdint>
#include <functional>
#include <memory>

/** What this PC plays, as 10 ms blocks of 48 kHz stereo. Nothing is recorded before or after its life. */
struct Sound {
  virtual ~Sound() = default;
};
std::unique_ptr<Sound> open_sound(std::function<void(const int16_t* samples, size_t frames)> block);
