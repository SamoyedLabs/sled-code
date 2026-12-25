import { ScreenScrollViewSurface } from "mobile:components/ui/ScreenScrollView";
import { useNavigation } from "nitro-ui-navigation";
import { type ReactNode, useLayoutEffect } from "react";

import { type MenuItem, NavigationBar } from "../../../../../ui/NavigationBar.tsx";
import { View } from "../../../../host/react-native/View.tsx";

type SymbolName = string | { readonly ios: string };

type AppBarMenuItem = {
  readonly id: string;
  readonly title?: string;
  readonly icon?: string;
  readonly subtitle?: string;
  readonly disabled?: boolean;
  readonly selected?: boolean;
  readonly destructive?: boolean;
  readonly onPress?: () => void;
  readonly items?: ReadonlyArray<AppBarMenuItem>;
};

interface AppBarAction {
  readonly accessibilityLabel: string;
  readonly icon: SymbolName;
  readonly onPress: () => void;
  readonly disabled?: boolean;
}

export interface SettingsScreenProps {
  readonly title: string;
  readonly children: ReactNode;
  readonly actions?: ReadonlyArray<AppBarAction>;
  readonly menus?: ReadonlyArray<{
    readonly title: string;
    readonly icon: SymbolName;
    readonly items: ReadonlyArray<AppBarMenuItem>;
  }>;
  readonly search?: { readonly placeholder: string; readonly onChangeText: (text: string) => void };
}

const symbol = (icon: SymbolName) => (typeof icon === "string" ? icon : icon.ios);

/** The native bar's menus are one level deep, so a submenu's rows join its parent. */
const flatItems = (items: ReadonlyArray<AppBarMenuItem>): MenuItem[] =>
  items.flatMap((item): MenuItem[] =>
    item.items
      ? flatItems(item.items)
      : [
          {
            id: item.id,
            title: item.title ?? "",
            icon: item.icon ?? "",
            ...(item.subtitle === undefined ? {} : { subtitle: item.subtitle }),
            destructive: item.destructive === true,
            disabled: item.disabled === true,
            selected: item.selected === true,
            onPress: () => item.onPress?.(),
          },
        ],
  );

export function SettingsScreen(props: SettingsScreenProps) {
  const navigation = useNavigation();
  const { title, search } = props;
  const actions = props.actions?.filter((action) => action.disabled !== true) ?? [];
  // The native stack reads a screen's title from its navigation options.
  useLayoutEffect(() => navigation.setOptions({ title, headerShown: true }), [navigation, title]);
  return (
    <View className="flex-1 bg-sheet-solid">
      <NavigationBar
        itemStyle="standard"
        {...(search
          ? { search: { placeholder: search.placeholder, onChange: search.onChangeText } }
          : {})}
        actions={{
          items: actions.map((action) => ({
            id: action.accessibilityLabel,
            title: action.accessibilityLabel,
            systemImage: symbol(action.icon),
          })),
          onSelect: (id) => actions.find((action) => action.accessibilityLabel === id)?.onPress(),
        }}
        menus={(props.menus ?? []).map((menu) => ({
          id: menu.title,
          title: menu.title,
          icon: symbol(menu.icon),
          items: flatItems(menu.items),
        }))}
      />
      <ScreenScrollViewSurface value="bg-sheet-solid">{props.children}</ScreenScrollViewSurface>
    </View>
  );
}
