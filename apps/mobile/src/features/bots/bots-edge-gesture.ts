// Leave the rest of the screen available for row swipes and interior gestures.
export const BOTS_SCREEN_EDGE_WIDTH = 44;

export function isBotsEdgeRoot(routeName: string) {
  return routeName === "Home";
}

export function shouldOpenBots(
  routeName: string,
  translationX: number,
  translationY: number,
  velocityX = 0,
) {
  return isBotsEdgeRoot(routeName) && isCommittedRightSwipe(translationX, translationY, velocityX);
}

export function isCommittedRightSwipe(
  translationX: number,
  translationY: number,
  velocityX: number,
) {
  "worklet";
  return (
    translationX > Math.abs(translationY) * 1.25 &&
    (translationX >= 64 || (translationX >= 28 && velocityX >= 650))
  );
}
