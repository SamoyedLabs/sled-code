import {
  BOTS_SCREEN_EDGE_WIDTH,
  isCommittedRightSwipe,
} from "mobile:features/bots/bots-edge-gesture";
import { GestureRecognizerState, PanGestureRecognizer } from "nitro-ui-renderer";
import { useEffect, useMemo } from "react";

import { viewTools } from "../../shared-screens/host/tools.ts";
import { openBots } from "./botsLayer.ts";

/** Recognizers for the Home view: a swipe right from the screen's left edge opens the bot roster. */
export function useBotsEdgeSwipe(enabled: boolean): PanGestureRecognizer[] {
  const pan = useMemo(() => {
    const recognizer = new PanGestureRecognizer();
    recognizer.maximumNumberOfTouches = 1;
    recognizer.gestureRecognizerShouldBegin = (_, view) => {
      const { x, y } = recognizer.translation(view);
      const start = view.getFrameInWindow().x + viewTools().gestureLocation(recognizer, view).x - x;
      return start <= BOTS_SCREEN_EDGE_WIDTH && x > Math.abs(y);
    };
    recognizer.onPan = (_, view) => {
      if (recognizer.state !== GestureRecognizerState.Ended) return;
      const { x, y } = recognizer.translation(view);
      const openingVelocity = recognizer.velocity(view).x;
      if (isCommittedRightSwipe(x, y, openingVelocity)) {
        openBots({ name: "Bots", params: { openRoster: true, openingVelocity } });
      }
    };
    return recognizer;
  }, []);
  useEffect(() => () => pan.dispose(), [pan]);
  return useMemo(() => (enabled ? [pan] : []), [enabled, pan]);
}
