import { Image, type ImageRef } from "expo-image";
import { useEffect, useState, type ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import {
  contentOpacity,
  duration,
  heroMotion,
  maxLoadWait,
} from "@t3tools/client-runtime/welcome-motion";

import { useLaunchSplashHidden } from "../../lib/launch-splash";
import { useControlTheme } from "./useControlTheme";

type Scheme = "light" | "dark";

const sources = {
  dark: require("../../../assets/welcome.jpg"),
  light: require("../../../assets/welcome-light.jpg"),
} satisfies Record<Scheme, number>;

const decoded: Partial<Record<Scheme, ImageRef>> = {};

/**
 * Decodes the welcome artwork before Welcome opens over the launch splash so it paints on the
 * first frame without a blank flash.
 */
export async function preloadWelcomeArt(scheme: Scheme) {
  if (decoded[scheme]) return;
  decoded[scheme] = await Image.loadAsync(sources[scheme]);
}

const AnimatedImage = Animated.createAnimatedComponent(Image);

export function WelcomeIntro({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const availableHeight = window.height - insets.top - insets.bottom;
  const width = Math.max(
    0,
    Math.min(window.width, 600, (Math.max(140, availableHeight - 322) * 640) / 380),
  );
  const reduced = useReducedMotion();
  const clock = useSharedValue(reduced ? duration : 0);
  const { colorScheme } = useControlTheme();
  const [ready, setReady] = useState(() => decoded[colorScheme] !== undefined);
  const splashHidden = useLaunchSplashHidden();

  const heroStyle = useAnimatedStyle(() => {
    const frame = heroMotion(clock.get());
    return {
      opacity: frame.opacity,
      transform: [{ translateY: frame.translateY }, { scale: frame.scale }],
    };
  });
  const contentStyle = useAnimatedStyle(() => ({ opacity: contentOpacity(clock.get()) }));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Start the one-shot entrance once artwork is decoded and the launch splash clears; fallback timer keeps missing art from holding sign-in.
  useEffect(() => {
    if (!ready) {
      const timeout = setTimeout(() => setReady(true), maxLoadWait);
      return () => clearTimeout(timeout);
    }
    if (splashHidden && !reduced) {
      clock.set(withTiming(duration, { duration, easing: Easing.linear }));
    }
  }, [clock, ready, reduced, splashHidden]);

  const height = (width * 380) / 640;

  return (
    <>
      <View pointerEvents="none" style={{ width, height, overflow: "hidden" }}>
        <AnimatedImage
          accessible={false}
          source={decoded[colorScheme] ?? sources[colorScheme]}
          contentFit="contain"
          transition={null}
          onLoadEnd={() => setReady(true)}
          style={[{ width, height }, heroStyle]}
        />
      </View>
      <Animated.View className="mt-4 w-full max-w-[432px] items-center px-6" style={contentStyle}>
        {children}
      </Animated.View>
    </>
  );
}
