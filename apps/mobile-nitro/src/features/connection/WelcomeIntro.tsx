import { useEffect, useRef, useState, type ReactNode } from "react";
import { Image, View, type ViewRef } from "nitro-ui-renderer";
import {
  contentOpacity,
  duration,
  heroMotion,
  maxLoadWait,
} from "@t3tools/client-runtime/welcome-motion";
import welcomeDark from "../../../../mobile/assets/welcome.jpg";
import welcomeLight from "../../../../mobile/assets/welcome-light.jpg";

type Scheme = "light" | "dark";
const sources = {
  dark: welcomeDark,
  light: welcomeLight,
} as const;

type DecodedImage = Awaited<ReturnType<typeof welcomeDark.loadImage>>;

export function WelcomeIntro({
  width,
  scheme,
  children,
}: {
  width: number;
  scheme: Scheme;
  children: ReactNode;
}) {
  const [image, setImage] = useState<DecodedImage | null>();
  const hero = useRef<ViewRef>(null);
  const content = useRef<ViewRef>(null);
  const start = useRef<number | undefined>(undefined);
  const height = (width * 380) / 640;

  useEffect(() => {
    let active = true;
    const timeout = setTimeout(() => finish(null), maxLoadWait);
    function finish(result: DecodedImage | null) {
      if (!active) return;
      active = false;
      clearTimeout(timeout);
      setImage(result);
    }
    void sources[scheme].loadImage().then(finish, () => finish(null));
    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [scheme]);

  useEffect(() => {
    if (!image || !width) return;
    let id = 0;
    function tick() {
      const now = performance.now();
      start.current ??= now;
      const elapsed = Math.min(now - start.current, duration);
      const frame = heroMotion(elapsed);
      if (hero.current) {
        hero.current.setTranslation(0, frame.translateY, 0);
        hero.current.setScale(frame.scale, frame.scale, 1);
        hero.current.opacity = frame.opacity;
      }
      if (content.current) content.current.opacity = contentOpacity(elapsed);
      if (elapsed < duration) id = requestAnimationFrame(tick);
    }
    // The full-screen sheet slides in over Chats before its artwork is visible.
    const entry = setTimeout(tick, start.current === undefined ? 320 : 0);
    return () => {
      clearTimeout(entry);
      cancelAnimationFrame(id);
    };
  }, [image, width]);

  return (
    <>
      <View layout={{ width, height, overflow: "hidden" }}>
        {image === null ? (
          <Image image={sources[scheme]} resizeMode="contain" layout={{ width, height }} />
        ) : image ? (
          <View ref={hero} style={{ opacity: 0 }} layout={{ width, height }}>
            <Image image={image} resizeMode="contain" layout={{ width, height }} />
          </View>
        ) : null}
      </View>
      <View
        ref={content}
        style={{ opacity: image === null ? 1 : 0 }}
        layout={{
          width: "100%",
          maxWidth: 432,
          marginTop: 16,
          alignItems: "center",
          paddingLeft: 24,
          paddingRight: 24,
        }}
      >
        {children}
      </View>
    </>
  );
}
