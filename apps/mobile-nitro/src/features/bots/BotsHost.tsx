import { useAtomValue } from "@effect/atom-react";
import { NavigationContainer, type ParamListBase, StackActions } from "nitro-ui-navigation";
import { type ComponentRef, useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import {
  createSheetStackNavigator,
  PresentedGroup,
} from "../../navigation/createSheetStackNavigator.tsx";
import { type BotsRoute, botsLayerAtom, closeBots, setBotsPush } from "./botsLayer.ts";
import { botScreens } from "./sharedScreens.tsx";

const Stack = createSheetStackNavigator<ParamListBase>();

/** apps/mobile's Bots screens in a stack of their own, over the whole app. */
export function BotsHost() {
  const route = useAtomValue(botsLayerAtom);
  return route === null ? null : <BotsLayer route={route} />;
}

function attachStack(ref: ComponentRef<typeof NavigationContainer> | null) {
  if (ref === null) return;
  setBotsPush(({ name, params }) => ref.dispatch(StackActions.push(name, params)));
  return () => setBotsPush(null);
}

function BotsLayer(props: { readonly route: BotsRoute }) {
  const { name, params } = props.route;
  const m = useMessages();
  const screens = botScreens(m);
  const [initialState] = useState(() => ({
    routes: [params === undefined ? { name } : { name, params }],
  }));
  const root = screens.find((screen) => screen.name === name);
  return (
    <PresentedGroup
      presentation={root?.options.presentation === "overlay" ? "overlay" : "fullScreenModal"}
      detents={[]}
      onDismiss={closeBots}
    >
      <NavigationContainer ref={attachStack} initialState={initialState}>
        <Stack.Navigator>
          {screens.map((screen) => (
            <Stack.Screen
              key={screen.name}
              name={screen.name}
              component={screen.component}
              options={screen.options}
            />
          ))}
        </Stack.Navigator>
      </NavigationContainer>
    </PresentedGroup>
  );
}
