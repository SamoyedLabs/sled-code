import { useNavigation } from "nitro-ui-navigation";
import { useLayoutEffect } from "react";

import { type HeaderMenu, type MenuItem, NavigationBar } from "../../../ui/NavigationBar.tsx";

interface HeaderIcon {
  readonly type?: string;
  readonly name: string;
}

interface HeaderMenuEntry {
  readonly type: string;
  readonly label?: string;
  readonly icon?: HeaderIcon;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  readonly onPress?: () => void;
}

interface HeaderItem {
  readonly type: string;
  readonly label?: string;
  readonly accessibilityLabel?: string;
  readonly icon?: HeaderIcon;
  readonly onPress?: () => void;
  readonly menu?: { readonly title?: string; readonly items: ReadonlyArray<HeaderMenuEntry> };
}

export interface AppNativeStackNavigationOptions {
  readonly title?: string;
  readonly headerShown?: boolean;
  readonly unstable_headerRightItems?: () => ReadonlyArray<HeaderItem>;
}

const nameOf = (item: HeaderItem) => item.accessibilityLabel ?? item.label ?? "";

export function useScreenOptionsWriter() {
  const navigation = useNavigation();
  return (options: { readonly title?: string; readonly headerShown?: boolean }) =>
    navigation.setOptions(options);
}

export function NativeStackScreenOptions(props: {
  readonly options?: AppNativeStackNavigationOptions;
  readonly optionsVersion?: unknown;
}) {
  const navigation = useNavigation();
  const { title, headerShown, unstable_headerRightItems: rightItems } = props.options ?? {};
  // The native stack reads a screen's title from its navigation options.
  useLayoutEffect(() => {
    navigation.setOptions({
      ...(title === undefined ? {} : { title }),
      ...(headerShown === undefined ? {} : { headerShown }),
    });
  }, [navigation, title, headerShown]);
  // A presented group's bar already has the native close button.
  const items = (rightItems?.() ?? []).filter((item) => item.icon?.name !== "xmark");
  if (items.length === 0) return null;
  const buttons = items.filter((item) => item.menu === undefined);
  const menus = items.flatMap((item): HeaderMenu[] =>
    item.menu === undefined
      ? []
      : [
          {
            id: nameOf(item),
            title: nameOf(item),
            icon: item.icon?.name ?? "ellipsis",
            items: item.menu.items.map((entry, index): MenuItem => ({
              id: `${index}`,
              title: entry.label ?? "",
              icon: entry.icon?.name ?? "",
              destructive: entry.destructive === true,
              disabled: entry.disabled === true,
              onPress: () => entry.onPress?.(),
            })),
          },
        ],
  );
  return (
    <NavigationBar
      itemStyle="standard"
      actions={{
        items: buttons.map((item) => ({
          id: nameOf(item),
          title: nameOf(item),
          systemImage: item.icon?.name ?? "",
        })),
        onSelect: (id) => buttons.find((item) => nameOf(item) === id)?.onPress?.(),
      }}
      menus={menus}
    />
  );
}
