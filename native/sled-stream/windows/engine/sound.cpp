// Records what the default output device plays (WASAPI loopback).
#include <windows.h>
#include <audioclient.h>
#include <endpointvolume.h>
#include <mmdeviceapi.h>
#include <mmreg.h>
#include <winrt/base.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <string>
#include <thread>
#include <vector>

#include "host.h"
#include "sound.h"

using winrt::com_ptr;

namespace {
constexpr size_t kBlock = 480;  // 10 ms

// Tells the recorder that another device became the default, or that its own went away.
struct Devices : winrt::implements<Devices, IMMNotificationClient> {
  std::atomic<bool> changed{false};
  HRESULT __stdcall OnDefaultDeviceChanged(EDataFlow flow, ERole role, LPCWSTR) noexcept override {
    if (flow == eRender && role == eConsole) changed = true;
    return S_OK;
  }
  HRESULT __stdcall OnDeviceStateChanged(LPCWSTR, DWORD) noexcept override { return S_OK; }
  HRESULT __stdcall OnDeviceAdded(LPCWSTR) noexcept override { return S_OK; }
  HRESULT __stdcall OnDeviceRemoved(LPCWSTR) noexcept override { return S_OK; }
  HRESULT __stdcall OnPropertyValueChanged(LPCWSTR, const PROPERTYKEY) noexcept override { return S_OK; }
};

class Loopback : public Sound {
 public:
  explicit Loopback(std::function<void(const int16_t*, size_t)> block) : block_(std::move(block)) {
    thread_ = std::thread([this] {
      try {
        run();
      } catch (...) {
        note("sound failed: %s", caught().c_str());
      }
    });
  }
  ~Loopback() override {
    stop_ = true;
    thread_.join();
  }

 private:
  struct Recorder {
    com_ptr<IAudioClient> client;
    com_ptr<IAudioCaptureClient> capture;
    com_ptr<IAudioEndpointVolume> volume;  // Only if Windows applies it, not the device.
    std::wstring device;
    float decibels = 0;
    ULONGLONG at = 0;
    const ULONGLONG opened = GetTickCount64();
    ~Recorder() {
      if (client) client->Stop();
    }
  };

  static bool open(IMMDeviceEnumerator* devices, Recorder& r) {
    com_ptr<IMMDevice> device;
    if (FAILED(devices->GetDefaultAudioEndpoint(eRender, eConsole, device.put())) ||
        FAILED(device->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr, r.client.put_void())))
      return false;
    WAVEFORMATEX format = {WAVE_FORMAT_IEEE_FLOAT, 2, 48000, 48000 * 8, 8, 32, 0};
    // Windows converts from whatever the device uses, such as surround sound.
    const DWORD flags =
        AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
    if (FAILED(r.client->Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 1'000'000, 0, &format, nullptr)) ||
        FAILED(r.client->GetService(IID_PPV_ARGS(r.capture.put()))) || FAILED(r.client->Start()))
      return false;
    LPWSTR id = nullptr;
    if (SUCCEEDED(device->GetId(&id))) r.device = id;
    CoTaskMemFree(id);
    DWORD own = 0;
    if (r.device == loud_ || FAILED(device->Activate(__uuidof(IAudioEndpointVolume), CLSCTX_ALL, nullptr, r.volume.put_void())) ||
        FAILED(r.volume->QueryHardwareSupport(&own)) || (own & ENDPOINT_HARDWARE_SUPPORT_VOLUME))
      r.volume = nullptr;
    return true;
  }

  /** Without a volume control of its own, a device's recording is as quiet as the speakers. This undoes that. */
  static float gain(Recorder& r, float peak) {
    float now = 0;
    if (!r.volume || FAILED(r.volume->GetMasterVolumeLevel(&now))) return 1;
    // What was recorded just before somebody turned the volume down must not get louder.
    const ULONGLONG ticks = GetTickCount64();
    if (now >= r.decibels || ticks - r.at > 100) r.decibels = now, r.at = ticks;
    // Apps together can exceed full scale, but hardly by this much. So this device records before the volume after all.
    if (peak * std::pow(10.f, r.decibels / -20) > 4) {
      note("sound without its volume of %.1f dB", now);
      loud_ = r.device;
      r.volume = nullptr;
      return 1;
    }
    // The sound fades in, so that this shows before it gets loud.
    return std::pow(10.f, r.decibels / -20 * std::min(1.f, float(ticks - r.opened) / 1000));
  }

  static bool read(Recorder& r, std::vector<int16_t>& heard) {
    UINT32 size = 0;
    HRESULT ok;
    while (SUCCEEDED(ok = r.capture->GetNextPacketSize(&size)) && size) {
      BYTE* data;
      UINT32 frames;
      DWORD flags;
      if (FAILED(ok = r.capture->GetBuffer(&data, &frames, &flags, nullptr, nullptr))) break;
      const float* from = reinterpret_cast<const float*>(data);
      const bool silent = flags & AUDCLNT_BUFFERFLAGS_SILENT;
      float peak = 0;
      for (UINT32 i = 0; i < frames * 2 && !silent; i++) peak = std::max(peak, std::abs(from[i]));
      const float factor = gain(r, peak);
      for (UINT32 i = 0; i < frames * 2; i++)
        heard.push_back(silent ? 0 : int16_t(std::clamp(from[i] * factor, -1.f, 1.f) * 32767));
      r.capture->ReleaseBuffer(frames);
    }
    return SUCCEEDED(ok);
  }

  void run() {
    winrt::init_apartment(winrt::apartment_type::multi_threaded);
    {
      com_ptr<IMMDeviceEnumerator> devices;
      if (FAILED(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, IID_PPV_ARGS(devices.put())))) return;
      auto watch = winrt::make_self<Devices>();
      devices->RegisterEndpointNotificationCallback(watch.get());
      const HANDLE timer = CreateWaitableTimerExW(nullptr, nullptr, CREATE_WAITABLE_TIMER_HIGH_RESOLUTION, TIMER_ALL_ACCESS);
      record(devices.get(), *watch, timer);
      if (timer) CloseHandle(timer);
      devices->UnregisterEndpointNotificationCallback(watch.get());
    }
    winrt::uninit_apartment();
  }

  void record(IMMDeviceEnumerator* devices, Devices& watch, HANDLE timer) {
    std::unique_ptr<Recorder> recorder;
    std::vector<int16_t> heard;
    const int16_t silence[kBlock * 2] = {};
    ULONGLONG tried = 0, last = 0;
    LARGE_INTEGER frequency, now, due;
    QueryPerformanceFrequency(&frequency);
    QueryPerformanceCounter(&due);
    while (!stop_) {
      LARGE_INTEGER wait;
      wait.QuadPart = -50'000;  // 5 ms
      if (!timer || !SetWaitableTimer(timer, &wait, 0, nullptr, nullptr, FALSE)) Sleep(5);
      else WaitForSingleObject(timer, 100);
      const ULONGLONG ticks = GetTickCount64();
      if (watch.changed.exchange(false)) recorder = nullptr, tried = 0;
      if (!recorder && ticks - tried > 500) {
        tried = ticks;
        recorder = std::make_unique<Recorder>();
        if (open(devices, *recorder)) note("sound opened, %s", recorder->volume ? "volume by Windows" : "volume by the device");
        else recorder = nullptr;
      }
      const size_t before = heard.size();
      if (recorder && !read(*recorder, heard)) recorder = nullptr;
      if (heard.size() != before) last = ticks;
      size_t used = 0;
      for (; heard.size() - used >= kBlock * 2; used += kBlock * 2) block_(&heard[used], kBlock);
      heard.erase(heard.begin(), heard.begin() + used);
      QueryPerformanceCounter(&now);
      // Windows records nothing while nothing plays. Silence keeps the viewer's clock going.
      if (ticks - last < 40) {
        due = now;
        continue;
      }
      heard.clear();
      if (now.QuadPart - due.QuadPart > frequency.QuadPart / 5) due = now;
      for (; due.QuadPart <= now.QuadPart; due.QuadPart += frequency.QuadPart / 100) block_(silence, kBlock);
    }
  }

  static inline std::wstring loud_;  // The last device that turned out to record before its volume.
  const std::function<void(const int16_t*, size_t)> block_;
  std::atomic<bool> stop_{false};
  std::thread thread_;
};
}  // namespace

std::unique_ptr<Sound> open_sound(std::function<void(const int16_t*, size_t)> block) {
  return std::make_unique<Loopback>(std::move(block));
}
