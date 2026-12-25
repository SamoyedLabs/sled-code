import { SliderView } from "app-sledkit";
import { type SharedViewProps, registerView, viewPropsSetters } from "nitro-ui-renderer";
import { useCallback, useLayoutEffect, useRef } from "react";

import { selectionAsync } from "../../../host/expo-haptics.ts";
import { View } from "../../../host/react-native/View.tsx";
import { Text } from "../../../host/react-native/Text.tsx";
import { useTheme } from "../../../../ui/theme.ts";
import { type AppSymbolName, SymbolView } from "./AppSymbol.tsx";

interface NativeSliderProps extends SharedViewProps {
  readonly minimum: number;
  readonly maximum: number;
  readonly step: number;
  readonly value: number;
  readonly enabled: boolean;
  readonly tintColor: string;
  readonly accessibilityTitle: string;
  readonly accessibilityValueText: string;
}

declare module "nitro-ui-renderer" {
  interface ViewDefinitionMap {
    SledSliderView: { view: SliderView; props: NativeSliderProps };
  }
}

const NativeSlider = registerView("SledSliderView", () => new SliderView(), {
  ...viewPropsSetters,
  minimum: (view, value) => {
    view.minimum = value;
  },
  maximum: (view, value) => {
    view.maximum = value;
  },
  step: (view, value) => {
    view.step = value;
  },
  value: (view, value) => {
    view.value = value;
  },
  enabled: (view, value) => {
    view.enabled = value;
  },
  tintColor: (view, value) => {
    view.tintColor = value;
  },
  accessibilityTitle: (view, value) => {
    view.accessibilityTitle = value;
  },
  accessibilityValueText: (view, value) => {
    view.accessibilityValueText = value;
  },
});

export interface SliderRowProps {
  readonly disabled?: boolean;
  readonly icon: AppSymbolName;
  readonly minimumIcon?: AppSymbolName;
  readonly maximumIcon?: AppSymbolName;
  readonly label: string;
  readonly valueLabel: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly value: number;
  readonly onChange: (value: number) => void;
}

export function SliderRow(props: SliderRowProps) {
  const theme = useTheme();
  const onChange = useRef(props.onChange);
  useLayoutEffect(() => {
    onChange.current = props.onChange;
  });
  const bind = useCallback((view: SliderView | null) => {
    if (view === null) return;
    view.setOnCommit((value) => {
      void selectionAsync();
      onChange.current(value);
    });
    return () => view.setOnCommit(undefined);
  }, []);
  return (
    <View className={props.disabled ? "gap-1 p-4 opacity-[0.45]" : "gap-1 p-4"}>
      <View className="flex-row items-center gap-4">
        <SymbolView name={props.icon} size={22} tintColorClassName="accent-icon" />
        <Text className="flex-1 text-lg text-foreground">{props.label}</Text>
        <Text className="text-base font-t3-medium text-foreground-muted">{props.valueLabel}</Text>
      </View>
      <View className="flex-row items-center gap-3">
        {props.minimumIcon ? (
          <SymbolView name={props.minimumIcon} size={15} tintColorClassName="accent-icon-muted" />
        ) : null}
        <NativeSlider
          layout={{ flex: 1, height: 44 }}
          minimum={props.min}
          maximum={props.max}
          step={props.step}
          value={props.value}
          enabled={props.disabled !== true}
          tintColor={theme.primary}
          accessibilityTitle={props.label}
          accessibilityValueText={props.valueLabel}
          ref={bind}
        />
        {props.maximumIcon ? (
          <SymbolView name={props.maximumIcon} size={22} tintColorClassName="accent-icon-muted" />
        ) : null}
      </View>
    </View>
  );
}
