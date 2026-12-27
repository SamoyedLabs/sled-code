/** Nitro UI's JavaScript is the UI thread, so a worklet calls back directly. */
export function scheduleOnRN<Args extends readonly unknown[]>(
  run: (...args: Args) => void,
  ...args: Args
): void {
  run(...args);
}
