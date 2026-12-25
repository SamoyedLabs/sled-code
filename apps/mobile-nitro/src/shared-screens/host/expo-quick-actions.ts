import {
  setBotShortcutItems,
  setBotShortcutListener,
} from "../../features/shortcuts/appShortcutsRuntime.ts";

export interface Action {
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string | null | undefined;
  readonly icon?: string | null;
  readonly params?: Readonly<Record<string, unknown>> | null;
}

const SYMBOLS: Readonly<Record<string, string>> = {
  message: "message",
  date: "calendar",
  search: "magnifyingglass",
  share: "square.and.arrow.up",
};

/** A cold start's action reaches the listener too, so there is no separate first one. */
export const initial: Action | undefined = undefined;

let published: ReadonlyArray<Action> = [];

// This app's quick actions carry only an href; an action without one travels by its id.
const hrefOf = (action: Action) =>
  typeof action.params?.href === "string" ? action.params.href : action.id;

export async function setItems(actions: ReadonlyArray<Action>): Promise<void> {
  published = actions;
  setBotShortcutItems(
    actions.map((action) => ({
      id: action.id,
      title: action.title,
      subtitle: action.subtitle ?? "",
      href: hrefOf(action),
      icon: SYMBOLS[action.icon ?? ""] ?? action.icon?.replace(/^symbol:/, "") ?? "",
    })),
  );
}

export function addListener(listener: (action: Action) => void): { readonly remove: () => void } {
  setBotShortcutListener((href) =>
    listener(
      published.find((action) => hrefOf(action) === href) ?? {
        id: href,
        title: "",
        params: { href },
      },
    ),
  );
  return { remove: () => setBotShortcutListener(null) };
}
