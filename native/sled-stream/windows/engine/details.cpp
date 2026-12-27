// The detail tiles of apps/desktop/src/remote-desktop/WindowsDetails.ts. The graphics card compares each
// picture with the one before and reports one number for each tile, so motion never waits for pixels to
// reach the CPU. Only tiles that have stood still for a moment are read back.
#include "details.h"

#include <d3dcompiler.h>
#include <wincodec.h>
#include <winrt/base.h>

#include <algorithm>
#include <array>
#include <condition_variable>
#include <deque>
#include <mutex>
#include <thread>

using winrt::check_hresult;
using winrt::com_ptr;

namespace {
constexpr int kTile = 128, kAcross = 32, kTiles = kAcross * kAcross;  // Up to 4096 pixels either way.
constexpr int kReads = 8, kBatch = 10;
constexpr ULONGLONG kStill = 200, kPause = 150;
constexpr size_t kLargest = 32'768;

const char kShader[] = R"(
Texture2D<float4> source : register(t0);
Texture2D<float4> before : register(t1);
RWTexture2D<unorm float4> now : register(u0);
RWStructuredBuffer<uint> changed : register(u1);
SamplerState smooth_ : register(s0);
cbuffer Sizes : register(b0) { uint2 size; uint scaled; uint fresh; };
[numthreads(8, 8, 1)] void main(uint3 id : SV_DispatchThreadID) {
  if (any(id.xy >= size)) return;
  float3 c = scaled ? source.SampleLevel(smooth_, (id.xy + 0.5) / size, 0).rgb : source.Load(uint3(id.xy, 0)).rgb;
  uint3 a = uint3(round(c * 255)), b = uint3(round(before.Load(uint3(id.xy, 0)).rgb * 255));
  if (fresh || any(a != b)) changed[id.y / 128 * 32 + id.x / 128] = 1;
  now[id.xy] = float4(a / 255.0, 1);
})";

com_ptr<ID3DBlob> compile() {
  HMODULE dll = LoadLibraryExW(L"d3dcompiler_47.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
  auto run = dll ? reinterpret_cast<pD3DCompile>(GetProcAddress(dll, "D3DCompile")) : nullptr;
  com_ptr<ID3DBlob> code, errors;
  if (!run || FAILED(run(kShader, sizeof kShader - 1, nullptr, nullptr, nullptr, "main", "cs_5_0",
                         D3DCOMPILE_OPTIMIZATION_LEVEL3, 0, code.put(), errors.put())))
    return nullptr;
  return code;
}

/** Only the parts every PNG needs. What Windows adds about colours would make browsers change them. */
std::string plain_png(const uint8_t* bytes, size_t size) {
  std::string kept(reinterpret_cast<const char*>(bytes), std::min<size_t>(size, 8));
  for (size_t at = 8; at + 12 <= size;) {
    const size_t length = size_t(bytes[at]) << 24 | bytes[at + 1] << 16 | bytes[at + 2] << 8 | bytes[at + 3];
    if (length > size - at - 12) return "";
    const std::string kind(reinterpret_cast<const char*>(bytes + at + 4), 4);
    if (kind == "IHDR" || kind == "IDAT" || kind == "IEND") kept.append(reinterpret_cast<const char*>(bytes + at), length + 12);
    at += length + 12;
  }
  return kept;
}

class Tiles : public ScreenDetails {
 public:
  Tiles(ID3D11Device* device, com_ptr<ID3D11ComputeShader> shader, DetailEvents events)
      : shader_(std::move(shader)), events_(std::move(events)) {
    device_.copy_from(device);
    device_->GetImmediateContext(context_.put());
    D3D11_BUFFER_DESC b = {kTiles * 4, D3D11_USAGE_DEFAULT, D3D11_BIND_UNORDERED_ACCESS, 0,
                           D3D11_RESOURCE_MISC_BUFFER_STRUCTURED, 4};
    check_hresult(device_->CreateBuffer(&b, nullptr, flags_.put()));
    check_hresult(device_->CreateUnorderedAccessView(flags_.get(), nullptr, flags_view_.put()));
    b = {kTiles * 4, D3D11_USAGE_STAGING, 0, D3D11_CPU_ACCESS_READ, 0, 0};
    for (auto& r : reads_) check_hresult(device_->CreateBuffer(&b, nullptr, r.put()));
    b = {16, D3D11_USAGE_DEFAULT, D3D11_BIND_CONSTANT_BUFFER, 0, 0, 0};
    check_hresult(device_->CreateBuffer(&b, nullptr, sizes_.put()));
    D3D11_SAMPLER_DESC s = {D3D11_FILTER_MIN_MAG_LINEAR_MIP_POINT, D3D11_TEXTURE_ADDRESS_CLAMP, D3D11_TEXTURE_ADDRESS_CLAMP,
                            D3D11_TEXTURE_ADDRESS_CLAMP};
    check_hresult(device_->CreateSamplerState(&s, sampler_.put()));
    D3D11_TEXTURE2D_DESC t = {kTile, kTile, 1, 1, DXGI_FORMAT_R8G8B8A8_UNORM, {1, 0}, D3D11_USAGE_STAGING, 0, D3D11_CPU_ACCESS_READ, 0};
    for (auto& p : pieces_) check_hresult(device_->CreateTexture2D(&t, nullptr, p.put()));
    thread_ = std::thread([this] {
      winrt::init_apartment(winrt::apartment_type::multi_threaded);
      try {
        run();
      } catch (...) {
        note("details failed: %s", caught().c_str());
        std::lock_guard lock(mutex_);
        stop_ = true;
        events_.send(std::string(12, 0));  // Nothing would take the old tiles away any more.
      }
      winrt::uninit_apartment();
    });
  }
  ~Tiles() override {
    {
      std::lock_guard lock(mutex_);
      stop_ = true;
      woken_.notify_all();
    }
    thread_.join();
  }

  void frame(ID3D11Texture2D* picture, int from_width, int from_height, int width, int height) override {
    std::lock_guard lock(mutex_);
    if (stop_) return;
    if (width > 4096 || height > 4096 || width * height > 9'000'000) {
      // Too large for the viewer. Take away what it has of an earlier size.
      if (std::exchange(width_, 0)) resized_ = true;
      height_ = 0;
      return queue_.clear();
    }
    if (width != width_ || height != height_) resize(width, height);
    if (queue_.size() == kReads - 1) {
      // The graphics card is far behind. Nothing is known about this picture, so no tile may cover it.
      fresh_ = resized_ = true;
      return queue_.clear();
    }
    com_ptr<ID3D11ShaderResourceView> source;
    check_hresult(device_->CreateShaderResourceView(picture, nullptr, source.put()));
    const uint32_t sizes[4] = {uint32_t(width), uint32_t(height), from_width != width || from_height != height, fresh_};
    context_->UpdateSubresource(sizes_.get(), 0, nullptr, sizes, 0, 0);
    const UINT zero[4] = {};
    context_->ClearUnorderedAccessViewUint(flags_view_.get(), zero);
    ID3D11ShaderResourceView* in[2] = {source.get(), shown_[last_].get()};
    ID3D11UnorderedAccessView* out[2] = {drawn_[!last_].get(), flags_view_.get()};
    ID3D11Buffer* sizes_buffer = sizes_.get();
    ID3D11SamplerState* sampler = sampler_.get();
    context_->CSSetShader(shader_.get(), nullptr, 0);
    context_->CSSetShaderResources(0, 2, in);
    context_->CSSetUnorderedAccessViews(0, 2, out, nullptr);
    context_->CSSetConstantBuffers(0, 1, &sizes_buffer);
    context_->CSSetSamplers(0, 1, &sampler);
    context_->Dispatch((width + 7) / 8, (height + 7) / 8, 1);
    ID3D11ShaderResourceView* no_in[2] = {};
    ID3D11UnorderedAccessView* no_out[2] = {};
    context_->CSSetShaderResources(0, 2, no_in);
    context_->CSSetUnorderedAccessViews(0, 2, no_out, nullptr);
    context_->CopyResource(reads_[next_].get(), flags_.get());
    context_->Flush();
    last_ = !last_;
    fresh_ = false;
    queue_.push_back({next_, ++count_});
    next_ = (next_ + 1) % kReads;
    woken_.notify_all();
  }

 private:
  struct Tile {
    ULONGLONG changed_at = 0;
    uint64_t changed_in = 0;  // The picture it last changed in.
    bool waiting = false, sent = false;
  };
  struct Read {
    int buffer;
    uint64_t picture;
  };

  void resize(int width, int height) {
    width_ = width;
    height_ = height;
    fresh_ = resized_ = true;
    queue_.clear();
    D3D11_TEXTURE2D_DESC t = {UINT(width), UINT(height), 1, 1, DXGI_FORMAT_R8G8B8A8_UNORM, {1, 0}, D3D11_USAGE_DEFAULT,
                              D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_UNORDERED_ACCESS, 0, 0};
    for (int i = 0; i < 2; i++) {
      pictures_[i] = nullptr;
      shown_[i] = nullptr;
      drawn_[i] = nullptr;
      check_hresult(device_->CreateTexture2D(&t, nullptr, pictures_[i].put()));
      check_hresult(device_->CreateShaderResourceView(pictures_[i].get(), nullptr, shown_[i].put()));
      check_hresult(device_->CreateUnorderedAccessView(pictures_[i].get(), nullptr, drawn_[i].put()));
    }
  }

  // Waiting inside Map would hold up every other thread that uses the graphics card.
  bool map(ID3D11Resource* resource, D3D11_MAPPED_SUBRESOURCE& m) {
    for (int i = 0; i < 500; i++) {
      const HRESULT ok = context_->Map(resource, 0, D3D11_MAP_READ, D3D11_MAP_FLAG_DO_NOT_WAIT, &m);
      if (SUCCEEDED(ok)) return true;
      if (ok != DXGI_ERROR_WAS_STILL_DRAWING) check_hresult(ok);
      Sleep(1);
    }
    return false;
  }

  void run() {
    check_hresult(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(images_.put())));
    ULONGLONG next = 0;
    std::unique_lock lock(mutex_);
    while (!stop_) {
      const bool busy = std::any_of(tiles_.begin(), tiles_.end(), [](const Tile& t) { return t.waiting; });
      if (queue_.empty()) woken_.wait_for(lock, std::chrono::milliseconds(busy ? 30 : 1000));
      if (stop_) return;
      if (std::exchange(resized_, false)) {
        tiles_.fill({});
        events_.send(std::string(12, 0));
      }
      if (!queue_.empty()) {
        compare(lock);
        continue;
      }
      const ULONGLONG now = GetTickCount64();
      if (now < next || !events_.room()) continue;
      next = now + kPause;
      send_still(lock, now);
    }
  }

  void compare(std::unique_lock<std::mutex>& lock) {
    const Read read = queue_.front();
    lock.unlock();
    D3D11_MAPPED_SUBRESOURCE m;
    std::array<uint32_t, kTiles> changed;
    const bool mapped = map(reads_[read.buffer].get(), m);
    if (mapped) {
      std::memcpy(changed.data(), m.pData, sizeof changed);
      context_->Unmap(reads_[read.buffer].get(), 0);
    }
    lock.lock();
    // A new size has already made this one worthless.
    if (queue_.empty() || queue_.front().picture != read.picture) return;
    queue_.pop_front();
    if (!mapped) {
      // Nobody knows what this picture changed.
      fresh_ = resized_ = true;
      return;
    }
    const ULONGLONG now = GetTickCount64();
    for (int i = 0; i < kTiles; i++) {
      if (!changed[i]) continue;
      Tile& tile = tiles_[i];
      // A tile on the viewer hides newer video, so take it away at once.
      if (std::exchange(tile.sent, false)) events_.send(header(i));
      tile.changed_at = now;
      tile.changed_in = read.picture;
      tile.waiting = true;
    }
  }

  void send_still(std::unique_lock<std::mutex>& lock, ULONGLONG now) {
    std::array<int, kBatch> chosen;
    int count = 0;
    for (int i = 0; i < kTiles && count < kBatch; i++)
      if (tiles_[i].waiting && now - tiles_[i].changed_at >= kStill) chosen[count++] = i;
    if (!count) return;
    const uint64_t picture = count_;
    for (int k = 0; k < count; k++) {
      const auto [x, y, w, h] = place(chosen[k]);
      const D3D11_BOX box = {UINT(x), UINT(y), 0, UINT(x + w), UINT(y + h), 1};
      context_->CopySubresourceRegion(pieces_[k].get(), 0, 0, 0, 0, pictures_[last_].get(), 0, &box);
      tiles_[chosen[k]].waiting = false;
    }
    context_->Flush();
    for (int k = 0; k < count && !stop_; k++) {
      const int i = chosen[k];
      const auto [x, y, w, h] = place(i);
      // One batch can fill a slow link for seconds, so the others may have to follow later.
      if (!events_.room()) {
        tiles_[i].waiting = true;
        continue;
      }
      const std::string head = header(i);
      lock.unlock();
      const std::string png = compress(pieces_[k].get(), w, h);
      lock.lock();
      // It may have changed in the meantime, or the picture may have another size now.
      if (stop_ || resized_) return;
      if (png.empty() || png.size() > kLargest || tiles_[i].changed_in > picture || tiles_[i].waiting) continue;
      tiles_[i].sent = events_.send(head + png);
    }
  }

  std::string compress(ID3D11Texture2D* piece, int width, int height) {
    D3D11_MAPPED_SUBRESOURCE m;
    if (!map(piece, m)) return "";
    std::vector<uint8_t> pixels(size_t(width) * height * 3);
    for (int y = 0; y < height; y++) {
      const uint8_t* from = static_cast<const uint8_t*>(m.pData) + y * m.RowPitch;
      uint8_t* to = &pixels[size_t(y) * width * 3];
      for (int x = 0; x < width; x++, from += 4, to += 3) to[0] = from[2], to[1] = from[1], to[2] = from[0];
    }
    context_->Unmap(piece, 0);
    com_ptr<IStream> stream;
    com_ptr<IWICBitmapEncoder> encoder;
    com_ptr<IWICBitmapFrameEncode> frame;
    WICPixelFormatGUID format = GUID_WICPixelFormat24bppBGR;
    check_hresult(CreateStreamOnHGlobal(nullptr, TRUE, stream.put()));
    check_hresult(images_->CreateEncoder(GUID_ContainerFormatPng, nullptr, encoder.put()));
    check_hresult(encoder->Initialize(stream.get(), WICBitmapEncoderNoCache));
    check_hresult(encoder->CreateNewFrame(frame.put(), nullptr));
    check_hresult(frame->Initialize(nullptr));
    check_hresult(frame->SetSize(width, height));
    check_hresult(frame->SetPixelFormat(&format));
    if (format != GUID_WICPixelFormat24bppBGR) return "";
    check_hresult(frame->WritePixels(height, width * 3, UINT(pixels.size()), pixels.data()));
    check_hresult(frame->Commit());
    check_hresult(encoder->Commit());
    STATSTG about;
    HGLOBAL memory;
    check_hresult(stream->Stat(&about, STATFLAG_NONAME));
    check_hresult(GetHGlobalFromStream(stream.get(), &memory));
    const auto* bytes = static_cast<const uint8_t*>(GlobalLock(memory));
    std::string png = bytes ? plain_png(bytes, size_t(about.cbSize.QuadPart)) : "";
    if (bytes) GlobalUnlock(memory);
    return png;
  }

  struct Place {
    int x, y, width, height;
  };
  Place place(int i) const {
    const int x = i % kAcross * kTile, y = i / kAcross * kTile;
    return {x, y, std::min(kTile, width_ - x), std::min(kTile, height_ - y)};
  }
  /** Six big-endian numbers. Without a picture after them, the viewer clears the tile. */
  std::string header(int i) const {
    const auto [x, y, w, h] = place(i);
    std::string bytes;
    for (int n : {width_, height_, x, y, w, h}) bytes += {char(n >> 8), char(n)};
    return bytes;
  }

  com_ptr<ID3D11Device> device_;
  com_ptr<ID3D11DeviceContext> context_;
  const com_ptr<ID3D11ComputeShader> shader_;
  const DetailEvents events_;
  com_ptr<ID3D11Buffer> flags_, sizes_;
  com_ptr<ID3D11UnorderedAccessView> flags_view_;
  com_ptr<ID3D11SamplerState> sampler_;
  std::array<com_ptr<ID3D11Buffer>, kReads> reads_;
  std::array<com_ptr<ID3D11Texture2D>, kBatch> pieces_;
  std::array<com_ptr<ID3D11Texture2D>, 2> pictures_;
  std::array<com_ptr<ID3D11ShaderResourceView>, 2> shown_;
  std::array<com_ptr<ID3D11UnorderedAccessView>, 2> drawn_;
  com_ptr<IWICImagingFactory> images_;

  std::mutex mutex_;
  std::condition_variable woken_;
  std::deque<Read> queue_;  // Comparisons the graphics card is still making.
  std::array<Tile, kTiles> tiles_{};
  int width_ = 0, height_ = 0, last_ = 0, next_ = 0;
  uint64_t count_ = 0;
  bool stop_ = false, fresh_ = true, resized_ = false;
  std::thread thread_;
};
}  // namespace

std::shared_ptr<ScreenDetails> open_details(ID3D11Device* device, DetailEvents events) {
  static const com_ptr<ID3DBlob> code = compile();
  com_ptr<ID3D11ComputeShader> shader;
  if (!code || FAILED(device->CreateComputeShader(code->GetBufferPointer(), code->GetBufferSize(), nullptr, shader.put())))
    return nullptr;
  try {
    return std::make_shared<Tiles>(device, std::move(shader), std::move(events));
  } catch (...) {
    note("details failed: %s", caught().c_str());
    return nullptr;
  }
}
