import { describe, expect, it } from "vite-plus/test";
import { BOTS_SCREEN_EDGE_WIDTH, canStartBotsSwipe, shouldOpenBots } from "./bots-edge-gesture";

describe("Code to Bots edge navigation", () => {
  it("accepts natural diagonal edge swipes and short rightward flicks on Home", () => {
    expect(shouldOpenBots("Home", 220, 65)).toBe(true);
    expect(shouldOpenBots("Home", 180, -60)).toBe(true);
    expect(shouldOpenBots("Home", 92, 67)).toBe(true);
    expect(shouldOpenBots("Home", 38, 8, 800)).toBe(true);
    expect(shouldOpenBots("Home", 38, 8, 100)).toBe(false);
    expect(shouldOpenBots("Home", 10, 2, 1000)).toBe(false);
    expect(shouldOpenBots("Home", 45, 90, 800)).toBe(false);
  });
  it("starts from the edge or any blank area while leaving interior row swipes alone", () => {
    expect(canStartBotsSwipe(20, true)).toBe(true);
    expect(canStartBotsSwipe(200, false)).toBe(true);
    expect(canStartBotsSwipe(200, true)).toBe(false);
    expect(BOTS_SCREEN_EDGE_WIDTH).toBeLessThan(100);
  });
  it("commits rightward gestures on Home only and leaves threads and nested routes alone", () => {
    expect(shouldOpenBots("Home", 64, 0)).toBe(true);
    expect(shouldOpenBots("Home", -100, 0)).toBe(false);
    expect(shouldOpenBots("Home", 30, 0)).toBe(false);
    expect(shouldOpenBots("Home", 100, 150)).toBe(false);
    for (const route of [
      "Thread",
      "Bots",
      "Settings",
      "SettingsBotDetail",
      "NewTaskProject",
      "ThreadFiles",
    ]) {
      expect(shouldOpenBots(route, 100, 0)).toBe(false);
    }
  });
});
