#pragma once
#include <stdbool.h>
#include <stdint.h>
#include <string.h>

// SudoVDA 0.2 ABI, as used by ClassicOldSong/Apollo at adc5c5a0.
// The GUID is in Windows byte order. Refresh rates are in millihertz.
enum { SLED_ADD = 0x800, SLED_REMOVE = 0x801, SLED_WATCHDOG = 0x803,
       SLED_PING = 0x888, SLED_VERSION = 0x8ff };

typedef struct {
    uint32_t width, height, refresh;
    uint8_t guid[16];
    char name[14], serial[14];
} MonitorRequest;
typedef struct { uint32_t low, high, target; } MonitorTarget;
typedef bool (*DriverRequest)(void *, unsigned, const void *, unsigned, void *, unsigned);
typedef struct {
    void *driver;
    DriverRequest call;
    MonitorTarget target;
    uint8_t guid[16];
    uint32_t heartbeat_ms;
    uint32_t width, height, refresh, scale;
    bool attached;
} Monitor;

_Static_assert(sizeof(MonitorRequest) == 56 && sizeof(MonitorTarget) == 12, "SudoVDA layout");

static bool remove_monitor(Monitor *m) {
    if (!m->attached) return true;
    if (!m->call(m->driver, SLED_REMOVE, m->guid, sizeof m->guid, NULL, 0)) return false;
    m->attached = false;
    return true;
}

static bool add_monitor(Monitor *m, const MonitorRequest *request) {
    uint8_t version[4] = {0};
    uint32_t watchdog[2] = {0};
    if (m->attached || request->width < 320 || request->width > 7680 ||
        request->height < 320 || request->height > 7680 ||
        request->width * request->height > 33177600 ||
        request->refresh < 24000 || request->refresh > 240000 ||
        !m->call(m->driver, SLED_VERSION, NULL, 0, version, sizeof version) ||
        version[0] != 0 || version[1] < 2 ||
        !m->call(m->driver, SLED_WATCHDOG, NULL, 0, watchdog, sizeof watchdog)) return false;
    m->heartbeat_ms = watchdog[0] > 60 ? 20000 : watchdog[0] * 1000 / 3;
    if (!m->call(m->driver, SLED_ADD, request, sizeof *request, &m->target, sizeof m->target))
        return false;
    memcpy(m->guid, request->guid, sizeof m->guid);
    m->width = request->width;
    m->height = request->height;
    m->refresh = request->refresh;
    m->attached = true;
    return true;
}

static bool ping_monitor(Monitor *m) {
    return m->attached && (!m->heartbeat_ms || m->call(m->driver, SLED_PING, NULL, 0, NULL, 0));
}
