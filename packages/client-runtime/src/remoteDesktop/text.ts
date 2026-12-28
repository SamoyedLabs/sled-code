export const desktopTextUnits = 16;
const maxDesktopTextLength = 256;

export function validDesktopText(text: string) {
  if (!text.length || text.length > maxDesktopTextLength) return false;
  for (const scalar of text) {
    const code = scalar.codePointAt(0)!;
    if (
      (code < 32 && (code < 8 || code > 10)) ||
      (code >= 127 && code < 160) ||
      (code >= 0xd800 && code <= 0xdfff)
    )
      return false;
  }
  return true;
}

export function validClipboardText(text: string) {
  return (
    text.length > 0 &&
    text.length <= 8192 &&
    !text.includes("\0") &&
    text.isWellFormed() &&
    new TextEncoder().encode(text).length <= 8192
  );
}
