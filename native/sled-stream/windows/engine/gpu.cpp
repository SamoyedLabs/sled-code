// Windows Graphics Capture -> GPU colour conversion -> NVENC. Pixels never reach the CPU.
#include <windows.h>
#include <d3d11_4.h>
#include <dxgi1_6.h>
#include <windows.graphics.capture.interop.h>
#include <windows.graphics.directx.direct3d11.interop.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Foundation.Metadata.h>
#include <winrt/Windows.Graphics.Capture.h>
#include <winrt/Windows.Graphics.DirectX.Direct3D11.h>

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstring>
#include <mutex>
#include <thread>
#include <tuple>

#include "details.h"
#include "host.h"
#include "nvEncodeAPI.h"
#include "pace.h"

using winrt::check_hresult;
using winrt::com_ptr;
namespace wgc = winrt::Windows::Graphics::Capture;
namespace wgd = winrt::Windows::Graphics::DirectX;

namespace {
constexpr int kSlots = 6;

#define NV(call)                                              \
  if (NVENCSTATUS s = (call); s != NV_ENC_SUCCESS) {          \
    note("%s failed: %d", #call, static_cast<int>(s));        \
    return false;                                             \
  }

const NV_ENCODE_API_FUNCTION_LIST* nvenc() {
  static const auto* list = []() -> NV_ENCODE_API_FUNCTION_LIST* {
    static NV_ENCODE_API_FUNCTION_LIST f = {NV_ENCODE_API_FUNCTION_LIST_VER};
    HMODULE dll = LoadLibraryExW(L"nvEncodeAPI64.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
    auto create = dll ? reinterpret_cast<decltype(&NvEncodeAPICreateInstance)>(
                            GetProcAddress(dll, "NvEncodeAPICreateInstance"))
                      : nullptr;
    return create && create(&f) == NV_ENC_SUCCESS ? &f : nullptr;
  }();
  return list;
}

/** Textures of one size. Frames keep them alive after the capture has moved on to another size. */
struct Slots {
  std::array<com_ptr<ID3D11Texture2D>, kSlots> texture;
  std::array<std::atomic<bool>, kSlots> busy{};
};

struct GpuFrame : Frame {
  GpuFrame(std::shared_ptr<Slots> owner, int index, int w, int h) : slots(std::move(owner)), slot(index) {
    width = w;
    height = h;
  }
  ~GpuFrame() override { slots->busy[slot] = false; }
  const std::shared_ptr<Slots> slots;
  const int slot;
};

class Nvenc : public Encoder {
 public:
  explicit Nvenc(com_ptr<ID3D11Device> device) : device_(std::move(device)) {}
  ~Nvenc() override {
    if (!session_) return;
    forget();
    if (output_) nv_->nvEncDestroyBitstreamBuffer(session_, output_);
    nv_->nvEncDestroyEncoder(session_);
  }

  bool start(int width, int height, uint32_t bps, bool high) override {
    nv_ = nvenc();
    if (!nv_ || session_) return false;
    width_ = width;
    height_ = height;
    NV_ENC_OPEN_ENCODE_SESSION_EX_PARAMS open = {NV_ENC_OPEN_ENCODE_SESSION_EX_PARAMS_VER};
    open.device = device_.get();
    open.deviceType = NV_ENC_DEVICE_TYPE_DIRECTX;
    open.apiVersion = NVENCAPI_VERSION;
    NV(nv_->nvEncOpenEncodeSessionEx(&open, &session_));

    NV_ENC_PRESET_CONFIG preset = {NV_ENC_PRESET_CONFIG_VER, {NV_ENC_CONFIG_VER}};
    NV(nv_->nvEncGetEncodePresetConfigEx(session_, NV_ENC_CODEC_H264_GUID, NV_ENC_PRESET_P3_GUID,
                                         NV_ENC_TUNING_INFO_ULTRA_LOW_LATENCY, &preset));
    config_ = preset.presetCfg;
    config_.version = NV_ENC_CONFIG_VER;
    config_.profileGUID = high ? NV_ENC_H264_PROFILE_HIGH_GUID : NV_ENC_H264_PROFILE_BASELINE_GUID;
    config_.gopLength = NVENC_INFINITE_GOPLENGTH;
    config_.frameIntervalP = 1;
    config_.rcParams.rateControlMode = NV_ENC_PARAMS_RC_CBR;
    config_.rcParams.zeroReorderDelay = 1;
    config_.rcParams.lowDelayKeyFrameScale = 1;
    config_.rcParams.enableAQ = 1;
    config_.rcParams.multiPass = NV_ENC_TWO_PASS_QUARTER_RESOLUTION;
    config_.rcParams.enableMinQP = 1;
    config_.rcParams.minQP = {Pace::kBest, Pace::kBest, Pace::kBest};
    auto& h264 = config_.encodeCodecConfig.h264Config;
    h264.idrPeriod = NVENC_INFINITE_GOPLENGTH;
    h264.level = NV_ENC_LEVEL_AUTOSELECT;
    h264.repeatSPSPPS = 1;
    h264.entropyCodingMode =
        high ? NV_ENC_H264_ENTROPY_CODING_MODE_CABAC : NV_ENC_H264_ENTROPY_CODING_MODE_CAVLC;
    // Tells the viewer the colours are BT.709 and that it may show each picture at once.
    auto& vui = h264.h264VUIParameters;
    vui.videoSignalTypePresentFlag = 1;
    vui.videoFormat = NV_ENC_VUI_VIDEO_FORMAT_UNSPECIFIED;
    vui.videoFullRangeFlag = 0;
    vui.colourDescriptionPresentFlag = 1;
    vui.colourPrimaries = NV_ENC_VUI_COLOR_PRIMARIES_BT709;
    vui.transferCharacteristics = NV_ENC_VUI_TRANSFER_CHARACTERISTIC_BT709;
    vui.colourMatrix = NV_ENC_VUI_MATRIX_COEFFS_BT709;
    vui.bitstreamRestrictionFlag = 1;

    init_ = {NV_ENC_INITIALIZE_PARAMS_VER};
    init_.encodeGUID = NV_ENC_CODEC_H264_GUID;
    init_.presetGUID = NV_ENC_PRESET_P3_GUID;
    init_.tuningInfo = NV_ENC_TUNING_INFO_ULTRA_LOW_LATENCY;
    init_.encodeWidth = init_.darWidth = init_.maxEncodeWidth = width_;
    init_.encodeHeight = init_.darHeight = init_.maxEncodeHeight = height_;
    init_.enablePTD = 1;
    init_.encodeConfig = &config_;
    apply(1.0 / 60, bps);
    NV(nv_->nvEncInitializeEncoder(session_, &init_));

    NV_ENC_CREATE_BITSTREAM_BUFFER output = {NV_ENC_CREATE_BITSTREAM_BUFFER_VER};
    NV(nv_->nvEncCreateBitstreamBuffer(session_, &output));
    output_ = output.bitstreamBuffer;
    return true;
  }

  void allow(double seconds, uint32_t bps) override {
    if (bps == config_.rcParams.averageBitRate && std::abs(seconds / seconds_ - 1) < 0.02) return;
    apply(seconds, bps);
    NV_ENC_RECONFIGURE_PARAMS change = {NV_ENC_RECONFIGURE_PARAMS_VER};
    change.reInitEncodeParams = init_;
    if (auto s = nv_->nvEncReconfigureEncoder(session_, &change); s != NV_ENC_SUCCESS)
      note("reconfigure failed: %d", static_cast<int>(s));
  }

  bool encode(const Frame& frame, bool keyframe, Encoded& out) override {
    const auto& picture_in = static_cast<const GpuFrame&>(frame);
    if (!session_ || frame.width != width_ || frame.height != height_) return false;
    if (picture_in.slots != slots_) {
      forget();
      slots_ = picture_in.slots;
    }
    NV_ENC_REGISTERED_PTR& registered = registered_[picture_in.slot];
    if (!registered) {
      NV_ENC_REGISTER_RESOURCE r = {NV_ENC_REGISTER_RESOURCE_VER};
      r.resourceType = NV_ENC_INPUT_RESOURCE_TYPE_DIRECTX;
      r.width = width_;
      r.height = height_;
      r.resourceToRegister = slots_->texture[picture_in.slot].get();
      r.bufferFormat = NV_ENC_BUFFER_FORMAT_NV12;
      r.bufferUsage = NV_ENC_INPUT_IMAGE;
      NV(nv_->nvEncRegisterResource(session_, &r));
      registered = r.registeredResource;
    }
    NV_ENC_MAP_INPUT_RESOURCE map = {NV_ENC_MAP_INPUT_RESOURCE_VER};
    map.registeredResource = registered;
    NV(nv_->nvEncMapInputResource(session_, &map));
    NV_ENC_PIC_PARAMS picture = {NV_ENC_PIC_PARAMS_VER};
    picture.inputWidth = width_;
    picture.inputHeight = height_;
    picture.inputBuffer = map.mappedResource;
    picture.bufferFmt = map.mappedBufferFmt;
    picture.outputBitstream = output_;
    picture.pictureStruct = NV_ENC_PIC_STRUCT_FRAME;
    picture.inputTimeStamp = count_++;
    if (keyframe) picture.encodePicFlags = NV_ENC_PIC_FLAG_FORCEIDR | NV_ENC_PIC_FLAG_OUTPUT_SPSPPS;
    NVENCSTATUS status = nv_->nvEncEncodePicture(session_, &picture);
    NV_ENC_LOCK_BITSTREAM lock = {NV_ENC_LOCK_BITSTREAM_VER};
    lock.outputBitstream = output_;
    if (status == NV_ENC_SUCCESS) status = nv_->nvEncLockBitstream(session_, &lock);
    if (status == NV_ENC_SUCCESS) {
      auto* bytes = static_cast<uint8_t*>(lock.bitstreamBufferPtr);
      out.bytes.assign(bytes, bytes + lock.bitstreamSizeInBytes);
      out.qp = static_cast<int>(lock.frameAvgQP);
      nv_->nvEncUnlockBitstream(session_, output_);
    } else {
      note("encode failed: %d %s", static_cast<int>(status), nv_->nvEncGetLastErrorString(session_));
      if (FAILED(device_->GetDeviceRemovedReason())) give_up("graphics device lost");
    }
    nv_->nvEncUnmapInputResource(session_, map.mappedResource);
    return status == NV_ENC_SUCCESS;
  }

 private:
  void forget() {
    for (auto& r : registered_) {
      if (r) nv_->nvEncUnregisterResource(session_, r);
      r = nullptr;
    }
  }
  void apply(double seconds, uint32_t bps) {
    seconds_ = seconds;
    init_.frameRateNum = 100'000;
    init_.frameRateDen = static_cast<uint32_t>(seconds * 100'000);
    config_.rcParams.averageBitRate = config_.rcParams.maxBitRate = bps;
    // One picture's worth, so that none gets much larger.
    config_.rcParams.vbvBufferSize = config_.rcParams.vbvInitialDelay = static_cast<uint32_t>(bps * seconds);
  }
  const com_ptr<ID3D11Device> device_;
  std::shared_ptr<Slots> slots_;
  int width_ = 0, height_ = 0;
  const NV_ENCODE_API_FUNCTION_LIST* nv_ = nullptr;
  void* session_ = nullptr;
  NV_ENC_OUTPUT_PTR output_ = nullptr;
  std::array<NV_ENC_REGISTERED_PTR, kSlots> registered_{};
  NV_ENC_CONFIG config_{};
  NV_ENC_INITIALIZE_PARAMS init_{};
  uint64_t count_ = 0;
  double seconds_ = 0;
};

/** Even, and no smaller than hardware encoders accept. */
std::pair<int, int> video_size(int width, int height, int longest) {
  const double scale = std::min(1.0, double(longest) / std::max(width, height));
  return {std::max(160, int(width * scale) & ~1), std::max(64, int(height * scale) & ~1)};
}

com_ptr<ID3D11Texture2D> video_texture(ID3D11Device* device, int width, int height) {
  com_ptr<ID3D11Texture2D> texture;
  D3D11_TEXTURE2D_DESC d = {};
  d.Width = width;
  d.Height = height;
  d.MipLevels = d.ArraySize = d.SampleDesc.Count = 1;
  d.Format = DXGI_FORMAT_NV12;
  d.BindFlags = D3D11_BIND_RENDER_TARGET;
  check_hresult(device->CreateTexture2D(&d, nullptr, texture.put()));
  return texture;
}

/** Scales pictures of the screen and converts them to the colours of video. */
class Converter {
 public:
  Converter(com_ptr<ID3D11Device> device, int longest, std::shared_ptr<ScreenDetails> details)
      : device_(std::move(device)), longest_(longest), details_(std::move(details)) {
    device_->GetImmediateContext(context_.put());
    video_ = device_.as<ID3D11VideoDevice>();
    video_context_ = context_.as<ID3D11VideoContext1>();
  }

  void prepare(int from_width, int from_height) {
    from_width_ = from_width;
    from_height_ = from_height;
    std::tie(width_, height_) = video_size(from_width, from_height, longest_);
    enumerator_ = nullptr;
    processor_ = nullptr;
    D3D11_VIDEO_PROCESSOR_CONTENT_DESC c = {};
    c.InputFrameFormat = D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE;
    c.InputWidth = from_width;
    c.InputHeight = from_height;
    c.OutputWidth = width_;
    c.OutputHeight = height_;
    c.Usage = D3D11_VIDEO_USAGE_OPTIMAL_SPEED;
    check_hresult(video_->CreateVideoProcessorEnumerator(&c, enumerator_.put()));
    check_hresult(video_->CreateVideoProcessor(enumerator_.get(), 0, processor_.put()));
    video_context_->VideoProcessorSetStreamAutoProcessingMode(processor_.get(), 0, FALSE);
    video_context_->VideoProcessorSetStreamColorSpace1(processor_.get(), 0,
                                                       DXGI_COLOR_SPACE_RGB_FULL_G22_NONE_P709);
    video_context_->VideoProcessorSetOutputColorSpace1(processor_.get(),
                                                       DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P709);
    auto slots = std::make_shared<Slots>();
    for (int i = 0; i < kSlots; i++) {
      slots->texture[i] = video_texture(device_.get(), width_, height_);
      D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC v = {D3D11_VPOV_DIMENSION_TEXTURE2D};
      outputs_[i] = nullptr;
      check_hresult(video_->CreateVideoProcessorOutputView(slots->texture[i].get(), enumerator_.get(), &v,
                                                           outputs_[i].put()));
    }
    slots_ = std::move(slots);
    note("capture %dx%d, sending %dx%d", from_width, from_height, width_, height_);
  }

  /** Null while the encoder is behind. */
  std::shared_ptr<GpuFrame> convert(ID3D11Texture2D* texture) {
    if (details_) details_->frame(texture, from_width_, from_height_, width_, height_);
    int slot = -1;
    for (int i = 0; i < kSlots && slot < 0; i++)
      if (!slots_->busy[i].exchange(true)) slot = i;
    if (slot < 0) return nullptr;
    auto picture = std::make_shared<GpuFrame>(slots_, slot, width_, height_);
    com_ptr<ID3D11VideoProcessorInputView> input;
    D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC v = {0, D3D11_VPIV_DIMENSION_TEXTURE2D};
    check_hresult(video_->CreateVideoProcessorInputView(texture, enumerator_.get(), &v, input.put()));
    D3D11_VIDEO_PROCESSOR_STREAM stream = {TRUE};
    stream.pInputSurface = input.get();
    check_hresult(video_context_->VideoProcessorBlt(processor_.get(), outputs_[slot].get(), 0, 1, &stream));
    context_->Flush();
    return picture;
  }

 private:
  const com_ptr<ID3D11Device> device_;
  const int longest_;
  const std::shared_ptr<ScreenDetails> details_;
  com_ptr<ID3D11DeviceContext> context_;
  com_ptr<ID3D11VideoDevice> video_;
  com_ptr<ID3D11VideoContext1> video_context_;
  com_ptr<ID3D11VideoProcessorEnumerator> enumerator_;
  com_ptr<ID3D11VideoProcessor> processor_;
  std::shared_ptr<Slots> slots_;
  std::array<com_ptr<ID3D11VideoProcessorOutputView>, kSlots> outputs_;
  int from_width_ = 0, from_height_ = 0, width_ = 0, height_ = 0;
};

class ScreenCapture : public Capture {
 public:
  ScreenCapture(com_ptr<ID3D11Device> device, wgd::Direct3D11::IDirect3DDevice surfaces,
                wgc::GraphicsCaptureItem item, int longest, int fps, std::shared_ptr<ScreenDetails> details,
                CaptureEvents events)
      : device_(std::move(device)), surface_device_(std::move(surfaces)), item_(std::move(item)),
        events_(std::move(events)), converter_(device_, longest, std::move(details)) {
    size_ = item_.Size();
    size_.Width = std::max(1, size_.Width);
    size_.Height = std::max(1, size_.Height);
    pool_ = wgc::Direct3D11CaptureFramePool::CreateFreeThreaded(
        surface_device_, wgd::DirectXPixelFormat::B8G8R8A8UIntNormalized, 3, size_);
    converter_.prepare(size_.Width, size_.Height);
    session_ = pool_.CreateCaptureSession(item_);
    using winrt::Windows::Foundation::Metadata::ApiInformation;
    const wchar_t* type = L"Windows.Graphics.Capture.GraphicsCaptureSession";
    if (ApiInformation::IsPropertyPresent(type, L"IsBorderRequired")) session_.IsBorderRequired(false);
    const bool paced = ApiInformation::IsPropertyPresent(type, L"MinUpdateInterval");
    if (static std::atomic<bool> told; !paced && !told.exchange(true))
      note("this Windows sends at most 60 pictures a second");
    // Windows' default would hold every screen to 60 pictures a second. The interval is a little
    // under one frame, or a monitor's jitter would skip some.
    if (paced)
      session_.MinUpdateInterval(std::chrono::duration_cast<winrt::Windows::Foundation::TimeSpan>(
          std::chrono::duration<double, std::milli>(900.0 / std::max(1, fps))));
    arrived_ = pool_.FrameArrived(winrt::auto_revoke, [this](auto&&, auto&&) { on_frame(); });
    closed_ = item_.Closed(winrt::auto_revoke, [this](auto&&, auto&&) {
      std::lock_guard lock(mutex_);
      if (!stopped_) events_.ended();
    });
    session_.StartCapture();
  }

  ~ScreenCapture() override {
    arrived_.revoke();
    closed_.revoke();
    std::lock_guard lock(mutex_);
    stopped_ = true;
    try {
      session_.Close();
      pool_.Close();
    } catch (...) {
      // The window or monitor went first.
    }
  }

 private:
  using Size = winrt::Windows::Graphics::SizeInt32;

  void on_frame() {
    std::lock_guard lock(mutex_);
    if (stopped_) return;
    try {
      wgc::Direct3D11CaptureFrame frame{nullptr};
      // Only the newest picture matters if several are waiting.
      while (auto next = pool_.TryGetNextFrame()) {
        if (frame) frame.Close();
        frame = next;
      }
      if (!frame) return;
      const Size content = frame.ContentSize();
      const bool resized = content != size_ && content.Width > 0 && content.Height > 0;
      if (!resized) {
        com_ptr<ID3D11Texture2D> texture;
        auto access = frame.Surface().as<::Windows::Graphics::DirectX::Direct3D11::IDirect3DDxgiInterfaceAccess>();
        check_hresult(access->GetInterface(IID_PPV_ARGS(texture.put())));
        if (auto picture = converter_.convert(texture.get())) events_.picture(std::move(picture));
      }
      frame.Close();
      if (resized) {
        size_ = content;
        converter_.prepare(size_.Width, size_.Height);
        pool_.Recreate(surface_device_, wgd::DirectXPixelFormat::B8G8R8A8UIntNormalized, 3, size_);
      }
    } catch (...) {
      if (FAILED(device_->GetDeviceRemovedReason())) give_up("graphics device lost");
      note("picture failed: %s", caught().c_str());
    }
  }

  const com_ptr<ID3D11Device> device_;
  const wgd::Direct3D11::IDirect3DDevice surface_device_;
  std::mutex mutex_;
  bool stopped_ = false;
  const wgc::GraphicsCaptureItem item_;
  const CaptureEvents events_;
  Converter converter_;
  Size size_{};
  wgc::Direct3D11CaptureFramePool pool_{nullptr};
  wgc::GraphicsCaptureSession session_{nullptr};
  wgc::Direct3D11CaptureFramePool::FrameArrived_revoker arrived_;
  wgc::GraphicsCaptureItem::Closed_revoker closed_;
};

HMONITOR find_monitor(const Target& target) {
  struct Search {
    RECT rect;
    HMONITOR found;
  } search = {{target.x, target.y, target.x + target.width, target.y + target.height}, nullptr};
  EnumDisplayMonitors(nullptr, nullptr, [](HMONITOR monitor, HDC, LPRECT rect, LPARAM data) -> BOOL {
    auto& s = *reinterpret_cast<Search*>(data);
    if (EqualRect(rect, &s.rect)) s.found = monitor;
    return !s.found;
  }, reinterpret_cast<LPARAM>(&search));
  return search.found;
}

// For about two seconds after monitors were turned on or off, Windows refuses to capture one the usual
// way, or takes that long to begin. Desktop duplication works sooner, so it sends the first pictures.
// They lack the mouse pointer, which is why it does not send them all.
class MonitorCapture : public Capture {
 public:
  using Open = std::function<std::unique_ptr<Capture>(HMONITOR, CaptureEvents)>;
  MonitorCapture(com_ptr<ID3D11Device> device, const Target& target, int longest,
                 std::shared_ptr<ScreenDetails> details, Open open, CaptureEvents events)
      : state_(std::make_shared<State>()) {
    state_->device = std::move(device);
    state_->target = target;
    state_->longest = longest;
    state_->details = std::move(details);
    state_->open = std::move(open);
    state_->events = std::move(events);
    // Windows can block these for a second. Nothing waits for them to finish.
    std::thread([s = state_] {
      try {
        usual(s);
      } catch (...) {
        note("capture ended: %s", caught().c_str());
        std::lock_guard lock(s->mutex);
        if (!s->stopped) s->events.ended();
      }
    }).detach();
    std::thread(early, state_).detach();
  }
  ~MonitorCapture() override {
    std::unique_ptr<Capture> capture;  // Ends after the lock, which its callbacks take.
    std::lock_guard lock(state_->mutex);
    state_->stopped = true;
    state_->woken.notify_all();
    capture = std::move(state_->capture);
  }
 private:
  struct State {
    com_ptr<ID3D11Device> device;
    Target target;
    int longest = 0;
    std::shared_ptr<ScreenDetails> details;
    Open open;
    CaptureEvents events;
    std::mutex mutex;  // Held during callbacks.
    std::condition_variable woken;
    std::unique_ptr<Capture> capture;
    bool stopped = false, closed = false;
    bool usual = false, early = false;  // Which of the two has sent a picture.

    bool wait(int ms) {
      std::unique_lock lock(mutex);
      return !woken.wait_for(lock, std::chrono::milliseconds(ms), [this] { return stopped || usual; });
    }
  };

  static void usual(std::shared_ptr<State> s) {
    winrt::init_apartment(winrt::apartment_type::multi_threaded);
    ULONGLONG began = GetTickCount64();
    for (;;) {
      const HMONITOR monitor = find_monitor(s->target);
      auto capture = !monitor ? nullptr : s->open(monitor, {
        .picture = [s = s.get()](auto frame) {
          std::lock_guard lock(s->mutex);
          if (s->stopped) return;
          if (!s->usual) s->woken.notify_all();
          s->usual = true;
          s->events.picture(std::move(frame));
        },
        .ended = [s = s.get()] {
          std::lock_guard lock(s->mutex);
          s->closed = true;
          s->woken.notify_all();
        }});
      if (capture) {
        std::unique_lock lock(s->mutex);
        if (!s->stopped) {
          s->capture = std::move(capture);
          note("usual capture began");
        }
        lock.unlock();
        capture = nullptr;  // Only if stopped. The lock may not be held for this.
        lock.lock();
        s->woken.wait(lock, [&] { return s->stopped || s->closed; });
        if (s->stopped) break;
        // Windows also closes it when it adds or removes displays, so look for the monitor again.
        s->closed = false;
        capture = std::move(s->capture);
        lock.unlock();
        capture = nullptr;
        began = GetTickCount64();
        continue;
      }
      std::unique_lock lock(s->mutex);
      if (s->stopped) break;
      if ((!s->early || !monitor) && GetTickCount64() - began > 5000) {
        s->events.ended();
        break;
      }
      s->woken.wait_for(lock, std::chrono::milliseconds(GetTickCount64() - began > 5000 ? 500 : 20));
    }
    winrt::uninit_apartment();
  }

  static com_ptr<IDXGIOutputDuplication> duplicate(const State& s) {
    com_ptr<IDXGIFactory1> factory;
    com_ptr<IDXGIAdapter1> adapter;
    com_ptr<IDXGIOutputDuplication> duplication;
    if (FAILED(CreateDXGIFactory1(IID_PPV_ARGS(factory.put())))) return nullptr;
    const Target& t = s.target;
    for (UINT a = 0; factory->EnumAdapters1(a, adapter.put()) == S_OK; a++, adapter = nullptr) {
      com_ptr<IDXGIOutput> output;
      for (UINT o = 0; adapter->EnumOutputs(o, output.put()) == S_OK; o++, output = nullptr) {
        DXGI_OUTPUT_DESC d;
        const RECT want = {t.x, t.y, t.x + t.width, t.y + t.height};
        // A turned monitor's pictures would arrive on their side.
        if (FAILED(output->GetDesc(&d)) || !EqualRect(&d.DesktopCoordinates, &want) ||
            d.Rotation > DXGI_MODE_ROTATION_IDENTITY)
          continue;
        auto newer = output.try_as<IDXGIOutput1>();
        if (newer && SUCCEEDED(newer->DuplicateOutput(s.device.get(), duplication.put()))) return duplication;
      }
    }
    return nullptr;
  }

  static void early(std::shared_ptr<State> s) {
    // Normally the usual way is ready sooner than this.
    if (!s->wait(60)) return;
    try {
      Converter converter(s->device, s->longest, s->details);
      com_ptr<ID3D11DeviceContext> context;
      s->device->GetImmediateContext(context.put());
      com_ptr<ID3D11Texture2D> copy;
      bool drawn = false;
      while (s->wait(0)) {
        auto duplication = duplicate(*s);
        while (duplication && s->wait(0)) {
          DXGI_OUTDUPL_FRAME_INFO info;
          com_ptr<IDXGIResource> resource;
          const HRESULT ok = duplication->AcquireNextFrame(50, &info, resource.put());
          if (ok == DXGI_ERROR_WAIT_TIMEOUT) continue;
          if (FAILED(ok)) break;  // The display changed once more.
          if (!s->wait(0)) break;  // The usual way has a newer picture by now.
          // A display is black until Windows has drawn on it.
          drawn |= info.LastPresentTime.QuadPart != 0;
          if (!drawn) {
            duplication->ReleaseFrame();
            continue;
          }
          auto texture = resource.as<ID3D11Texture2D>();
          if (!copy) {
            D3D11_TEXTURE2D_DESC d;
            texture->GetDesc(&d);
            d.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
            d.MiscFlags = d.CPUAccessFlags = 0;
            d.Usage = D3D11_USAGE_DEFAULT;
            check_hresult(s->device->CreateTexture2D(&d, nullptr, copy.put()));
            converter.prepare(d.Width, d.Height);
          }
          context->CopyResource(copy.get(), texture.get());
          auto picture = converter.convert(copy.get());
          duplication->ReleaseFrame();
          std::lock_guard lock(s->mutex);
          if (!picture || s->stopped || s->usual) continue;
          if (!s->early) note("early picture");
          s->early = true;
          s->events.picture(std::move(picture));
        }
        duplication = nullptr;
        if (!s->wait(20)) break;
      }
    } catch (...) {
      note("early pictures failed: %s", caught().c_str());
    }
  }

  const std::shared_ptr<State> state_;
};

class WindowsGraphics : public Graphics {
 public:
  bool open() {
    if (!wgc::GraphicsCaptureSession::IsSupported()) return false;
    com_ptr<IDXGIFactory1> factory;
    check_hresult(CreateDXGIFactory1(IID_PPV_ARGS(factory.put())));
    com_ptr<IDXGIAdapter1> adapter;
    for (UINT a = 0; factory->EnumAdapters1(a, adapter.put()) == S_OK; a++, adapter = nullptr) {
      DXGI_ADAPTER_DESC1 d;
      if (FAILED(adapter->GetDesc1(&d)) || d.VendorId != 0x10de) continue;
      if (use(adapter.get())) return true;
      device_ = nullptr;
    }
    return false;
  }
  std::unique_ptr<Encoder> encoder() override { return std::make_unique<Nvenc>(device_); }
  std::shared_ptr<const Frame> blank(const Target& target, int longest) override {
    if (target.window || target.width < 1 || target.height < 1) return nullptr;
    const auto [width, height] = video_size(target.width, target.height, longest);
    try {
      return empty(width, height);
    } catch (...) {
      return nullptr;
    }
  }
  std::shared_ptr<Details> details(DetailEvents events) override { return open_details(device_.get(), std::move(events)); }
  std::unique_ptr<Capture> capture(const Target& target, int longest, int fps, std::shared_ptr<Details> tiles,
                                   CaptureEvents events) override {
    auto details = std::static_pointer_cast<ScreenDetails>(tiles);
    const HWND window = reinterpret_cast<HWND>(static_cast<uintptr_t>(target.window));
    const HMONITOR monitor = window ? nullptr : find_monitor(target);
    if (window ? !IsWindow(window) : !monitor) return nullptr;
    if (window) return open(window, nullptr, longest, fps, std::move(details), std::move(events));
    return std::make_unique<MonitorCapture>(
        device_, target, longest, details,
        [this, longest, fps, details](HMONITOR monitor, CaptureEvents events) {
          return open(nullptr, monitor, longest, fps, details, std::move(events));
        },
        std::move(events));
  }

 private:
  std::shared_ptr<const Frame> empty(int width, int height) {
    auto slots = std::make_shared<Slots>();
    slots->texture[0] = video_texture(device_.get(), width, height);
    slots->busy[0] = true;
    return std::make_shared<GpuFrame>(std::move(slots), 0, width, height);
  }
  std::unique_ptr<Capture> open(HWND window, HMONITOR monitor, int longest, int fps,
                                std::shared_ptr<ScreenDetails> details, CaptureEvents events) {
    try {
      wgc::GraphicsCaptureItem item{nullptr};
      const auto id = winrt::guid_of<wgc::GraphicsCaptureItem>();
      check_hresult(window ? interop_->CreateForWindow(window, id, winrt::put_abi(item))
                           : interop_->CreateForMonitor(monitor, id, winrt::put_abi(item)));
      return std::make_unique<ScreenCapture>(device_, surfaces_, std::move(item), longest, fps, std::move(details),
                                             std::move(events));
    } catch (...) {
      if (FAILED(device_->GetDeviceRemovedReason())) give_up("graphics device lost");
      note("capture failed: %s", caught().c_str());
      return nullptr;
    }
  }
  // Encodes one picture, because a driver can offer an encoder that does not work.
  bool use(IDXGIAdapter1* adapter) {
    const D3D_FEATURE_LEVEL level = D3D_FEATURE_LEVEL_11_1;
    com_ptr<ID3D11DeviceContext> context;
    if (FAILED(D3D11CreateDevice(adapter, D3D_DRIVER_TYPE_UNKNOWN, nullptr,
                                 D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_VIDEO_SUPPORT, &level, 1,
                                 D3D11_SDK_VERSION, device_.put(), nullptr, context.put())))
      return false;
    // The capture thread and the encoder thread both use this device.
    context.as<ID3D11Multithread>()->SetMultithreadProtected(TRUE);
    device_.as<IDXGIDevice1>()->SetMaximumFrameLatency(1);
    com_ptr<::IInspectable> surfaces;
    check_hresult(CreateDirect3D11DeviceFromDXGIDevice(device_.as<IDXGIDevice>().get(), surfaces.put()));
    surfaces_ = surfaces.as<wgd::Direct3D11::IDirect3DDevice>();
    interop_ = winrt::get_activation_factory<wgc::GraphicsCaptureItem, IGraphicsCaptureItemInterop>();
    Encoded out;
    auto test = encoder();
    return test->start(256, 256, 8'000'000, true) && test->encode(*empty(256, 256), true, out) &&
           !out.bytes.empty();
  }
  com_ptr<ID3D11Device> device_;
  wgd::Direct3D11::IDirect3DDevice surfaces_{nullptr};
  com_ptr<IGraphicsCaptureItemInterop> interop_;
};
}  // namespace

std::unique_ptr<Graphics> open_graphics() {
  try {
    auto graphics = std::make_unique<WindowsGraphics>();
    if (graphics->open()) return graphics;
  } catch (...) {
    note("graphics failed: %s", caught().c_str());
  }
  return nullptr;
}
