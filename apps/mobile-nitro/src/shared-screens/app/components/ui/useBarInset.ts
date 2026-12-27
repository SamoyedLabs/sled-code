import { useSafeAreaInsets } from "../../../host/react-native-safe-area-context.tsx";

/** How far the navigation bar covers the screen: UIKit counts its bar into the safe area. */
export const useBarOverlap = (): number => useSafeAreaInsets().top;
