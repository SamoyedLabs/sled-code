#pragma once
#include <windows.h>
#include <stdio.h>
#include <string.h>
#include "text.h"

typedef struct {
    RECT bounds;
    bool keys[256], left, right, middle;
} Controls;

// USB keyboard page to set 1 scan codes. Bit 8 marks an E0 prefix.
static const WORD scan[256] = {
    [4] = 30,48,46,32,18,33,34,35,23,36,37,38,50,49,24,25,16,19,31,20,22,47,17,45,21,44,
    [30] = 2,3,4,5,6,7,8,9,10,11,28,1,14,15,57,12,13,26,27,43,
    [51] = 39,40,41,51,52,53,58,59,60,61,62,63,64,65,66,67,68,87,88,
    [50] = 43, [70] = 0x137, 70,
    [73] = 0x152,0x147,0x149,0x153,0x14f,0x151,0x14d,0x14b,0x150,0x148,
    [83] = 69,0x135,55,74,78,0x11c,79,80,81,75,76,77,71,72,73,82,83,
    [100] = 86, 0x15d,
    [224] = 29,42,56,0x15b,0x11d,54,0x138,0x15c
};

static bool key_event(Controls *c, unsigned usage, bool down) {
    if (usage >= 256 || !scan[usage] || (!down && !c->keys[usage])) return true;
    INPUT event = {0};
    event.type = INPUT_KEYBOARD;
    event.ki.wScan = scan[usage] & 255;
    event.ki.dwFlags = KEYEVENTF_SCANCODE | ((scan[usage] & 256) ? KEYEVENTF_EXTENDEDKEY : 0)
        | (down ? 0 : KEYEVENTF_KEYUP);
    if (!SendInput(1, &event, sizeof event)) return false;
    c->keys[usage] = down;
    return true;
}

static void release_all(Controls *c) {
    for (unsigned i = 0; i < 256; i++) if (c->keys[i]) key_event(c, i, false);
    if (c->left || c->right || c->middle) {
        mouse_event((c->left ? MOUSEEVENTF_LEFTUP : 0) | (c->right ? MOUSEEVENTF_RIGHTUP : 0) |
                    (c->middle ? MOUSEEVENTF_MIDDLEUP : 0), 0, 0, 0, 0);
        c->left = c->right = c->middle = false;
    }
}

static bool type_text(Controls *c, const char *hex) {
    uint16_t units[MAX_TEXT_UNITS];
    unsigned count = decode_text(hex, units);
    if (!count) return false;
    for (unsigned i = 0; i < 256; i++) if (c->keys[i] && !key_event(c, i, false)) return false;
    INPUT events[2 * MAX_TEXT_UNITS] = {0};
    for (unsigned i = 0; i < count; i++) {
        WORD unit = units[i];
        INPUT *down = &events[2*i], *up = down + 1;
        down->type = INPUT_KEYBOARD;
        down->ki.dwFlags = unit < 32 ? KEYEVENTF_SCANCODE : KEYEVENTF_UNICODE;
        down->ki.wScan = unit == 8 ? 14 : unit == 9 ? 15 : unit == 10 ? 28 : unit;
        *up = *down;
        up->ki.dwFlags |= KEYEVENTF_KEYUP;
    }
    return SendInput(2 * count, events, sizeof(INPUT)) == 2 * count;
}

static bool dispatch(Controls *c, const char *line) {
    if (!strcmp(line, "release")) { release_all(c); return true; }
    if (!strncmp(line, "text ", 5)) return type_text(c, line + 5);
    unsigned key, down;
    if (sscanf(line, "key %u %u", &key, &down) == 2) return key_event(c, key, down != 0);
    int x, y, dx, dy;
    char action[12];
    if (sscanf(line, "%11s %d %d %d %d", action, &x, &y, &dx, &dy) != 5 ||
        x < 0 || x > 65535 || y < 0 || y > 65535 || dx < -2400 || dx > 2400 ||
        dy < -2400 || dy > 2400) return false;
    RECT b = c->bounds;
    if (!SetCursorPos(b.left + MulDiv(b.right-b.left-1, x, 65535),
                      b.top + MulDiv(b.bottom-b.top-1, y, 65535))) return false;
    if (!strcmp(action, "leftDown")) { c->left = true; mouse_event(MOUSEEVENTF_LEFTDOWN,0,0,0,0); }
    if (!strcmp(action, "rightDown")) { c->right = true; mouse_event(MOUSEEVENTF_RIGHTDOWN,0,0,0,0); }
    if (!strcmp(action, "middleDown")) { c->middle = true; mouse_event(MOUSEEVENTF_MIDDLEDOWN,0,0,0,0); }
    if (!strcmp(action, "leftUp") && c->left) { c->left = false; mouse_event(MOUSEEVENTF_LEFTUP,0,0,0,0); }
    if (!strcmp(action, "rightUp") && c->right) { c->right = false; mouse_event(MOUSEEVENTF_RIGHTUP,0,0,0,0); }
    if (!strcmp(action, "middleUp") && c->middle) { c->middle = false; mouse_event(MOUSEEVENTF_MIDDLEUP,0,0,0,0); }
    if (dy) mouse_event(MOUSEEVENTF_WHEEL,0,0,(DWORD)dy,0);
    if (dx) mouse_event(MOUSEEVENTF_HWHEEL,0,0,(DWORD)-dx,0);
    return true;
}
