#pragma once
#include <stdint.h>

// Windows DisplayConfig DPI scale table (100%..500%); steps count from each display's recommended scale.
static const unsigned SCALE_STEPS[] = {
    100, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500
};
enum { SCALE_STEP_COUNT = (int)(sizeof SCALE_STEPS / sizeof *SCALE_STEPS) };

static unsigned scale_percent_for_step(int32_t min, int32_t step) {
    int32_t index = step - min;
    return index >= 0 && index < SCALE_STEP_COUNT ? SCALE_STEPS[index] : 0;
}

static int32_t scale_step_for_percent(int32_t min, int32_t max, unsigned percent) {
    int32_t index = 0;
    while (index + 1 < SCALE_STEP_COUNT && SCALE_STEPS[index + 1] <= percent) index++;
    int32_t step = min + index;
    if (step < min) step = min;
    if (step > max) step = max;
    return step;
}

static int32_t scale_bounce_step(int32_t min, int32_t current, int32_t max) {
    if (current > min) return current - 1;
    if (current < max) return current + 1;
    return current;
}

static unsigned scale_dpi(unsigned percent) {
    return percent ? (percent * 96u) / 100u : 0;
}
