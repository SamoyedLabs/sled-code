export const duration = 820;
// Missing artwork must never keep sign-in hidden.
export const maxLoadWait = 1000;

function step(ms: number, begin: number, length: number) {
  "worklet";
  return Math.max(0, Math.min(1, (ms - begin) / length));
}

function smooth(t: number) {
  "worklet";
  return t * t * (3 - 2 * t);
}

function easeOutCubic(t: number) {
  "worklet";
  return 1 - (1 - t) ** 3;
}

export function heroMotion(ms: number) {
  "worklet";
  const t = easeOutCubic(step(ms, 0, 680));
  return {
    opacity: smooth(step(ms, 0, 440)),
    translateY: 16 * (1 - t),
    scale: 0.96 + 0.04 * t,
  };
}

export function contentOpacity(ms: number) {
  "worklet";
  return smooth(step(ms, 220, 460));
}
