import cardIssuers from "./cardIssuers.json" with { type: "json" };

export interface CardIssuer {
  readonly name: string;
  readonly site: string;
  readonly tier?: string;
}

/** The bank that issued a Visa or Mastercard. The number is only compared here, never sent. */
export function cardIssuer(number: string): CardIssuer | null {
  const prefix = Number(number.replaceAll(/\D/gu, "").slice(0, 6));
  // Each run of prefixes is its distance from the one before and its length, in base 36.
  for (const [group, runs] of Object.entries(cardIssuers.cards)) {
    let at = 0;
    for (const run of runs.split(" ")) {
      const [gap, length = "1"] = run.split("-");
      at += Number.parseInt(gap!, 36);
      if (at > prefix) break;
      at += Number.parseInt(length, 36);
      if (at <= prefix) continue;
      const [issuer, tier] = group.split("/").map(Number);
      const [name, site] = cardIssuers.issuers[issuer!]!;
      return {
        name: name!,
        site: site!,
        ...(tier === undefined ? {} : { tier: cardIssuers.tiers[tier]! }),
      };
    }
  }
  return null;
}
