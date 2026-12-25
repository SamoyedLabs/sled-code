import { useId, type ReactNode } from "react";
import { StackScreen, useNavigation } from "nitro-ui-navigation";

import { GroupStack, PresentedGroup } from "../../../../navigation/createSheetStackNavigator.tsx";
import { View } from "../../../host/react-native/View.tsx";

export interface SheetProps {
  readonly title: string;
  readonly children: ReactNode;
  readonly onClose: () => void;
  readonly dismissDisabled?: boolean;
  readonly tall?: boolean;
}

const TALL = [0.9];
const HALF = [0.5, 0.9];

/** A sheet of its own over the screen, with a native bar whose close button `PresentedGroup` adds. */
export function Sheet(props: SheetProps) {
  const navigation = useNavigation();
  const id = useId();
  return (
    <PresentedGroup
      presentation="formSheet"
      detents={props.tall ? TALL : HALF}
      dismissDisabled={props.dismissDisabled === true}
      onDismiss={props.onClose}
    >
      <GroupStack navigation={navigation} stateKey={id}>
        <StackScreen
          title={props.title}
          headerShown
          headerTintColor={undefined}
          presentation="card"
          onAndroidBackPress={undefined}
          sharedElementId={undefined}
          sheetAllowedDetents={undefined}
          sheetInitialDetentIndex={undefined}
          sheetGrabberVisible={undefined}
          sheetCornerRadius={undefined}
          tabBarImage={undefined}
          tabBarSFSymbol={undefined}
          tabBarBadge={undefined}
        >
          <View className="flex-1 bg-sheet-solid">{props.children}</View>
        </StackScreen>
      </GroupStack>
    </PresentedGroup>
  );
}
