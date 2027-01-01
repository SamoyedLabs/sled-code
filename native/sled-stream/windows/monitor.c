#define WIN32_LEAN_AND_MEAN
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#include <windows.h>
#include <cfgmgr32.h>
#include <winioctl.h>
#include <stdio.h>
#include <stdlib.h>
#include "monitor.h"
#include "input.h"
#include "clipboard.h"
#include "desktop.h"

static HANDLE open_driver(void) {
    GUID interface = {0xe5bcc234, 0x1e0c, 0x418a, {0xa0,0xd4,0xef,0x8b,0x75,0x01,0x41,0x4d}};
    ULONG count = 0;
    if (CM_Get_Device_Interface_List_SizeW(&count, &interface, NULL,
        CM_GET_DEVICE_INTERFACE_LIST_PRESENT) != CR_SUCCESS || count < 2 || count > 65536)
        return INVALID_HANDLE_VALUE;
    WCHAR *paths = calloc(count, sizeof *paths);
    if (!paths) return INVALID_HANDLE_VALUE;
    HANDLE driver = INVALID_HANDLE_VALUE;
    if (CM_Get_Device_Interface_ListW(&interface, NULL, paths, count,
        CM_GET_DEVICE_INTERFACE_LIST_PRESENT) == CR_SUCCESS && *paths)
        driver = CreateFileW(paths, GENERIC_READ | GENERIC_WRITE,
            FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_EXISTING, 0, NULL);
    free(paths);
    return driver;
}

static bool request(void *driver, unsigned function, const void *in, unsigned size,
                    void *out, unsigned capacity) {
    DWORD bytes = 0;
    DWORD code = CTL_CODE(FILE_DEVICE_UNKNOWN, function, METHOD_BUFFERED, FILE_ANY_ACCESS);
    return DeviceIoControl(driver, code, (void *)in, size, out, capacity, &bytes, NULL)
        && bytes == capacity;
}

// Target IDs are unique only on one adapter. Never substitute the primary desktop.
static bool find_output(MonitorTarget target, WCHAR *name) {
    UINT32 n, k;
    if (GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &n, &k) || !n || !k) return false;
    DISPLAYCONFIG_PATH_INFO *paths = calloc(n, sizeof *paths);
    DISPLAYCONFIG_MODE_INFO *modes = calloc(k, sizeof *modes);
    bool found = false;
    if (paths && modes && !QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, &n, paths, &k, modes, NULL)) {
        for (UINT32 i = 0; i < n; i++) {
            DISPLAYCONFIG_PATH_TARGET_INFO t = paths[i].targetInfo;
            if (t.id != target.target || t.adapterId.LowPart != target.low ||
                (uint32_t)t.adapterId.HighPart != target.high) continue;
            DISPLAYCONFIG_PATH_SOURCE_INFO candidate = paths[i].sourceInfo;
            for (UINT32 j = 0; j < n; ++j) {
                DISPLAYCONFIG_PATH_SOURCE_INFO other = paths[j].sourceInfo;
                if (j != i && candidate.id == other.id &&
                    candidate.adapterId.LowPart == other.adapterId.LowPart &&
                    candidate.adapterId.HighPart == other.adapterId.HighPart) goto cleanup;
            }
            DISPLAYCONFIG_SOURCE_DEVICE_NAME source = {0};
            source.header.type = DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME;
            source.header.size = sizeof source;
            source.header.adapterId = paths[i].sourceInfo.adapterId;
            source.header.id = paths[i].sourceInfo.id;
            if (!DisplayConfigGetDeviceInfo(&source.header)) {
                memcpy(name, source.viewGdiDeviceName, sizeof source.viewGdiDeviceName);
                found = true;
            }
            break;
        }
    }
cleanup:
    free(paths);
    free(modes);
    return found;
}

static bool parse_id(const char *hex, MonitorRequest *r) {
    if (strlen(hex) != 32) return false;
    for (unsigned i = 0; i < 16; ++i) {
        const char *digits = "0123456789abcdef";
        const char *a = strchr(digits, hex[i*2]), *b = strchr(digits, hex[i*2+1]);
        if (!a || !b) return false;
        r->guid[i] = (uint8_t)((a - digits) * 16 + (b - digits));
    }
    r->guid[7] = (r->guid[7] & 15) | 0x80;
    r->guid[8] = (r->guid[8] & 63) | 0x80;
    memcpy(r->serial, hex, 13);
    memcpy(r->name, "Sled", 5);
    return true;
}

static uint32_t dimension(const char *value) {
    if (!*value || strlen(value) > 6 || strspn(value, "0123456789") != strlen(value)) return 0;
    return (uint32_t)strtoul(value, NULL, 10);
}

static bool bounds_for(const WCHAR *name, RECT *bounds) {
    DEVMODEW mode = {0};
    mode.dmSize = sizeof mode;
    if (!EnumDisplaySettingsW(name, ENUM_CURRENT_SETTINGS, &mode)) return false;
    return SetRect(bounds, mode.dmPosition.x, mode.dmPosition.y,
        mode.dmPosition.x + mode.dmPelsWidth, mode.dmPosition.y + mode.dmPelsHeight);
}

static bool window_bounds(HWND window, DWORD pid, RECT *rect) {
    DWORD owner = 0;
    if (!GetWindowThreadProcessId(window, &owner) || pid != owner ||
        !IsWindowVisible(window) || IsIconic(window) || GetAncestor(window, GA_ROOT) != window) return false;
    typedef HRESULT (WINAPI *GetAttribute)(HWND, DWORD, PVOID, DWORD);
    static GetAttribute get;
    if (!get) {
        HMODULE dwm = LoadLibraryExW(L"dwmapi.dll", NULL, LOAD_LIBRARY_SEARCH_SYSTEM32);
        if (!dwm) return false;
        FARPROC proc = GetProcAddress(dwm, "DwmGetWindowAttribute");
        memcpy(&get, &proc, sizeof get);
    }
    return get && SUCCEEDED(get(window, 9 /* DWMWA_EXTENDED_FRAME_BOUNDS */, rect, sizeof *rect)) && !IsRectEmpty(rect);
}

// Viewers send sizes in points. Keep the window inside the monitor it is already on.
static bool resize_window(HWND window, DWORD pid, unsigned width, unsigned height) {
    RECT visible, outer;
    MONITORINFO info = {0};
    info.cbSize = sizeof info;
    if (IsZoomed(window)) ShowWindow(window, SW_SHOWNOACTIVATE);
    if (!window_bounds(window, pid, &visible) || !GetWindowRect(window, &outer) ||
        !GetMonitorInfoW(MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST), &info)) return false;
    UINT dpi = GetDpiForWindow(window);
    if (!dpi) return false;
    // Windows 10 and later draw an invisible resize border around the visible frame.
    int border_x = (outer.right - outer.left) - (visible.right - visible.left);
    int border_y = (outer.bottom - outer.top) - (visible.bottom - visible.top);
    RECT area = info.rcWork;
    int w = MulDiv(width, dpi, 96), h = MulDiv(height, dpi, 96);
    if (w > area.right - area.left) w = area.right - area.left;
    if (h > area.bottom - area.top) h = area.bottom - area.top;
    int x = visible.left, y = visible.top;
    if (x + w > area.right) x = area.right - w;
    if (y + h > area.bottom) y = area.bottom - h;
    if (x < area.left) x = area.left;
    if (y < area.top) y = area.top;
    return SetWindowPos(window, NULL, x - (visible.left - outer.left), y - (visible.top - outer.top),
        w + border_x, h + border_y, SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS);
}

static BOOL CALLBACK list_window(HWND window, LPARAM unused) {
    (void)unused;
    DWORD pid = 0;
    RECT rect;
    GetWindowThreadProcessId(window, &pid);
    if (pid && window_bounds(window, pid, &rect))
        printf("%llu %lu\n", (unsigned long long)(uintptr_t)window, pid);
    return TRUE;
}

// Reads the control pipe on its own thread, so that input is handled the moment it arrives.
typedef struct { HANDLE pipe, filled, emptied; char bytes[2048]; DWORD count; } Inbox;
static DWORD WINAPI fill_inbox(void *inbox) {
    Inbox *in = inbox;
    do {
        if (!ReadFile(in->pipe, in->bytes, sizeof in->bytes, &in->count, NULL)) in->count = 0;
        SetEvent(in->filled);
    } while (in->count && !WaitForSingleObject(in->emptied, INFINITE));
    return 0;
}

// The control pipe is inherited. EOF releases all held input and any owned display.
static int serve(HANDLE parent, Monitor *m, HANDLE guardian, const WCHAR *device, HWND window, DWORD pid) {
    Controls controls = {0};
    ULONGLONG start = GetTickCount64(), ping = start, check = 0, taskbar_ready_at = 0, next_nudge = 0;
    bool announced = false, taskbar_refreshed = false;
    HANDLE taskbar_thread = NULL;
    DWORD baseline = 0;
    char line[2 * MAX_CLIP_BYTES + 19];
    unsigned used = 0, width, height, refresh, percent, repairs = 0, taskbar_nudges = 0;
    int result = 5;
    WINDOWPLACEMENT original = {0};
    static Inbox inbox;
    inbox.pipe = parent;
    inbox.filled = CreateEventW(NULL, FALSE, FALSE, NULL);
    inbox.emptied = CreateEventW(NULL, FALSE, FALSE, NULL);
    HANDLE reader = inbox.filled && inbox.emptied ? CreateThread(NULL, 0, fill_inbox, &inbox, 0, NULL) : NULL;
    if (!reader) return result;
    CloseHandle(reader);
    for (;;) {
        ULONGLONG now = GetTickCount64();
        if (now >= ping && m->heartbeat_ms) {
            if (!ping_monitor(m)) { result = 6; break; }
            ping = now + m->heartbeat_ms;
        }
        if (now >= check) {
            if (guardian && !tell_guardian(guardian, m->guid)) { result = 8; break; }
            if (m->attached && !isolated(m)) {
                if (repairs++ == 20 || !isolate(m, m->scale)) break;
                taskbar_refreshed = false;
                taskbar_nudges = 0;
                taskbar_ready_at = 0;
                next_nudge = 0;
            }
            if (taskbar_thread && WaitForSingleObject(taskbar_thread, 0) == WAIT_OBJECT_0) {
                CloseHandle(taskbar_thread);
                taskbar_thread = NULL;
                next_nudge = now + 500;
            }
            if (m->attached && !taskbar_thread && taskbar_nudges < 8) {
                if (taskbar_ready_for(m->width, m->height, m->scale)) {
                    if (!taskbar_ready_at) taskbar_ready_at = now;
                    HWND taskbar = FindWindowW(L"Shell_TrayWnd", NULL);
                    if (now - taskbar_ready_at >= 1000 && now >= next_nudge &&
                        (!taskbar_refreshed || (taskbar && taskbar_needs_refresh(taskbar)))) {
                        taskbar_thread = start_taskbar_refresh();
                        taskbar_refreshed = true;
                        taskbar_nudges++;
                        next_nudge = now + 1000;
                    }
                } else {
                    taskbar_ready_at = 0;
                }
            }
            RECT rect;
            WCHAR name[CCHDEVICENAME] = {0};
            if (window) {
                if (!window_bounds(window, pid, &rect)) break;
                controls.bounds = rect;
                if (GetForegroundWindow() != window) release_all(&controls);
            } else if ((m->attached && !find_output(m->target, name)) ||
                !bounds_for(m->attached ? name : device, &rect)) {
                if (announced || now - start >= 5000) break;
                Sleep(20);
                continue;
            }
            if (!announced) {
                controls.bounds = rect;
                printf("%ld %ld %ld %ld\n", rect.left, rect.top, rect.right-rect.left, rect.bottom-rect.top);
                if (fflush(stdout) || ferror(stdout)) break;
                announced = true;
                result = 0;
            } else if (!EqualRect(&rect, &controls.bounds)) break;
            check = now + (window ? 100 : 500);
        }
        now = GetTickCount64();
        ULONGLONG next = m->heartbeat_ms && ping < check ? ping : check;
        if (WaitForSingleObject(inbox.filled, next > now ? (DWORD)(next - now) : 0) != WAIT_OBJECT_0) continue;
        if (!inbox.count) break;
        for (DWORD i = 0; i < inbox.count; ++i) {
            if (inbox.bytes[i] == '\n') {
                line[used] = 0;
                if (!strncmp(line, "clip", 4)) {
                    if (!clipboard_command(line, &baseline)) goto done;
                } else if (m->attached && sscanf(line, "display %6u %6u %6u %3u", &width, &height, &refresh, &percent) == 4) {
                    release_all(&controls);
                    adapt_display(m, width, height, refresh, percent);
                    announced = false;
                    taskbar_refreshed = false;
                    taskbar_nudges = 0;
                    taskbar_ready_at = 0;
                    next_nudge = 0;
                    start = GetTickCount64();
                    check = 0;
                } else if (sscanf(line, "resize %5u %5u", &width, &height) == 2) {
                    if (!window || width < 200 || width > 7680 || height < 200 || height > 7680) {
                        used = 0;
                        continue;
                    }
                    if (!original.length) {
                        original.length = sizeof original;
                        if (!GetWindowPlacement(window, &original)) original.length = 0;
                    }
                    release_all(&controls);
                    if (original.length) resize_window(window, pid, width, height);
                } else if (window && (!window_bounds(window, pid, &controls.bounds) || GetForegroundWindow() != window)) {
                    release_all(&controls);
                } else if (used >= 96 || !dispatch(&controls, line)) goto done;
                used = 0;
            } else if (used < sizeof line - 1) line[used++] = inbox.bytes[i];
            else goto done;
        }
        SetEvent(inbox.emptied);
    }
done:
    if (taskbar_thread) {
        WaitForSingleObject(taskbar_thread, 1000);
        CloseHandle(taskbar_thread);
    }
    release_all(&controls);
    DWORD owner = 0;
    if (original.length && GetWindowThreadProcessId(window, &owner) && owner == pid) {
        original.flags |= WPF_ASYNCWINDOWPLACEMENT;
        SetWindowPlacement(window, &original);
    }
    return result;
}

int main(int argc, char **argv) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    Monitor m = { .call = request };
    bool detached = argc == 4 && !strcmp(argv[1], "guard-detached");
    if (detached || (argc == 4 && !strcmp(argv[1], "guard"))) {
        if (detached) m.driver = open_driver();
        return guard(detached, argv + 2, &m);
    }
    MonitorRequest r = {0};
    // The app's last resort, when both the helper and its guardian are gone.
    if (argc == 3 && !strcmp(argv[1], "recover") && parse_id(argv[2], &r)) {
        static Desktop saved;
        Layout now;
        // With the monitors already back, the windows are the user's to move again.
        bool restore = read_desktop(&saved) && !(read_layout(&now) && same_layout(&saved.layout, &now));
        if (restore) {
            reset_primary_scale_before_restore(&saved);
            restore_layout(&saved.layout);
        }
        m.driver = open_driver();
        memcpy(m.guid, r.guid, sizeof m.guid);
        m.attached = true;
        bool removed = remove_monitor(&m);
        if (restore && !restore_desktop(&saved, 1000)) return 10;
        return removed ? 0 : 7;
    }
    HANDLE parent = GetStdHandle(STD_INPUT_HANDLE);
    if (GetFileType(parent) != FILE_TYPE_PIPE) return 2;
    if (argc == 2 && !strcmp(argv[1], "primary")) return serve(parent, &m, NULL, NULL, NULL, 0);
    if (argc == 2 && !strcmp(argv[1], "windows")) return EnumWindows(list_window, 0) ? 0 : 3;
    if (argc == 4 && !strcmp(argv[1], "window")) {
        HWND window = (HWND)(uintptr_t)strtoull(argv[2], NULL, 10);
        DWORD pid = strtoul(argv[3], NULL, 10);
        RECT rect;
        if (!window || !pid || !window_bounds(window, pid, &rect)) return 3;
        // Windows refuses the foreground to a process that has not sent any input.
        INPUT nudge = { .type = INPUT_MOUSE };
        SendInput(1, &nudge, sizeof nudge);
        SetForegroundWindow(window);
        return serve(parent, &m, NULL, NULL, window, pid);
    }
    if (argc == 4 && !strcmp(argv[1], "display")) {
        POINT point = {strtol(argv[2], NULL, 10), strtol(argv[3], NULL, 10)};
        HMONITOR monitor = MonitorFromPoint(point, MONITOR_DEFAULTTONULL);
        MONITORINFOEXW info = {0};
        info.cbSize = sizeof info;
        if (!monitor || !GetMonitorInfoW(monitor, (MONITORINFO *)&info)) return 3;
        return serve(parent, &m, NULL, info.szDevice, NULL, 0);
    }
    if (argc != 6 || !parse_id(argv[1], &r)) return 2;
    r.width = dimension(argv[2]);
    r.height = dimension(argv[3]);
    r.refresh = dimension(argv[4]);
    m.driver = open_driver();
    if (m.driver == INVALID_HANDLE_VALUE) return 3;
    static Desktop before;
    HANDLE guardian = NULL;
    int result = 4;
    if (save_desktop(&before) && (guardian = start_guardian()) && tell_guardian(guardian, r.guid) &&
        add_monitor(&m, &r)) {
        print_desktop(&before);
        result = isolate(&m, dimension(argv[5])) ? serve(parent, &m, guardian, NULL, NULL, 0) : 9;
        printf("ended\n");
        fflush(stdout);
        // Before the virtual display goes, so that there is always a display.
        reset_primary_scale_before_restore(&before);
        restore_layout(&before.layout);
        if (!remove_monitor(&m)) result = 7;
        if (!restore_desktop(&before, 500)) result = 10;
    }
    if (guardian) tell_guardian(guardian, (uint8_t[16]){0});
    CloseHandle(m.driver);
    return result;
}
