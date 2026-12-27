import { isValidElement, type ReactNode } from "react";

import { ContextMenu, type MenuEntry } from "../../../../ui/ContextMenu.tsx";
import { type MenuItem, MenuOverlay } from "../../../../ui/MenuButton.tsx";
import { useFlatStyle, View } from "../../../host/react-native/View.tsx";
import { hostStyle, type StyleInput } from "../../../host/style.ts";

export interface MenuAction {
  readonly id?: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly image?: string;
  readonly state?: "on" | "off" | "mixed";
  readonly attributes?: { readonly destructive?: boolean; readonly disabled?: boolean };
  readonly displayInline?: boolean;
  readonly subactions?: ReadonlyArray<MenuAction>;
}

export interface MenuProps {
  readonly title?: string;
  readonly actions: ReadonlyArray<MenuAction>;
  readonly onPressAction?: (event: { readonly nativeEvent: { readonly event: string } }) => void;
  readonly shouldOpenOnLongPress?: boolean;
  readonly children: ReactNode;
  readonly style?: StyleInput;
  readonly className?: string;
  readonly accessible?: boolean;
  readonly accessibilityLabel?: string;
  readonly accessibilityRole?: string;
}

const idOf = (action: MenuAction) => action.id ?? action.title;

function menuEntry(action: MenuAction): MenuEntry {
  return {
    id: idOf(action),
    title: action.title,
    on: action.state === "on",
    destructive: action.attributes?.destructive === true,
    disabled: action.attributes?.disabled === true,
    ...(action.subtitle === undefined ? {} : { subtitle: action.subtitle }),
    ...(action.image === undefined ? {} : { systemImage: action.image }),
    ...(action.subactions === undefined ? {} : { children: action.subactions.map(menuEntry) }),
  };
}

/** A tapped menu has titled sections instead of submenus. */
function menuItems(actions: ReadonlyArray<MenuAction>, group = ""): MenuItem[] {
  return actions.flatMap((action): MenuItem[] =>
    action.subactions
      ? menuItems(action.subactions, action.title || idOf(action))
      : [
          {
            id: idOf(action),
            title: action.title,
            group,
            on: action.state === "on",
            destructive: action.attributes?.destructive === true,
            disabled: action.attributes?.disabled === true,
            ...(action.subtitle === undefined ? {} : { subtitle: action.subtitle }),
            ...(action.image === undefined ? {} : { systemImage: action.image }),
          },
        ],
  );
}

function childLabel(children: ReactNode): string | undefined {
  if (!isValidElement<{ readonly accessibilityLabel?: unknown }>(children)) return undefined;
  const label = children.props.accessibilityLabel;
  return typeof label === "string" ? label : undefined;
}

export function Menu(props: MenuProps) {
  const flat = useFlatStyle(props.className, props.style);
  const onSelect = (event: string) => props.onPressAction?.({ nativeEvent: { event } });
  if (props.shouldOpenOnLongPress) {
    return (
      <ContextMenu
        items={props.actions.map(menuEntry)}
        onSelect={onSelect}
        layout={hostStyle(flat).layout}
        {...(props.title === undefined ? {} : { title: props.title })}
      >
        {props.children}
      </ContextMenu>
    );
  }
  return (
    <View style={flat}>
      {props.children}
      <MenuOverlay
        items={menuItems(props.actions)}
        onSelect={onSelect}
        accessibilityTitle={
          props.accessibilityLabel ?? childLabel(props.children) ?? props.title ?? ""
        }
      />
    </View>
  );
}
