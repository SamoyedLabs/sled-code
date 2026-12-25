import { FormTextView } from "app-sledkit";
import { type Ref, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { registerView, type SharedViewProps, viewPropsSetters } from "nitro-ui-renderer";

import { MONO_FONT_ASSETS } from "../../../ui/fonts.ts";
import { useStyleEnvironment } from "../environment.ts";
import { classColor, hostStyle, hostTextStyle, solidStyle, type StyleInput } from "../style.ts";
import { type AccessibilityProps, type LayoutChangeEvent, useNativeBindings } from "./bindings.ts";
import { type PointerEvents, useFlatStyle } from "./View.tsx";

interface NativeProps extends SharedViewProps {
  placeholder?: string;
  textColor?: string;
  placeholderColor?: string;
  tintColor?: string;
  fontSize?: number;
  fontWeight?: string;
  monospaced?: boolean;
  textAlign?: string;
  editable?: boolean;
  secure?: boolean;
  autoFocus?: boolean;
  autoCapitalize?: string;
  autoCorrect?: boolean;
  spellCheck?: boolean;
  keyboardType?: string;
  returnKeyType?: string;
  textContentType?: string;
  maxLength?: number;
  keepsFocusOnSubmit?: boolean;
}

declare module "nitro-ui-renderer" {
  interface ViewDefinitionMap {
    FormTextLine: { view: FormTextView; props: NativeProps };
    FormTextArea: { view: FormTextView; props: NativeProps };
  }
}

const set =
  <Key extends Exclude<keyof NativeProps, keyof SharedViewProps>>(
    key: Key,
    fallback: NonNullable<NativeProps[Key]>,
  ) =>
  (view: FormTextView, value: NativeProps[Key]) => {
    (view as NativeProps)[key] = value ?? fallback;
  };

const setters = {
  ...viewPropsSetters,
  placeholder: set("placeholder", ""),
  textColor: set("textColor", ""),
  placeholderColor: set("placeholderColor", ""),
  tintColor: set("tintColor", ""),
  fontSize: set("fontSize", 14),
  fontWeight: set("fontWeight", "regular"),
  monospaced: set("monospaced", false),
  textAlign: set("textAlign", ""),
  editable: set("editable", true),
  secure: set("secure", false),
  autoFocus: set("autoFocus", false),
  autoCapitalize: set("autoCapitalize", "sentences"),
  autoCorrect: set("autoCorrect", true),
  spellCheck: set("spellCheck", true),
  keyboardType: set("keyboardType", "default"),
  returnKeyType: set("returnKeyType", "default"),
  textContentType: set("textContentType", ""),
  maxLength: set("maxLength", 0),
  keepsFocusOnSubmit: set("keepsFocusOnSubmit", false),
};
const NativeTextLine = registerView("FormTextLine", () => new FormTextView(false), setters);
const NativeTextArea = registerView("FormTextArea", () => new FormTextView(true), setters);

export interface TextInputInstance {
  focus(): void;
  blur(): void;
  clear(): void;
  isFocused(): boolean;
  setSelection(start: number, end: number): void;
  setNativeProps(props: { readonly text?: string }): void;
}

interface TextEvent {
  readonly nativeEvent: { readonly text: string };
}
interface SelectionEvent {
  readonly nativeEvent: { readonly selection: { readonly start: number; readonly end: number } };
}

export interface TextInputProps extends AccessibilityProps {
  readonly value?: string;
  readonly defaultValue?: string;
  readonly placeholder?: string;
  readonly className?: string;
  readonly style?: StyleInput;
  readonly multiline?: boolean;
  readonly editable?: boolean;
  readonly secureTextEntry?: boolean;
  readonly autoFocus?: boolean;
  readonly autoCapitalize?: "none" | "sentences" | "words" | "characters";
  readonly autoComplete?: string;
  readonly autoCorrect?: boolean;
  readonly spellCheck?: boolean;
  readonly keyboardType?: string;
  readonly inputMode?: string;
  readonly returnKeyType?: string;
  readonly textContentType?: string;
  readonly maxLength?: number;
  readonly submitBehavior?: "submit" | "blurAndSubmit" | "newline";
  readonly placeholderTextColor?: string;
  readonly placeholderTextColorClassName?: string;
  readonly selectionColor?: string;
  readonly cursorColorClassName?: string;
  readonly onChangeText?: (text: string) => void;
  readonly onChange?: (event: TextEvent) => void;
  readonly onFocus?: (event: TextEvent) => void;
  readonly onBlur?: (event: TextEvent) => void;
  readonly onEndEditing?: (event: TextEvent) => void;
  readonly onSubmitEditing?: (event: TextEvent) => void;
  readonly onSelectionChange?: (event: SelectionEvent) => void;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  readonly pointerEvents?: PointerEvents;
  readonly ref?: Ref<TextInputInstance>;
  // React Native props with no effect here.
  readonly caretHidden?: boolean;
  readonly importantForAutofill?: string;
  readonly textAlignVertical?: string;
  readonly numberOfLines?: number;
  readonly scrollEnabled?: boolean;
  readonly selectionColorClassName?: string;
  readonly selectionHandleColorClassName?: string;
  readonly testID?: string;
}

const AUTO_COMPLETE_TYPES: Readonly<Record<string, string>> = {
  "current-password": "password",
  "new-password": "newPassword",
  "one-time-code": "oneTimeCode",
  username: "username",
  email: "emailAddress",
  tel: "telephoneNumber",
  url: "URL",
};
const textEvent = (text: string): TextEvent => ({ nativeEvent: { text } });

export function TextInput(props: TextInputProps) {
  const environment = useStyleEnvironment();
  const flat = useFlatStyle(props.className, props.style);
  const { layout, style, hidden, pointerEvents: stylePointerEvents } = hostStyle(flat);
  const text = hostTextStyle(flat);
  const native = useRef<FormTextView | null>(null);
  const latest = useRef(props);
  // What the field reported and React has not echoed yet. Without it a slow echo of an older
  // value would overwrite what was typed since.
  const pending = useRef<string[]>([]);
  const initial = props.value ?? props.defaultValue ?? "";
  const [onAttach] = useState(() => (view: FormTextView) => {
    native.current = view;
    if (initial !== "") view.setText(initial);
    view.setOnChange((next) => {
      const current = latest.current;
      if (current.value !== undefined) pending.current.push(next);
      current.onChange?.(textEvent(next));
      current.onChangeText?.(next);
    });
    view.setOnFocusChange((focused) => {
      const current = latest.current;
      const event = textEvent(view.getText());
      if (focused) return current.onFocus?.(event);
      current.onEndEditing?.(event);
      current.onBlur?.(event);
    });
    view.setOnSubmit((next) => latest.current.onSubmitEditing?.(textEvent(next)));
    view.setOnSelectionChange((start, end) =>
      latest.current.onSelectionChange?.({ nativeEvent: { selection: { start, end } } }),
    );
    return () => {
      native.current = null;
      view.setOnChange(undefined);
      view.setOnFocusChange(undefined);
      view.setOnSubmit(undefined);
      view.setOnSelectionChange(undefined);
    };
  });
  useLayoutEffect(() => {
    latest.current = props;
  });
  const { value } = props;
  useLayoutEffect(() => {
    if (value === undefined) return;
    const echoed = pending.current.indexOf(value);
    if (echoed !== -1) pending.current.splice(0, echoed + 1);
    else {
      pending.current = [];
      if (native.current && native.current.getText() !== value) native.current.setText(value);
    }
  }, [value]);

  useImperativeHandle(
    props.ref,
    (): TextInputInstance => ({
      focus: () => native.current?.focus(),
      blur: () => native.current?.blur(),
      clear: () => native.current?.setText(""),
      isFocused: () => native.current?.isFocused() ?? false,
      setSelection: (start, end) => native.current?.setSelection(start, end),
      setNativeProps: ({ text: next }) => {
        if (next !== undefined) native.current?.setText(next);
      },
    }),
    [],
  );
  const { ref: _ref, ...bound } = props;
  const attach = useNativeBindings<FormTextView>(bound, { onAttach });
  if (hidden) return null;
  const placeholderClass = props.placeholderTextColorClassName?.replace(/^accent-/, "");
  const cursorClass = props.cursorColorClassName?.replace(/^accent-/, "");
  const keepsFocus = props.submitBehavior === "submit";
  const pointerEvents = props.pointerEvents ?? stylePointerEvents;
  const Native = props.multiline === true ? NativeTextArea : NativeTextLine;
  return (
    <Native
      ref={attach}
      layout={layout}
      style={solidStyle(style)}
      isUserInteractionEnabled={pointerEvents !== "none" && props.editable !== false}
      placeholder={props.placeholder ?? ""}
      textColor={String(text.color)}
      placeholderColor={
        props.placeholderTextColor ??
        (placeholderClass ? classColor(placeholderClass, environment) : undefined) ??
        environment.variables["--color-placeholder"] ??
        ""
      }
      tintColor={props.selectionColor ?? classColor(cursorClass ?? "focus", environment) ?? ""}
      fontSize={text.fontSize ?? 14}
      fontWeight={typeof text.fontWeight === "string" ? text.fontWeight : "regular"}
      monospaced={text.font === MONO_FONT_ASSETS.meslo}
      textAlign={typeof flat.textAlign === "string" ? flat.textAlign : ""}
      editable={props.editable !== false}
      secure={props.secureTextEntry === true}
      autoFocus={props.autoFocus === true}
      autoCapitalize={props.autoCapitalize ?? "sentences"}
      autoCorrect={props.autoCorrect !== false}
      spellCheck={props.spellCheck ?? props.autoCorrect !== false}
      keyboardType={
        props.keyboardType ?? (props.inputMode === "numeric" ? "number-pad" : "default")
      }
      returnKeyType={props.returnKeyType ?? "default"}
      textContentType={props.textContentType ?? AUTO_COMPLETE_TYPES[props.autoComplete ?? ""] ?? ""}
      maxLength={props.maxLength ?? 0}
      keepsFocusOnSubmit={keepsFocus}
    />
  );
}
