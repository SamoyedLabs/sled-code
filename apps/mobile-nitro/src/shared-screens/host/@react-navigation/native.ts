import {
  type ParamListBase,
  type StackNavigationProp,
  useNavigation as useNativeNavigation,
} from "nitro-ui-navigation";

import { closeBots } from "../../../features/bots/botsLayer.ts";
import { openExternalRoute } from "../../../features/bots/externalRoutes.ts";

export { StackActions, useRoute } from "nitro-ui-navigation";
export type { ParamListBase };
export { useIsFocused } from "../../../lib/screenState.ts";

export const CommonActions = {
  navigate: (name: string, params?: object) => ({ type: "NAVIGATE", payload: { name, params } }),
};

export interface StaticScreenProps<Params> {
  readonly route: { readonly params: Params };
}

type Navigation = StackNavigationProp<ParamListBase>;
type Action = {
  readonly type: string;
  readonly payload?: { readonly name?: string; readonly params?: object };
};

const adapted = new WeakMap<object, Navigation>();

function holds(navigation: Navigation, name: string): boolean {
  for (let each: Navigation | undefined = navigation; each; each = each.getParent()) {
    if (each.getState().routeNames.includes(name)) return true;
  }
  return false;
}

/**
 * apps/mobile keeps every screen in one stack. Here a route outside this screen's stack opens where
 * this app has it, and going back from the first screen of the Bots layer closes the layer.
 */
function adapt(navigation: Navigation): Navigation {
  let result = adapted.get(navigation);
  if (result === undefined) {
    const navigate = (name: string, params?: object) => {
      if (holds(navigation, name)) navigation.navigate(name, params);
      else openExternalRoute(name, params);
    };
    const dispatch = (action: Action) => {
      const name = action.payload?.name;
      if (name === undefined || holds(navigation, name)) navigation.dispatch(action);
      else openExternalRoute(name, action.payload?.params);
    };
    const goBack = () => {
      if (navigation.canGoBack()) navigation.goBack();
      else closeBots();
    };
    result = Object.assign(Object.create(navigation), { navigate, dispatch, goBack }) as Navigation;
    adapted.set(navigation, result);
  }
  return result;
}

export function useNavigation(): Navigation {
  return adapt(useNativeNavigation<Navigation>());
}
