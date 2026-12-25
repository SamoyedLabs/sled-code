import { sledKit } from "./sledKit.ts";

export async function openAuthSessionAsync(
  url: string,
  redirectUrl: string,
): Promise<{ readonly type: "success"; readonly url: string } | { readonly type: "cancel" }> {
  const callback = await sledKit().openAuthSession(url, redirectUrl.split(":", 1)[0]!);
  return callback === undefined ? { type: "cancel" } : { type: "success", url: callback };
}
