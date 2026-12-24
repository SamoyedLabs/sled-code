export const BOTS_SCREEN_EDGE_WIDTH = 44;

/** Rows keep their own swipes, so away from the screen edge only blank space opens Bots. */
export function canStartBotsSwipe(startX: number, startedOnRow: boolean) {
  return startX <= BOTS_SCREEN_EDGE_WIDTH || !startedOnRow;
}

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
