import { isValidElement, type ReactElement, type ReactNode, useId } from "react";

import { SwipeActions, type SwipeActionSpec } from "../../../ui/SwipeActions.tsx";
import { useTheme } from "../../../ui/theme.ts";

interface RightAction {
  readonly onPress?: () => void;
  readonly accessibilityLabel?: string;
}

/** A row with one trailing action, which apps/mobile draws as a red button. */
export default function ReanimatedSwipeable(props: {
  readonly children: ReactNode;
  readonly enabled?: boolean;
  readonly overshootRight?: boolean;
  readonly renderRightActions: () => ReactElement<RightAction> | null;
}) {
  const theme = useTheme();
  const key = useId();
  const action = props.enabled === false ? null : props.renderRightActions();
  const label = isValidElement(action) ? action.props.accessibilityLabel : undefined;
  if (action === null || label === undefined) return <>{props.children}</>;
  const actions: SwipeActionSpec[] = [
    {
      id: "action",
      title: label,
      accessibilityLabel: label,
      systemImage: "minus.circle",
      tone: "danger",
      fullSwipe: "none",
    },
  ];
  return (
    <SwipeActions
      actions={actions}
      resetKey={key}
      background={theme.card}
      onAction={() => action.props.onPress?.()}
    >
      {props.children}
    </SwipeActions>
  );
}
