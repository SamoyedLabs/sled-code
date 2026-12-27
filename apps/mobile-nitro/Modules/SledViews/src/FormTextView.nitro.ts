import { iOS } from "nitro-core";
import type { View } from "nitro-ui-renderer/hybrids";

export * from "#nitro/FormTextView";

/** A form's text field: one UITextField, or a UITextView when `multiline`, with the input traits. */
@iOS({ language: "swift", implementation: { className: "HybridFormTextView" } })
export declare class FormTextView extends View {
  public constructor(multiline: boolean);
  placeholder: string;
  /** CSS colors, as T3UIKit's views take them. */
  textColor: string;
  placeholderColor: string;
  tintColor: string;
  fontSize: number;
  /** `regular`, `medium`, `semibold` or `bold`. */
  fontWeight: string;
  monospaced: boolean;
  /** `left`, `center` or `right`. */
  textAlign: string;
  /** Text insets inside the view; the view itself draws no background or border. */
  insetHorizontal: number;
  insetVertical: number;
  editable: boolean;
  secure: boolean;
  autoFocus: boolean;
  /** `none`, `sentences`, `words` or `characters`. */
  autoCapitalize: string;
  autoCorrect: boolean;
  spellCheck: boolean;
  /** React Native's keyboardType names: `default`, `number-pad`, `decimal-pad`, `numeric`, `email-address`, `phone-pad`, `url`, `ascii-capable`. */
  keyboardType: string;
  /** React Native's returnKeyType names: `default`, `done`, `go`, `next`, `search`, `send`. */
  returnKeyType: string;
  /** React Native's textContentType names, or empty. */
  textContentType: string;
  /** 0 is unlimited; counted in UTF-16 units, as JavaScript strings are. */
  maxLength: number;
  /** A one-line field keeps its focus on Return. */
  keepsFocusOnSubmit: boolean;

  /** Replaces the text without calling `onChange`; keeps the caret when it can. */
  setText(text: string): void;
  getText(): string;
  focus(): void;
  blur(): void;
  isFocused(): boolean;
  setSelection(start: number, end: number): void;

  setOnChange(listener: ((text: string) => void) | undefined): void;
  setOnFocusChange(listener: ((focused: boolean) => void) | undefined): void;
  setOnSubmit(listener: ((text: string) => void) | undefined): void;
  setOnSelectionChange(listener: ((start: number, end: number) => void) | undefined): void;
}
