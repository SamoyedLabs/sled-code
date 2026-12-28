#pragma once
#include <windows.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include "monitor.h"

// While a viewer uses the virtual display, it is the PC's only display. This file turns the real
// monitors off and puts everything back. Nothing is saved to Windows' display database, so signing
// out or restarting still ends in the layout Windows remembers.

enum { MAX_PATHS = 16, MAX_WINDOWS = 1024 };

typedef struct {
    UINT32 paths, modes;
    DISPLAYCONFIG_PATH_INFO path[MAX_PATHS];
    DISPLAYCONFIG_MODE_INFO mode[3 * MAX_PATHS];
} Layout;

typedef struct {
    HWND window;
    DWORD pid;
    RECT rect;
    WINDOWPLACEMENT placement;
    bool topmost;
} SavedWindow;

typedef struct {
    Layout layout;
    POINT cursor;
    RECT work[MAX_PATHS]; // Taskbars come back seconds after their monitors.
    unsigned areas;
    unsigned windows;
    SavedWindow window[MAX_WINDOWS]; // Front to back. Last, so that only the used part is sent.
} Desktop;

static bool read_layout(Layout *l) {
    l->paths = MAX_PATHS;
    l->modes = 3 * MAX_PATHS;
    return !QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, &l->paths, l->path, &l->modes, l->mode, NULL);
}

static const DISPLAYCONFIG_SOURCE_MODE *source_mode(const Layout *l, UINT32 i) {
    UINT32 k = l->path[i].sourceInfo.modeInfoIdx;
    return k < l->modes ? &l->mode[k].sourceMode : NULL;
}

// Adapter IDs change when the graphics driver restarts, so compare monitors by target.
static bool same_layout(const Layout *a, const Layout *b) {
    if (a->paths != b->paths) return false;
    for (UINT32 i = 0; i < a->paths; i++) {
        const DISPLAYCONFIG_PATH_TARGET_INFO *t = &a->path[i].targetInfo;
        const DISPLAYCONFIG_SOURCE_MODE *s = source_mode(a, i);
        bool found = false;
        for (UINT32 j = 0; s && j < b->paths && !found; j++) {
            const DISPLAYCONFIG_PATH_TARGET_INFO *u = &b->path[j].targetInfo;
            const DISPLAYCONFIG_SOURCE_MODE *r = source_mode(b, j);
            found = r && t->id == u->id && t->rotation == u->rotation && t->scaling == u->scaling &&
                t->refreshRate.Numerator == u->refreshRate.Numerator &&
                t->refreshRate.Denominator == u->refreshRate.Denominator && !memcmp(s, r, sizeof *s);
        }
        if (!found) return false;
    }
    return true;
}

static bool is_target(const DISPLAYCONFIG_PATH_INFO *p, MonitorTarget t) {
    return p->targetInfo.id == t.target && p->targetInfo.adapterId.LowPart == t.low &&
        (uint32_t)p->targetInfo.adapterId.HighPart == t.high;
}

static BOOL CALLBACK save_window(HWND window, LPARAM desktop) {
    Desktop *d = (Desktop *)desktop;
    SavedWindow *w = &d->window[d->windows];
    WCHAR name[24];
    if (d->windows == MAX_WINDOWS) return FALSE;
    if (!IsWindowVisible(window) || !GetClassNameW(window, name, 24) ||
        !wcscmp(name, L"Progman") || !wcscmp(name, L"WorkerW") ||
        !wcscmp(name, L"Shell_TrayWnd") || !wcscmp(name, L"Shell_SecondaryTrayWnd")) return TRUE;
    w->placement.length = sizeof w->placement;
    if (!GetWindowThreadProcessId(window, &w->pid) || !GetWindowRect(window, &w->rect) ||
        IsRectEmpty(&w->rect) || !GetWindowPlacement(window, &w->placement)) return TRUE;
    w->window = window;
    w->topmost = GetWindowLongW(window, GWL_EXSTYLE) & WS_EX_TOPMOST;
    d->windows++;
    return TRUE;
}

static BOOL CALLBACK save_area(HMONITOR monitor, HDC dc, RECT *unused, LPARAM desktop) {
    (void)dc, (void)unused;
    Desktop *d = (Desktop *)desktop;
    MONITORINFO info = { .cbSize = sizeof info };
    if (d->areas < MAX_PATHS && GetMonitorInfoW(monitor, &info)) d->work[d->areas++] = info.rcWork;
    return TRUE;
}

static bool same_areas(const Desktop *d) {
    static Desktop now;
    now.areas = 0;
    EnumDisplayMonitors(NULL, NULL, save_area, (LPARAM)&now);
    unsigned found = 0;
    for (unsigned i = 0; i < d->areas; i++)
        for (unsigned j = 0; j < now.areas; j++) found += EqualRect(&d->work[i], &now.work[j]) != 0;
    return found == d->areas;
}

static bool save_desktop(Desktop *d) {
    d->windows = d->areas = 0;
    EnumDisplayMonitors(NULL, NULL, save_area, (LPARAM)d);
    GetCursorPos(&d->cursor);
    EnumWindows(save_window, (LPARAM)d);
    return read_layout(&d->layout) && d->layout.paths;
}

static bool still_open(const SavedWindow *w) {
    DWORD pid = 0;
    return GetWindowThreadProcessId(w->window, &pid) && pid == w->pid;
}

static bool in_place(const SavedWindow *w) {
    WINDOWPLACEMENT now = { .length = sizeof now };
    const RECT *saved = &w->placement.rcNormalPosition;
    RECT rect;
    if (!GetWindowPlacement(w->window, &now) || !GetWindowRect(w->window, &rect)) return true;
    if (now.showCmd != w->placement.showCmd) return false;
    // A snapped window has another normal size, which cannot be set from here.
    bool snapped = now.showCmd == SW_SHOWNORMAL && (saved->right - saved->left != w->rect.right - w->rect.left ||
        saved->bottom - saved->top != w->rect.bottom - w->rect.top);
    return (snapped || EqualRect(&now.rcNormalPosition, saved)) &&
        (now.showCmd == SW_SHOWMINIMIZED || EqualRect(&rect, &w->rect));
}

static void place(const SavedWindow *w) {
    WINDOWPLACEMENT p = w->placement, now = { .length = sizeof now };
    const RECT *r = &w->rect;
    UINT quiet = SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_ASYNCWINDOWPOS;
    // Setting the placement of a snapped window would unsnap it, so only do that if it is wrong.
    if (p.showCmd == SW_SHOWNORMAL && GetWindowPlacement(w->window, &now) && now.showCmd == p.showCmd &&
        EqualRect(&now.rcNormalPosition, &p.rcNormalPosition)) {
        SetWindowPos(w->window, NULL, r->left, r->top, r->right - r->left, r->bottom - r->top, quiet);
        return;
    }
    p.flags |= WPF_ASYNCWINDOWPLACEMENT;
    // A maximized window only changes monitor from its normal state. None of these take the focus.
    if (p.showCmd != SW_SHOWMINIMIZED) {
        p.showCmd = SW_SHOWNOACTIVATE;
        SetWindowPlacement(w->window, &p);
    }
    if (w->placement.showCmd == SW_SHOWMINIMIZED) p.showCmd = SW_SHOWMINNOACTIVE;
    if (w->placement.showCmd == SW_SHOWMAXIMIZED) p.showCmd = SW_SHOWMAXIMIZED;
    if (p.showCmd != SW_SHOWNOACTIVATE) SetWindowPlacement(w->window, &p);
    else SetWindowPos(w->window, NULL, r->left, r->top, r->right - r->left, r->bottom - r->top, quiet);
}

// Windows opened during the session, and any that Windows left behind, must be reachable.
static BOOL CALLBACK rescue_window(HWND window, LPARAM desktop) {
    const Desktop *d = (const Desktop *)desktop;
    RECT r;
    MONITORINFO info = { .cbSize = sizeof info };
    if (!IsWindowVisible(window) || IsIconic(window) || !GetWindowRect(window, &r) ||
        IsRectEmpty(&r) || MonitorFromRect(&r, MONITOR_DEFAULTTONULL)) return TRUE;
    for (unsigned i = 0; i < d->windows; i++) if (d->window[i].window == window) return TRUE;
    if (GetMonitorInfoW(MonitorFromWindow(window, MONITOR_DEFAULTTOPRIMARY), &info))
        SetWindowPos(window, NULL, info.rcWork.left, info.rcWork.top, 0, 0,
            SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS);
    return TRUE;
}

typedef struct { Desktop *desktop; unsigned at; bool sorted; } Order;
static BOOL CALLBACK check_order(HWND window, LPARAM order) {
    Order *o = (Order *)order;
    for (unsigned i = 0; i < o->desktop->windows; i++) {
        if (o->desktop->window[i].window != window) continue;
        if (i < o->at) o->sorted = false;
        o->at = i;
        break;
    }
    return TRUE;
}

static bool in_order(Desktop *d) {
    Order order = { d, 0, true };
    EnumWindows(check_order, (LPARAM)&order);
    return order.sorted;
}

// Each window goes below the one before it, so these must not be asynchronous: programs would then
// handle them in any order. That means skipping windows that are hung.
static void sort_windows(const Desktop *d) {
    HWND above = HWND_TOP;
    for (unsigned i = 0; i < d->windows; i++) {
        const SavedWindow *w = &d->window[i];
        if (w->topmost || !still_open(w) || IsHungAppWindow(w->window)) continue;
        if (SetWindowPos(w->window, above, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE |
                SWP_NOOWNERZORDER | SWP_NOSENDCHANGING)) above = w->window;
    }
}

static void restore_layout(Layout *l) {
    if (!SetDisplayConfig(l->paths, l->path, l->modes, l->mode, SDC_APPLY | SDC_USE_SUPPLIED_DISPLAY_CONFIG))
        return;
    // A monitor was unplugged or the driver restarted: use what Windows remembers.
    if (SetDisplayConfig(0, NULL, 0, NULL, SDC_APPLY | SDC_USE_DATABASE_CURRENT))
        SetDisplayConfig(0, NULL, 0, NULL, SDC_APPLY | SDC_TOPOLOGY_EXTEND);
}

// Windows puts most windows back itself, including snapped ones, once its taskbars have returned.
// Moving them earlier only competes with it, so fix what is still wrong after it has stopped.
// Returns when nothing has needed fixing for `quiet` milliseconds.
static bool restore_desktop(Desktop *d, DWORD quiet) {
    ULONGLONG start = GetTickCount64(), tried = 0, changed = 0;
    unsigned wrong = 0, rounds = 0;
    for (;; Sleep(50)) {
        ULONGLONG now = GetTickCount64();
        Layout current;
        if (!read_layout(&current) || !same_layout(&d->layout, &current)) {
            if (now - start > 20000) return false;
            if (!tried || now - tried > 1000) {
                restore_layout(&d->layout);
                tried = GetTickCount64();
            }
            changed = 0;
            continue;
        }
        if (!changed) {
            SetCursorPos(d->cursor.x, d->cursor.y);
            changed = now;
        }
        if (now - start < 30000 && !same_areas(d)) {
            changed = now;
            continue;
        }
        unsigned count = 0;
        for (unsigned i = 0; i < d->windows; i++)
            count += still_open(&d->window[i]) && !in_place(&d->window[i]);
        bool sorted = count || in_order(d);
        if (count != wrong) {
            wrong = count;
            changed = now;
        }
        if ((!count && sorted) || rounds == 4) {
            if (now - changed >= quiet) break;
        } else if (now - changed >= (rounds ? 200u : 4000u)) {
            for (unsigned i = 0; count && i < d->windows; i++)
                if (still_open(&d->window[i]) && !in_place(&d->window[i])) place(&d->window[i]);
            if (!count) sort_windows(d);
            rounds++;
            changed = now;
        }
    }
    EnumWindows(rescue_window, (LPARAM)d);
    return true;
}

// Undocumented, but the only way to set one display's scale; Windows' own Settings app uses it.
// The steps count from the scale Windows recommends for that display.
static void set_scale(const DISPLAYCONFIG_PATH_SOURCE_INFO *source, unsigned percent) {
    static const unsigned steps[] = { 100, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500 };
    struct { DISPLAYCONFIG_DEVICE_INFO_HEADER header; INT32 min, current, max; } get = {0};
    struct { DISPLAYCONFIG_DEVICE_INFO_HEADER header; INT32 step; } set = {0};
    get.header.type = (DISPLAYCONFIG_DEVICE_INFO_TYPE)-3;
    get.header.size = sizeof get;
    get.header.adapterId = source->adapterId;
    get.header.id = source->id;
    if (DisplayConfigGetDeviceInfo(&get.header)) return;
    INT32 step = 0;
    while (step < 11 && steps[step + 1] <= percent) step++;
    step += get.min;
    if (step > get.max) step = get.max;
    if (step == get.current) return;
    set.header = get.header;
    set.header.type = (DISPLAYCONFIG_DEVICE_INFO_TYPE)-4;
    set.header.size = sizeof set;
    set.step = step;
    DisplayConfigSetDeviceInfo(&set.header);
}

// The app keeps this line, in case both the helper and its guardian are ended.
static void print_desktop(const Desktop *d) {
    const uint8_t *bytes = (const uint8_t *)d;
    printf("desktop:");
    for (size_t i = 0; i < offsetof(Desktop, window) + d->windows * sizeof *d->window; i++) printf("%02x", bytes[i]);
    printf("\n");
    fflush(stdout);
}

static bool read_bytes(void *to, size_t size) {
    unsigned value;
    for (size_t i = 0; i < size; i++) {
        if (scanf("%2x", &value) != 1) return false;
        ((uint8_t *)to)[i] = (uint8_t)value;
    }
    return true;
}

static bool read_desktop(Desktop *d) {
    return read_bytes(d, offsetof(Desktop, window)) && d->layout.paths <= MAX_PATHS &&
        d->layout.modes <= 3 * MAX_PATHS && d->areas <= MAX_PATHS && d->windows <= MAX_WINDOWS &&
        read_bytes(d->window, d->windows * sizeof *d->window);
}

static bool isolated(const Monitor *m) {
    Layout l;
    if (!read_layout(&l) || l.paths != 1 || !is_target(&l.path[0], m->target)) return false;
    const DISPLAYCONFIG_SOURCE_MODE *s = source_mode(&l, 0);
    return s && s->width == m->width && s->height == m->height;
}

static void want_refresh(DISPLAYCONFIG_PATH_TARGET_INFO *target, const Monitor *m) {
    target->modeInfoIdx = DISPLAYCONFIG_PATH_MODE_IDX_INVALID;
    target->refreshRate.Numerator = m->refresh;
    target->refreshRate.Denominator = 1000;
    target->scanLineOrdering = DISPLAYCONFIG_SCANLINE_ORDERING_PROGRESSIVE;
}

// Gives the virtual display its size and makes it the main one while the real monitors are still on.
// Windows draws nothing on a display for seconds after changing it, but goes on drawing on one that
// only loses its neighbours, so this shows the desktop a second sooner. Fails until Windows has
// noticed the display.
static bool lead(const Monitor *m, unsigned percent) {
    Layout l;
    if (!read_layout(&l)) return false;
    for (UINT32 i = 0; i < l.paths; i++) {
        if (!is_target(&l.path[i], m->target)) continue;
        DISPLAYCONFIG_SOURCE_MODE *mode = (DISPLAYCONFIG_SOURCE_MODE *)source_mode(&l, i);
        if (!mode) return true;
        POINTL origin = mode->position;
        for (UINT32 j = 0; j < l.modes; j++) {
            if (l.mode[j].infoType != DISPLAYCONFIG_MODE_INFO_TYPE_SOURCE) continue;
            l.mode[j].sourceMode.position.x -= origin.x;
            l.mode[j].sourceMode.position.y -= origin.y;
        }
        mode->width = m->width;
        mode->height = m->height;
        want_refresh(&l.path[i].targetInfo, m);
        // Only saves time, so a failure does not matter.
        if (SetDisplayConfig(l.paths, l.path, l.modes, l.mode, SDC_APPLY | SDC_USE_SUPPLIED_DISPLAY_CONFIG |
                SDC_ALLOW_CHANGES) || !read_layout(&l)) return true;
        for (i = 0; i < l.paths; i++) {
            if (!is_target(&l.path[i], m->target) || !(mode = (DISPLAYCONFIG_SOURCE_MODE *)source_mode(&l, i)) ||
                mode->position.x || mode->position.y || mode->width != m->width || mode->height != m->height) continue;
            set_scale(&l.path[i].sourceInfo, percent);
            // The app can start capturing. The same line follows once the real monitors are off.
            printf("0 0 %u %u\n", m->width, m->height);
            fflush(stdout);
        }
        return true;
    }
    return false;
}

// Makes the virtual display the only active one. Fails until Windows has noticed the display.
static bool use_only(const Monitor *m, unsigned percent, UINT32 flags) {
    Layout l;
    if (!read_layout(&l)) return false;
    for (UINT32 i = 0; i < l.paths; i++) {
        if (!is_target(&l.path[i], m->target)) continue;
        DISPLAYCONFIG_PATH_INFO path = l.path[i];
        DISPLAYCONFIG_MODE_INFO mode = {0};
        mode.infoType = DISPLAYCONFIG_MODE_INFO_TYPE_SOURCE;
        mode.adapterId = path.sourceInfo.adapterId;
        mode.id = path.sourceInfo.id;
        mode.sourceMode.width = m->width;
        mode.sourceMode.height = m->height;
        mode.sourceMode.pixelFormat = DISPLAYCONFIG_PIXELFORMAT_32BPP;
        path.sourceInfo.modeInfoIdx = 0;
        want_refresh(&path.targetInfo, m);
        if (SetDisplayConfig(1, &path, 1, &mode, SDC_APPLY | SDC_USE_SUPPLIED_DISPLAY_CONFIG | flags) ||
            !isolated(m)) return false;
        if (percent) set_scale(&path.sourceInfo, percent);
        return true;
    }
    return false;
}

static bool isolate(const Monitor *m, unsigned percent) {
    ULONGLONG start = GetTickCount64();
    while (percent && !lead(m, percent) && GetTickCount64() - start < 6000) Sleep(5);
    for (; GetTickCount64() - start < 6000; Sleep(20))
        if (use_only(m, percent, SDC_ALLOW_CHANGES)) return true;
    return false;
}

// Another viewer takes over. The driver offers a display only the size it was added with and a few
// common ones, and adding another display would turn the real monitors on for a moment. So use the
// viewer's size if the display has it, and otherwise keep the current one.
static void adapt_display(Monitor *m, unsigned width, unsigned height, unsigned refresh, unsigned percent) {
    Monitor next = *m;
    next.width = width;
    next.height = height;
    next.refresh = refresh;
    if (use_only(&next, percent, 0)) *m = next;
    else use_only(m, percent, SDC_ALLOW_CHANGES);
}

// The guardian holds its own copy of the desktop and restores it if the helper dies. The helper
// sends it the display's ID before adding it, then repeats it to learn if the guardian dies.
// The driver cannot be relied on to remove a display: other programs using it keep all of them alive.
static bool tell_guardian(HANDLE guardian, const uint8_t id[16]) {
    DWORD sent;
    return WriteFile(guardian, id, 16, &sent, NULL) && sent == 16;
}

// Starts this program with only the given handles and stdout. The app sees stdout close once both the
// helper and its guardian have ended, which is when the desktop is fully restored.
static bool start_self(const WCHAR *mode, const HANDLE given[2]) {
    HANDLE handles[3] = { given[0], given[1], GetStdHandle(STD_OUTPUT_HANDLE) };
    WCHAR exe[MAX_PATH], line[MAX_PATH + 64];
    DWORD length = GetModuleFileNameW(NULL, exe, MAX_PATH);
    STARTUPINFOEXW info = { .StartupInfo = { .cb = sizeof info, .dwFlags = STARTF_USESTDHANDLES, .hStdOutput = handles[2] } };
    PROCESS_INFORMATION process;
    SIZE_T size = 0;
    InitializeProcThreadAttributeList(NULL, 1, 0, &size);
    info.lpAttributeList = calloc(1, size);
    if (!length || length == MAX_PATH || !info.lpAttributeList) return false;
    swprintf(line, MAX_PATH + 64, L"\"%ls\" %ls %llu %llu", exe, mode,
        (unsigned long long)(uintptr_t)handles[0], (unsigned long long)(uintptr_t)handles[1]);
    bool ok = InitializeProcThreadAttributeList(info.lpAttributeList, 1, 0, &size) &&
        SetHandleInformation(handles[2], HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT) &&
        UpdateProcThreadAttribute(info.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
            handles, sizeof handles, NULL, NULL) &&
        CreateProcessW(exe, line, NULL, NULL, TRUE, CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT,
            NULL, NULL, &info.StartupInfo, &process);
    free(info.lpAttributeList);
    if (ok) {
        CloseHandle(process.hThread);
        CloseHandle(process.hProcess);
    }
    return ok;
}

static HANDLE start_guardian(void) {
    SECURITY_ATTRIBUTES inherit = { sizeof inherit, NULL, TRUE };
    HANDLE handles[2] = {0}, guardian = NULL;
    handles[1] = CreateEventW(&inherit, TRUE, FALSE, NULL);
    bool ok = handles[1] && CreatePipe(&handles[0], &guardian, &inherit, 0) &&
        SetHandleInformation(guardian, HANDLE_FLAG_INHERIT, 0) && start_self(L"guard", handles) &&
        WaitForSingleObject(handles[1], 5000) == WAIT_OBJECT_0;
    if (handles[0]) CloseHandle(handles[0]);
    if (handles[1]) CloseHandle(handles[1]);
    if (ok) return guardian;
    if (guardian) CloseHandle(guardian);
    return NULL;
}

static int guard(bool detached, char **argv, Monitor *m) {
    HANDLE handles[2];
    for (unsigned i = 0; i < 2; i++) handles[i] = (HANDLE)(uintptr_t)strtoull(argv[i], NULL, 10);
    // A second start leaves the guardian without a living parent, so ending the app's process
    // tree does not end it too.
    if (!detached) return start_self(L"guard-detached", handles) ? 0 : 3;
    static Desktop before;
    static const uint8_t finished[16];
    uint8_t id[16];
    DWORD count;
    if (!save_desktop(&before) || !SetEvent(handles[1])) return 3;
    while (ReadFile(handles[0], id, sizeof id, &count, NULL) && count == sizeof id) {
        if (!memcmp(id, finished, sizeof id)) return 0;
        memcpy(m->guid, id, sizeof id);
        m->attached = true;
    }
    restore_layout(&before.layout);
    remove_monitor(m);
    return restore_desktop(&before, 1000) ? 0 : 1;
}
