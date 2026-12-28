/** Plain HTTP origins by the HTTPS origin used for them, which only this app can open. */
const plainOrigins = new Map<string, string>();

/** The HTTPS origin for a host this app knows the key of. */
export function pinnedOrigin(httpBaseUrl: string): string {
  const url = new URL(httpBaseUrl);
  const plain = url.origin;
  url.protocol = "https:";
  plainOrigins.set(url.origin, plain);
  return url.origin;
}

/** `url` for Safari, another app or another machine, none of which know the host's key. */
export function shareableUrl(url: string): string {
  if (!url.startsWith("https:")) return url;
  try {
    const { origin } = new URL(url);
    const plain = plainOrigins.get(origin);
    return plain === undefined ? url : plain + url.slice(origin.length);
  } catch {
    return url;
  }
}
