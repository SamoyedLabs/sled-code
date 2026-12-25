import { useIsFocused } from "@react-navigation/native";
import { createContext, use, useCallback, useRef, type ReactNode } from "react";
import { Platform, View } from "react-native";
import {
  GestureDetector,
  GestureStateManager,
  usePanGesture,
  type PanGesture,
} from "react-native-gesture-handler";
import { rootNavigationRef } from "../../lib/rootNavigation";
import {
  NativePrimaryColumnContext,
  NativeWorkspaceTabActivityContext,
} from "../../native/v5-workspace-context";
import { canStartBotsSwipe, isBotsEdgeRoot, shouldOpenBots } from "./bots-edge-gesture";

export const BotsEdgeGestureContext = createContext<PanGesture | undefined>(undefined);

const RowTouchContext = createContext<(() => void) | undefined>(undefined);

/** For the `onTouchStartCapture` of a row whose own swipes must win over opening Bots. */
export const useMarkBotsSwipeRowTouch = () => use(RowTouchContext);

export function BotsEdgeGesture({
  routeName,
  children,
}: {
  routeName: string;
  children: ReactNode;
}) {
  const focused = useIsFocused();
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const primaryColumn = use(NativePrimaryColumnContext);
  const startX = useRef(0);
  const startedOnRow = useRef(false);
  const resetRowTouch = useCallback(() => {
    startedOnRow.current = false;
  }, []);
  const markRowTouch = useCallback(() => {
    startedOnRow.current = true;
  }, []);
  const gesture = usePanGesture({
    enabled:
      Platform.OS === "ios" &&
      focused &&
      tabActive &&
      (primaryColumn?.presented ?? true) &&
      isBotsEdgeRoot(routeName),
    maxPointers: 1,
    activeOffsetX: 16,
    failOffsetX: -8,
    failOffsetY: [-20, 20],
    runOnJS: true,
    onTouchesDown: (event) => {
      startX.current = event.allTouches[0]?.absoluteX ?? 0;
    },
    // React's touch start can land after onTouchesDown, so the row check waits for a move.
    onTouchesMove: (event) => {
      if (!canStartBotsSwipe(startX.current, startedOnRow.current))
        GestureStateManager.fail(event.handlerTag);
    },
    onDeactivate: (event) => {
      if (
        !event.canceled &&
        canStartBotsSwipe(startX.current, startedOnRow.current) &&
        shouldOpenBots(routeName, event.translationX, event.translationY, event.velocityX) &&
        rootNavigationRef.isReady()
      ) {
        rootNavigationRef.navigate("Bots", {
          openRoster: true,
          openingVelocity: event.velocityX,
        });
      }
    },
  });
  if (Platform.OS !== "ios") return children;
  return (
    <BotsEdgeGestureContext value={gesture}>
      <RowTouchContext value={markRowTouch}>
        <GestureDetector gesture={gesture}>
          <View collapsable={false} style={{ flex: 1 }} onTouchStartCapture={resetRowTouch}>
            {children}
          </View>
        </GestureDetector>
      </RowTouchContext>
    </BotsEdgeGestureContext>
  );
}
