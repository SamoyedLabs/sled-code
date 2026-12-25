import { type ReactNode, useEffectEvent, useLayoutEffect } from "react";
import { View as NativeView } from "nitro-ui-renderer";

import {
  type Presentation,
  PresentedGroup,
} from "../../../navigation/createSheetStackNavigator.tsx";

export interface ModalProps {
  readonly children?: ReactNode;
  readonly visible?: boolean;
  readonly animationType?: "none" | "slide" | "fade";
  readonly presentationStyle?: "fullScreen" | "pageSheet" | "formSheet" | "overFullScreen";
  readonly transparent?: boolean;
  readonly statusBarTranslucent?: boolean;
  readonly onRequestClose?: () => void;
  readonly onDismiss?: () => void;
  readonly onShow?: () => void;
}

const PRESENTATIONS: Readonly<Record<string, Presentation>> = {
  pageSheet: "pageSheet",
  formSheet: "formSheet",
};

export function Modal(props: ModalProps) {
  return props.visible === false ? null : <PresentedModal {...props} />;
}

function PresentedModal(props: ModalProps) {
  const onShow = useEffectEvent(() => props.onShow?.());
  useLayoutEffect(() => onShow(), []);
  return (
    <PresentedGroup
      presentation={
        // A cover that must not animate goes over the whole app, sheets included.
        props.animationType === "none"
          ? "cover"
          : (PRESENTATIONS[props.presentationStyle ?? ""] ?? "fullScreenModal")
      }
      detents={[]}
      onDismiss={() => props.onRequestClose?.()}
    >
      <NativeView layout={{ flex: 1 }}>{props.children}</NativeView>
    </PresentedGroup>
  );
}
