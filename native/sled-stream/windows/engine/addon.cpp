// The Node-API half: turns the app's messages into commands, and the engine's events into messages.
// Node's functions are looked up in the running program, because that is Sled and not node.exe.
#include <windows.h>
#include <winrt/base.h>

#include <atomic>
#include <csignal>
#include <cstdarg>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <mutex>

#include "engine.h"

extern "C" {
typedef struct napi_env__* napi_env;
typedef struct napi_value__* napi_value;
typedef struct napi_callback_info__* napi_callback_info;
typedef struct napi_threadsafe_function__* napi_threadsafe_function;
typedef napi_value (*napi_callback)(napi_env, napi_callback_info);
typedef void (*napi_finalize)(napi_env, void*, void*);
typedef void (*napi_threadsafe_function_call_js)(napi_env, napi_value, void*, void*);
}

namespace {
enum { kNumber = 3, kString = 4, kObject = 6, kFunction = 7 };
#define NODE_FUNCTIONS(F)                                                                              \
  F(napi_create_function, (napi_env, const char*, size_t, napi_callback, void*, napi_value*))          \
  F(napi_set_named_property, (napi_env, napi_value, const char*, napi_value))                          \
  F(napi_get_named_property, (napi_env, napi_value, const char*, napi_value*))                         \
  F(napi_get_cb_info, (napi_env, napi_callback_info, size_t*, napi_value*, napi_value*, void**))       \
  F(napi_typeof, (napi_env, napi_value, int*))                                                         \
  F(napi_get_value_double, (napi_env, napi_value, double*))                                            \
  F(napi_get_value_bool, (napi_env, napi_value, bool*))                                                \
  F(napi_get_value_string_utf8, (napi_env, napi_value, char*, size_t, size_t*))                        \
  F(napi_is_array, (napi_env, napi_value, bool*))                                                      \
  F(napi_get_array_length, (napi_env, napi_value, uint32_t*))                                          \
  F(napi_get_element, (napi_env, napi_value, uint32_t, napi_value*))                                   \
  F(napi_is_arraybuffer, (napi_env, napi_value, bool*))                                                \
  F(napi_get_arraybuffer_info, (napi_env, napi_value, void**, size_t*))                                \
  F(napi_create_arraybuffer, (napi_env, size_t, void**, napi_value*))                                  \
  F(napi_create_object, (napi_env, napi_value*))                                                       \
  F(napi_create_string_utf8, (napi_env, const char*, size_t, napi_value*))                             \
  F(napi_create_double, (napi_env, double, napi_value*))                                               \
  F(napi_get_boolean, (napi_env, bool, napi_value*))                                                   \
  F(napi_get_undefined, (napi_env, napi_value*))                                                       \
  F(napi_call_function, (napi_env, napi_value, napi_value, size_t, const napi_value*, napi_value*))    \
  F(napi_create_threadsafe_function,                                                                   \
    (napi_env, napi_value, napi_value, napi_value, size_t, size_t, void*, napi_finalize, void*,        \
     napi_threadsafe_function_call_js, napi_threadsafe_function*))                                     \
  F(napi_call_threadsafe_function, (napi_threadsafe_function, void*, int))
#define DECLARE(name, arguments) int(*name) arguments;
NODE_FUNCTIONS(DECLARE)

bool find_node() {
  const HMODULE program = GetModuleHandleW(nullptr);
  bool found = true;
#define FIND(name, arguments) \
  found = (name = reinterpret_cast<int(*) arguments>(GetProcAddress(program, #name))) != nullptr && found;
  NODE_FUNCTIONS(FIND)
  return found;
}

struct Value {
  napi_env env;
  napi_value value;
  int type() const {
    int t = 0;
    return value && !napi_typeof(env, value, &t) ? t : 0;
  }
  Value operator[](const char* name) const {
    napi_value v = nullptr;
    if (type() == kObject) napi_get_named_property(env, value, name, &v);
    return {env, v};
  }
  std::string text(size_t limit) const {
    size_t size = 0;
    if (type() != kString || napi_get_value_string_utf8(env, value, nullptr, 0, &size) || size > limit) return "";
    std::string s(size, 0);
    return napi_get_value_string_utf8(env, value, s.data(), size + 1, &size) ? "" : s;
  }
  double number(double otherwise) const {
    double n = otherwise;
    if (type() == kNumber) napi_get_value_double(env, value, &n);
    return n > -1e9 && n < 1e9 ? n : otherwise;
  }
  bool yes() const {
    bool b = false;
    return !napi_get_value_bool(env, value, &b) && b;
  }
  template <class Each>
  void each(uint32_t limit, Each then) const {
    bool array = false;
    uint32_t count = 0;
    if (!value || napi_is_array(env, value, &array) || !array || napi_get_array_length(env, value, &count)) return;
    for (uint32_t i = 0; i < count && i < limit; i++) {
      napi_value v = nullptr;
      if (!napi_get_element(env, value, i, &v)) then(Value{env, v});
    }
  }
};

napi_value command(napi_env env, napi_callback_info info) {
  size_t count = 1;
  napi_value argument = nullptr;
  if (napi_get_cb_info(env, info, &count, &argument, nullptr, nullptr) || !count) return nullptr;
  const Value v{env, argument};
  Command c;
  c.type = v["type"].text(16);
  c.request = v["requestId"].text(64);
  c.session = v["sessionId"].text(64);
  c.offer = v["offer"].text(65536);
  c.quality = v["quality"].text(16);
  c.channel = v["channel"].text(16);
  c.refresh = v["refreshHz"].number(60);
  c.expires_ms = v["expiresInMs"].number(0);
  c.details = v["details"].yes();
  c.files = v["files"].yes();
  c.audio = v["audio"].yes();
  const Value connectivity = v["connectivity"];
  c.relay_only = connectivity["relayOnly"].yes();
  connectivity["iceServers"].each(8, [&](Value server) {
    IceServer s;
    server["urls"].each(8, [&](Value url) { s.urls.push_back(url.text(512)); });
    s.username = server["username"].text(1024);
    s.credential = server["credential"].text(1024);
    c.servers.push_back(std::move(s));
  });
  const Value target = v["target"];
  c.target.x = int(target["x"].number(0));
  c.target.y = int(target["y"].number(0));
  c.target.width = int(target["width"].number(0));
  c.target.height = int(target["height"].number(0));
  c.target.window = std::strtoull(target["window"].text(20).c_str(), nullptr, 10);
  const Value data = v["data"];
  void* bytes = nullptr;
  size_t size = 0;
  if (data.value && !napi_is_arraybuffer(env, data.value, &c.binary) && c.binary) {
    if (!napi_get_arraybuffer_info(env, data.value, &bytes, &size) && size <= 262'144)
      c.data.assign(static_cast<char*>(bytes), size);
  } else {
    c.data = data.text(262'144);
  }
  engine_command(std::move(c));
  return nullptr;
}

napi_threadsafe_function events;
std::atomic<size_t> waiting{0};

// Runs on the thread of Node.
void deliver(napi_env env, napi_value emit, void*, void* data) {
  const std::unique_ptr<EngineEvent> event(static_cast<EngineEvent*>(data));
  waiting -= event->data.size() + 256;
  napi_value object = nullptr, undefined = nullptr;
  if (!env || !emit || napi_create_object(env, &object)) return;
  auto set = [&](const char* name, napi_value v) { napi_set_named_property(env, object, name, v); };
  auto text = [&](const std::string& s) {
    napi_value v = nullptr;
    napi_create_string_utf8(env, s.data(), s.size(), &v);
    return v;
  };
  napi_value v = nullptr;
  set("type", text(event->type));
  if (event->type == "ready") {
    set("pin", text(event->id));
  } else if (event->type == "answer") {
    set("requestId", text(event->id));
    set("answer", text(event->data));
  } else {
    set("sessionId", text(event->id));
    if (event->type == "ended" && !napi_get_boolean(env, event->lost, &v)) set("lost", v);
    if (event->type == "message") {
      set("channel", text(event->channel));
      void* bytes = nullptr;
      // Electron does not allow memory of its own to be lent, so this copies.
      if (event->binary && !napi_create_arraybuffer(env, event->data.size(), &bytes, &v))
        std::memcpy(bytes, event->data.data(), event->data.size());
      set("data", event->binary ? v : text(event->data));
    }
  }
  napi_get_undefined(env, &undefined);
  napi_call_function(env, undefined, emit, 1, &object, nullptr);
}

napi_value start(napi_env env, napi_callback_info info) {
  size_t count = 1;
  napi_value emit = nullptr, name = nullptr;
  if (napi_get_cb_info(env, info, &count, &emit, nullptr, nullptr) || !count || Value{env, emit}.type() != kFunction ||
      napi_create_string_utf8(env, "sled", 4, &name) ||
      napi_create_threadsafe_function(env, emit, nullptr, name, 0, 1, nullptr, nullptr, nullptr, deliver, &events))
    give_up("no event function");
  engine_start([](EngineEvent event) {
    waiting += event.data.size() + 256;
    auto* copy = new EngineEvent(std::move(event));
    if (napi_call_threadsafe_function(events, copy, 0)) delete copy;
  });
  return nullptr;
}
}  // namespace

size_t engine_undelivered() { return waiting; }

void note(const char* format, ...) {
  static const char* path = std::getenv("SLED_STREAM_LOG");
  if (!path) return;
  static std::recursive_mutex mutex;  // A crash inside this function is written down too.
  std::lock_guard lock(mutex);
  FILE* file = nullptr;
  if (fopen_s(&file, path, "ab")) return;
  FILETIME now;
  GetSystemTimePreciseAsFileTime(&now);
  const uint64_t ticks = uint64_t(now.dwHighDateTime) << 32 | now.dwLowDateTime;
  std::fprintf(file, "%llu engine ", ticks / 10000 - 11644473600000);
  va_list arguments;
  va_start(arguments, format);
  std::vfprintf(file, format, arguments);
  va_end(arguments);
  std::fputc('\n', file);
  std::fclose(file);
}

std::string caught(std::exception_ptr e) {
  if (!e) return "no exception";
  try {
    std::rethrow_exception(e);
  } catch (const winrt::hresult_error& e) {
    char code[16];
    std::snprintf(code, sizeof code, "%08x", static_cast<unsigned>(e.code()));
    return code;
  } catch (const std::exception& e) {
    return e.what();
  } catch (...) {
    return "unknown";
  }
}

// Without these, a crash would leave no trace. They change nothing about how the process ends.
LPTOP_LEVEL_EXCEPTION_FILTER earlier_filter;
LONG WINAPI on_crash(EXCEPTION_POINTERS* e) {
  HMODULE module = nullptr;
  char name[MAX_PATH] = "?";
  const auto at = static_cast<const char*>(e->ExceptionRecord->ExceptionAddress);
  if (GetModuleHandleExA(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, at, &module))
    GetModuleFileNameA(module, name, sizeof name);
  const char* file = std::strrchr(name, '\\');
  note("crash %08lx at %s+%llx, thread %lu", e->ExceptionRecord->ExceptionCode, file ? file + 1 : name,
       static_cast<unsigned long long>(at - reinterpret_cast<const char*>(module)), GetCurrentThreadId());
  return earlier_filter ? earlier_filter(e) : EXCEPTION_CONTINUE_SEARCH;
}
// Every std::terminate ends here. A std::set_terminate handler would only serve the thread that sets it.
void on_abort(int) {
  note("aborted: %s, thread %lu", caught().c_str(), GetCurrentThreadId());
}

void give_up(const char* why) {
  note("stopping: %s", why);
  TerminateProcess(GetCurrentProcess(), 3);
  std::abort();
}

extern "C" __declspec(dllexport) napi_value napi_register_module_v1(napi_env env, napi_value exports) {
  napi_value f = nullptr;
  if (!find_node()) return exports;
  std::signal(SIGABRT, on_abort);
  earlier_filter = SetUnhandledExceptionFilter(on_crash);
  if (!napi_create_function(env, "start", 5, start, nullptr, &f)) napi_set_named_property(env, exports, "start", f);
  if (!napi_create_function(env, "command", 7, command, nullptr, &f)) napi_set_named_property(env, exports, "command", f);
  return exports;
}
