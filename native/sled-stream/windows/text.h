#pragma once
#include <stdbool.h>
#include <stdint.h>
#include <string.h>

enum { MAX_TEXT_UNITS = 16 };

static unsigned decode_text(const char *hex, uint16_t units[MAX_TEXT_UNITS]) {
    size_t length = strlen(hex);
    if (length % 4 || length > MAX_TEXT_UNITS * 4) return 0;
    bool pending = false;
    for (unsigned i = 0; i < length; i += 4) {
        unsigned unit = 0;
        for (unsigned j = 0; j < 4; j++) {
            char ch = hex[i + j];
            unit <<= 4;
            if (ch >= '0' && ch <= '9') unit |= ch - '0';
            else if (ch >= 'a' && ch <= 'f') unit |= ch - 'a' + 10;
            else return 0;
        }
        if ((unit < 32 && (unit < 8 || unit > 10)) || (unit >= 127 && unit < 160) ||
            pending != (unit >= 0xdc00 && unit <= 0xdfff)) return 0;
        pending = unit >= 0xd800 && unit <= 0xdbff;
        units[i / 4] = (uint16_t)unit;
    }
    return pending ? 0 : (unsigned)length / 4;
}
