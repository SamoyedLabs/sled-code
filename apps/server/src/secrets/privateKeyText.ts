const PRIVATE_KEY =
  /^\s*(-----BEGIN [A-Z ]*PRIVATE KEY-----)(.*)(-----END [A-Z ]*PRIVATE KEY-----)\s*$/s;

/**
 * A pasted private key as a file OpenSSH and OpenSSL read. One-line inputs drop its line breaks,
 * and trimming drops the last one. Anything else comes back unchanged.
 */
export function privateKeyText(value: string): string {
  const match = PRIVATE_KEY.exec(value);
  if (match === null) return value;
  const [, begin, body = "", end] = match;
  const base64 = body.replace(/\s+/g, "");
  // Older encrypted keys carry headers, whose line breaks cannot be put back.
  const lines = /^[A-Za-z0-9+/]+=*$/.test(base64)
    ? (base64.match(/.{1,64}/g) ?? [])
    : [body.replaceAll("\r\n", "\n").trim()];
  return `${[begin, ...lines, end].join("\n")}\n`;
}
