#include "monitor.h"
#include "scale.h"
#include "text.h"
#include <assert.h>

typedef struct {
    uint8_t minor;
    unsigned failure;
    unsigned removals;
    MonitorRequest added;
} FakeDriver;

static bool ioctl_stub(void *driver, unsigned op, const void *in, unsigned size,
                       void *out, unsigned capacity) {
    FakeDriver *fake = driver;
    if (op == fake->failure) return false;
    switch (op) {
    case SLED_VERSION:
        assert(capacity == 4);
        ((uint8_t *)out)[1] = fake->minor;
        break;
    case SLED_WATCHDOG:
        assert(capacity == 8);
        ((uint32_t *)out)[0] = 6;
        break;
    case SLED_ADD:
        assert(size == sizeof(MonitorRequest) && capacity == sizeof(MonitorTarget));
        memcpy(&fake->added, in, size);
        *(MonitorTarget *)out = (MonitorTarget){ 18, 3, 7 };
        break;
    case SLED_PING: break;
    case SLED_REMOVE:
        assert(size == 16 && !memcmp(fake->added.guid, in, size));
        fake->removals++;
        break;
    default: assert(false);
    }
    return true;
}

int main(void) {
    uint16_t text[MAX_TEXT_UNITS];
    assert(decode_text("00e94e2dd83dde00000a00090008", text) == 7);
    assert(text[0] == 0xe9 && text[1] == 0x4e2d && text[2] == 0xd83d && text[3] == 0xde00);
    assert(text[4] == 10 && text[5] == 9 && text[6] == 8);
    assert(!decode_text("dc00", text) && !decode_text("d800", text));
    assert(!decode_text("d8000041", text) && !decode_text("001b", text));
    assert(!decode_text("00af0", text) && !decode_text("000z", text));
    assert(!decode_text("00610061006100610061006100610061006100610061006100610061006100610061", text));
    FakeDriver fake = { .minor = 1 };
    Monitor m = { .driver = &fake, .call = ioctl_stub };
    MonitorRequest r = { 2732, 2048, 120000, {1, 2, 3}, "Sled", "test" };
    assert(!add_monitor(&m, &r));
    fake.minor = 2;
    fake.failure = SLED_ADD;
    assert(!add_monitor(&m, &r));
    assert(remove_monitor(&m) && !fake.removals);
    fake.failure = 0;
    r.refresh = 120;
    assert(!add_monitor(&m, &r));
    r.refresh = 120000;
    assert(add_monitor(&m, &r) && !add_monitor(&m, &r));
    assert(m.target.target == 7 && m.heartbeat_ms == 2000 && ping_monitor(&m));
    assert(!memcmp(&fake.added, &r, sizeof r));
    fake.failure = SLED_PING;
    assert(!ping_monitor(&m));
    fake.failure = SLED_REMOVE;
    assert(!remove_monitor(&m) && m.attached);
    fake.failure = 0;
    assert(remove_monitor(&m) && remove_monitor(&m) && fake.removals == 1);
    assert(scale_percent_for_step(0, 0) == 100 && scale_percent_for_step(0, 1) == 125);
    assert(scale_percent_for_step(-2, 0) == 150 && scale_percent_for_step(-2, 2) == 200);
    assert(scale_percent_for_step(0, -1) == 0 && scale_percent_for_step(0, SCALE_STEP_COUNT) == 0);
    assert(scale_step_for_percent(0, 5, 125) == 1 && scale_step_for_percent(-2, 4, 200) == 2);
    assert(scale_step_for_percent(-2, 4, 196) == 1 && scale_step_for_percent(0, 3, 500) == 3);
    assert(scale_bounce_step(0, 1, 5) == 0 && scale_bounce_step(0, 0, 5) == 1);
    assert(scale_bounce_step(0, 0, 0) == 0);
    assert(scale_dpi(100) == 96 && scale_dpi(125) == 120 && scale_dpi(175) == 168 && scale_dpi(200) == 192);
    assert(scale_dpi(0) == 0);
}
