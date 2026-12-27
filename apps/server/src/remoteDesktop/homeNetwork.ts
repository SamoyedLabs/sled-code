import * as NodeNet from "node:net";
import type * as NodeOS from "node:os";

const candidate = /^a=candidate:\S+ \d+ udp \d+ (\S+) (\d+) typ (?:host|srflx)\b.*\r?\n?/gim;

/**
 * Keeps a stream inside one home on IPv4. When the router announces itself, a computer can send from another of its
 * IPv6 addresses for half a second, and the other side ignores what comes from an address it doesn't know.
 *
 * A host pings the offer's addresses before the viewer has the answer, and browsers then settle on IPv6 for good. So the
 * offer leaves those out, while the answer still lists the host's as a last resort.
 */
export function preferIpv4AtHome(
  offer: string,
  interfaces: ReturnType<typeof NodeOS.networkInterfaces>,
) {
  const home = new NodeNet.BlockList();
  for (const own of Object.values(interfaces).flat())
    if (own?.family === "IPv6" && /^[23]/.test(own.address))
      home.addSubnet(own.address, 64, "ipv6");
  const ipv6 = [...offer.matchAll(candidate)].filter(([, address = ""]) => NodeNet.isIPv6(address));
  // Browsers hide their local addresses behind names. Without NAT, both forms of an IPv6 one share a port.
  const ports = new Set(ipv6.map(([, , port]) => port));
  const ipv4Offer = offer.replace(candidate, (line: string, _: string, port: string) =>
    ports.has(port) ? "" : line,
  );
  const atHome = ipv6.some(([, address = ""]) => home.check(address, "ipv6"));
  return atHome && ipv4Offer.search(candidate) >= 0
    ? { offer: ipv4Offer, rank: rankIpv6Last }
    : { offer, rank: (answer: string) => answer };
}

const rankIpv6Last = (answer: string) =>
  answer.replace(
    /^(a=candidate:\S+ \d+ \S+ )(\d+)(?= \S*:\S* \d+ typ host)/gim,
    // The highest byte is the kind of address, which outweighs everything else.
    (_, start: string, priority: string) => start + (Number(priority) - 2 ** 24),
  );
