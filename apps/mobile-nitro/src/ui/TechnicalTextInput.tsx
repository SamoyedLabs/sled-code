import { type ComponentProps, useCallback, useLayoutEffect, useRef } from "react";
import { TextInput } from "nitro-ui-renderer";
import type { TextInput as TextInputRef } from "nitro-ui-renderer/hybrids";

import { iosViewTools } from "./accessibility.ts";

/**
 * A field for text the keyboard must not rewrite: addresses, paths, branch names, commands. iOS
 * would capitalize and autocorrect it, and turn its quotes and dashes into typographic ones.
 */
export function TechnicalTextInput(
  props: ComponentProps<typeof TextInput> & {
    readonly keyboard?: "default" | "url" | "number";
    /** For a field on a surface that does not follow the app's light or dark mode. */
    readonly scheme?: "light" | "dark";
  },
) {
  const { keyboard = "default", scheme = "", ref, ...input } = props;
  const native = useRef<TextInputRef | null>(null);
  const attach = useCallback(
    (view: TextInputRef | null) => {
      native.current = view;
      if (typeof ref === "function") return ref(view);
      if (ref) ref.current = view;
    },
    [ref],
  );
  useLayoutEffect(() => {
    if (native.current !== null) {
      iosViewTools()?.setTextInputTraits(native.current, { prose: false, keyboard, scheme });
    }
  }, [keyboard, scheme]);
  return <TextInput {...input} ref={attach} />;
}
