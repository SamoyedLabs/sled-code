// oxlint-disable effecttsgo/node-builtin-import -- standalone data generation uses synchronous Node I/O.
// oxlint-disable effecttsgo/global-console -- standalone maintenance command output.
// oxlint-disable effecttsgo/global-fetch -- standalone maintenance command.
// Writes src/openbot/cardIssuers.json: which bank issued a card, by the first six digits of its
// number. Only banks named below are kept, because the source's own names and sites are unreliable.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";

import { format } from "vite-plus/fmt";

const REVISION = "023a4f68ab1b5d7edd45f03acb132f88a49db96a";
const SHA256 = "0583860988c7b15d2921025ee8afe89eaf4947fe31acde8ffccfc82691d13e35";
const SOURCE = `https://raw.githubusercontent.com/venelinkochev/bin-list-data/${REVISION}/bin-list-data.csv`;

/** The site is only where the bank's icon comes from. The first match wins. A country limits a name that other countries' banks share. */
const ISSUERS: ReadonlyArray<
  readonly [name: string, site: string, issuer: RegExp, countries?: string]
> = [
  // United States
  ["Chase", "chase.com", /^(JP ?MORGAN )?CHASE (BANK|MANHATTAN)/u, "US"],
  ["Chase", "chase.co.uk", /^J\.?P\.? ?MORGAN (CHASE|EUROPE)/u, "GB"],
  ["Bank of America", "bankofamerica.com", /^BANK OF AMERICA\b/u, "US"],
  ["Wells Fargo", "wellsfargo.com", /^WELLS FARGO/u, "US"],
  ["Citi", "citi.com", /^CITI ?(BANK|CORP|GROUP)/u, "US"],
  ["Capital One", "capitalone.com", /^CAPITAL ONE\b/u, "US CA GB"],
  ["U.S. Bank", "usbank.com", /^U\.?S\.? BANK\b/u, "US"],
  ["Barclays", "barclays.com", /^BARCLAYS BANK DELAWARE/u, "US"],
  ["Synchrony", "synchrony.com", /^SYNCHRONY/u, "US"],
  ["Goldman Sachs", "goldmansachs.com", /^GOLDMAN SACHS/u, "US"],
  ["Ally", "ally.com", /^ALLY BANK/u, "US"],
  ["USAA", "usaa.com", /^USAA\b/u, "US"],
  ["Navy Federal", "navyfederal.org", /^NAVY FEDERAL/u, "US"],
  ["PenFed", "penfed.org", /^(PENFED|PENTAGON FEDERAL)/u, "US"],
  ["PNC", "pnc.com", /^PNC\b/u, "US"],
  ["Truist", "truist.com", /^(TRUIST|BRANCH BANKING AND TRUST|SUNTRUST)/u, "US"],
  ["TD Bank", "td.com", /^TD BANK/u, "US"],
  ["Fifth Third", "53.com", /^FIFTH THIRD/u, "US"],
  ["Regions", "regions.com", /^REGIONS BANK/u, "US"],
  ["KeyBank", "key.com", /^KEYBANK/u, "US"],
  ["Citizens", "citizensbankonline.com", /^CITIZENS BANK, (N\.A|NATIONAL)/u, "US"],
  ["Huntington", "huntington.com", /^(THE )?HUNTINGTON NATIONAL/u, "US"],
  ["M&T Bank", "mtb.com", /^(M&T BANK|MANUFACTURERS AND TRADERS)/u, "US"],
  ["BMO", "bmo.com", /^(BMO|BANK OF MONTREAL)\b/u, "US CA"],
  ["FNBO", "fnbo.com", /^FIRST NATIONAL BANK OF OMAHA/u, "US"],
  ["Comerica", "comerica.com", /^COMERICA/u, "US"],
  ["Schwab", "schwab.com", /^CHARLES SCHWAB/u, "US"],
  ["SoFi", "sofi.com", /^SOFI BANK/u, "US"],
  ["Varo", "varomoney.com", /^VARO BANK/u, "US"],
  ["First Horizon", "firsthorizon.com", /^FIRST HORIZON/u, "US"],
  ["Arvest", "arvest.com", /^ARVEST/u, "US"],
  ["Old National", "oldnational.com", /^OLD NATIONAL/u, "US"],
  ["Zions", "zionsbank.com", /^ZIONS/u, "US"],
  ["Merrick Bank", "merrickbank.com", /^MERRICK/u, "US"],
  ["Santander", "santanderbank.com", /^SANTANDER BANK/u, "US"],
  ["State Employees' Credit Union", "ncsecu.org", /^STATE EMPLOYEES' CREDIT UNION/u, "US"],
  ["First Tech", "firsttechfed.com", /^FIRST TECH(NOLOGY)? /u, "US"],
  ["Alliant", "alliantcreditunion.org", /^ALLIANT CREDIT/u, "US"],
  ["BECU", "becu.org", /^(BECU|BOEING EMPLOYEES)/u, "US"],
  // Canada
  ["RBC", "rbcroyalbank.com", /^ROYAL BANK OF CANADA/u, "CA"],
  ["TD", "td.com", /^(THE )?TORONTO-DOMINION/u, "CA"],
  ["CIBC", "cibc.com", /^CANADIAN IMPERIAL BANK/u, "CA"],
  ["Scotiabank", "scotiabank.com", /^((THE )?BANK OF NOVA SCOTIA|SCOTIABANK)/u, "CA MX CL PE"],
  ["Desjardins", "desjardins.com", /FEDERATION DES CAISSES DESJARDINS/u, "CA"],
  ["National Bank", "nbc.ca", /^NATIONAL BANK OF CANADA/u, "CA"],
  // Europe
  ["Revolut", "revolut.com", /^REVOLUT\b/u],
  ["Wise", "wise.com", /^WISE (PAYMENTS|BRASIL|AUSTRALIA|ASIA|PILIPINAS)/u],
  ["N26", "n26.com", /^N26\b/u],
  ["Klarna", "klarna.com", /^KLARNA\b/u],
  ["bunq", "bunq.com", /^BUNQ\b/u],
  ["Curve", "curve.com", /^CURVE( UK|$)/u],
  ["Monzo", "monzo.com", /^MONZO\b/u],
  ["Starling", "starlingbank.com", /^STARLING\b/u],
  ["Stripe", "stripe.com", /^STRIPE\b/u],
  ["PayPal", "paypal.com", /^PAYPAL\b/u],
  ["Barclays", "barclays.co.uk", /^BARCLAY/u, "GB IE DE"],
  ["Lloyds", "lloydsbank.com", /^LLOYDS BANK/u, "GB"],
  ["Halifax", "halifax.co.uk", /^HALIFAX/u, "GB"],
  ["Bank of Scotland", "bankofscotland.co.uk", /^BANK OF SCOTLAND/u, "GB"],
  ["NatWest", "natwest.com", /^NATIONAL WESTMINSTER/u, "GB"],
  ["Royal Bank of Scotland", "rbs.co.uk", /^(THE )?ROYAL BANK OF SCOTLAND/u, "GB"],
  ["Nationwide", "nationwide.co.uk", /^NATIONWIDE BUILDING/u, "GB"],
  ["Tesco Bank", "tescobank.com", /^TESCO/u, "GB"],
  ["MBNA", "mbna.co.uk", /^MBNA/u, "GB"],
  ["AIB", "aib.ie", /^ALLIED IRISH/u, "IE GB"],
  ["Bank of Ireland", "bankofireland.com", /BANK OF IRELAN/u, "IE"],
  ["HSBC", "hsbc.com", /^(THE )?(HSBC|HONGKONG AND SHANGHAI)/u],
  ["Sparkasse", "sparkasse.de", /^DEUTSCHER SPARKASSEN/u, "DE"],
  ["Deutsche Bank", "deutsche-bank.de", /^DEUTSCHE BANK/u, "DE IT ES"],
  ["Commerzbank", "commerzbank.de", /^COMMERZBANK/u, "DE"],
  ["Postbank", "postbank.de", /^DEUTSCHE POSTBANK/u, "DE"],
  ["Targobank", "targobank.de", /^TARGOBANK/u, "DE"],
  ["DKB", "dkb.de", /^DEUTSCHE KREDITBANK/u, "DE"],
  ["BNP Paribas", "bnpparibas.com", /^BNP PARIBAS\b/u],
  ["Crédit Agricole", "credit-agricole.fr", /^CREDIT AGRICOLE,? S(\.A|OCIETE)/u, "FR"],
  ["Société Générale", "sg.fr", /^SOCIETE GENERALE/u, "FR"],
  ["La Banque Postale", "labanquepostale.fr", /^LA BANQUE POSTALE/u, "FR"],
  ["Crédit Mutuel", "creditmutuel.fr", /(FEDERATIVE|FEDERALE|CENTRALE) D[UE] CREDIT MUTUEL/u, "FR"],
  ["CIC", "cic.fr", /^CREDIT INDUSTRIEL ET COMMERCIAL/u, "FR"],
  ["LCL", "lcl.fr", /^(LCL|LE CREDIT LYONNAIS)/u, "FR"],
  ["Caisse d’Epargne", "www.caisse-epargne.fr", /^CAISSE NATIONALE DES CAISSES D/u, "FR"],
  ["BBVA", "bbva.com", /^(BBVA|BANCO BILBAO VIZCAYA|BANCOMER)/u],
  ["CaixaBank", "caixabank.es", /^CAIXABANK/u, "ES"],
  ["Sabadell", "bancsabadell.com", /^BANCO (DE )?SABADELL/u, "ES"],
  ["Bankinter", "bankinter.com", /^BANKINTER/u, "ES PT"],
  ["Santander", "santander.com", /^(BANCO )?SANTANDER\b/u],
  ["Intesa Sanpaolo", "intesasanpaolo.com", /^INTESA SANPAOLO/u, "IT"],
  ["UniCredit", "unicredit.it", /^UNICREDIT/u, "IT DE AT"],
  ["FinecoBank", "finecobank.com", /^FINECOBANK/u, "IT"],
  ["Nexi", "nexi.it", /^NEXI PAYMENTS/u, "IT"],
  ["Poste Italiane", "poste.it", /^(POSTEPAY|POSTE ITALIANE)/u, "IT"],
  ["Millennium bcp", "millenniumbcp.pt", /^BANCO COMERCIAL PORTUGUES/u, "PT"],
  ["Caixa Geral de Depósitos", "cgd.pt", /^CAIXA GERAL DE DEPOSITOS/u, "PT"],
  ["ING", "ing.com", /^ING\b/u, "NL BE DE PL ES RO TR AU"],
  ["ABN AMRO", "abnamro.nl", /^ABN AMRO/u, "NL"],
  ["Rabobank", "rabobank.nl", /RABOBANK/u, "NL"],
  ["KBC", "kbc.be", /^KBC\b/u, "BE"],
  ["Belfius", "belfius.be", /^BELFIUS/u, "BE"],
  ["UBS", "ubs.com", /^UBS\b/u, "CH"],
  ["Swisscard", "swisscard.ch", /^SWISSCARD/u, "CH"],
  ["Viseca", "viseca.ch", /^VISECA/u, "CH"],
  ["PostFinance", "postfinance.ch", /^POSTFINANCE/u, "CH"],
  ["BAWAG", "bawag.at", /^BAWAG/u, "AT"],
  ["Erste Bank", "erstebank.at", /^ERSTE BANK/u, "AT"],
  ["Swedbank", "swedbank.com", /^SWEDBANK/u, "SE LT LV EE"],
  ["SEB", "seb.lt", /^(SEB\b|SKANDINAVISKA ENSKILDA)/u, "SE LT LV EE NO DK FI"],
  ["Nordea", "nordea.com", /^NORDEA\b/u, "SE NO DK FI"],
  ["Handelsbanken", "handelsbanken.com", /^SVENSKA HANDELSBANKEN/u, "SE NO DK FI"],
  ["Danske Bank", "danskebank.com", /^DANSKE BANK/u],
  ["DNB", "dnb.no", /^DNB\b/u, "NO"],
  ["mBank", "mbank.pl", /^MBANK/u, "PL"],
  ["PKO Bank Polski", "pkobp.pl", /^POWSZECHNA KASA/u, "PL"],
  ["Pekao", "pekao.com.pl", /^BANK POLSKA KASA/u, "PL"],
  ["Alior Bank", "aliorbank.pl", /^ALIOR/u, "PL"],
  // Asia and the Pacific
  ["CommBank", "commbank.com.au", /^COMMONWEALTH BANK OF AUSTRALIA/u, "AU"],
  ["Westpac", "westpac.com.au", /^WESTPAC BANKING/u, "AU"],
  ["Westpac", "westpac.co.nz", /^WESTPAC/u, "NZ"],
  ["NAB", "nab.com.au", /^NATIONAL AUSTRALIA BANK/u, "AU"],
  ["ANZ", "anz.com", /^(ANZ\b|AUSTRALIA AND NEW ZEALAND)/u, "AU NZ SG"],
  ["Macquarie", "macquarie.com.au", /^MACQUARIE/u, "AU"],
  ["ASB", "asb.co.nz", /^ASB BANK/u, "NZ"],
  ["BNZ", "bnz.co.nz", /^BANK OF NEW ZEALAND/u, "NZ"],
  ["Kiwibank", "kiwibank.co.nz", /^KIWIBANK/u, "NZ"],
  ["DBS", "dbs.com", /^DBS BANK/u, "SG HK TW IN"],
  ["OCBC", "ocbc.com", /^OVERSEA-CHINESE/u, "SG MY"],
  ["UOB", "uobgroup.com", /^UNITED OVERSEAS BANK/u],
  ["Standard Chartered", "sc.com", /^STANDARD CHARTERED/u],
  ["Citi", "citi.com", /^CITIBANK/u],
  ["MUFG", "cr.mufg.jp", /^MITSUBISHI UFJ/u, "JP"],
  ["SMBC", "www.smbc-card.com", /^SUMITOMO MITSUI CARD/u, "JP"],
  ["Saison", "saisoncard.co.jp", /^CREDIT SAISON/u, "JP"],
  ["Rakuten Card", "rakuten-card.co.jp", /^RAKUTEN CARD/u, "JP"],
  ["Shinhan", "shinhancard.com", /^SHINHAN CARD/u, "KR"],
  ["KB Kookmin", "kbcard.com", /^KB KOOKMIN/u, "KR"],
  ["Hyundai Card", "hyundaicard.com", /^HYUNDAI ?CARD/u, "KR"],
  ["Samsung Card", "samsung.com", /^SAMSUNG CARD/u, "KR"],
  ["HDFC Bank", "hdfcbank.com", /^HDFC BANK/u, "IN"],
  ["ICICI Bank", "icicibank.com", /^ICICI BANK/u, "IN"],
  ["Axis Bank", "axisbank.com", /^AXIS BANK/u, "IN"],
  ["SBI Card", "sbicard.com", /^SBI CARDS/u, "IN"],
  ["State Bank of India", "onlinesbi.sbi", /^STATE BANK OF INDIA/u, "IN"],
  ["Kotak", "kotak.com", /^KOTAK/u, "IN"],
  ["IDFC FIRST", "idfcfirstbank.com", /^IDFC/u, "IN"],
  ["ICBC", "icbc.com.cn", /^INDUSTRIAL AND COMMERCIAL BANK OF CHINA/u],
  ["Bank of China", "www.boc.cn", /^BANK OF CHINA/u],
  // Latin America, Africa and the Middle East
  ["Nubank", "nubank.com.br", /^NU PAGAMENTOS/u],
  ["Itaú", "itau.com.br", /^ITAU\b/u, "BR"],
  ["Bradesco", "bradesco.com.br", /^BANCO BRADES/u, "BR"],
  ["Banco do Brasil", "bb.com.br", /^BANCO DO BRASIL/u, "BR"],
  ["Caixa", "caixa.gov.br", /^CAIXA ECONOMICA FEDERAL/u, "BR"],
  ["Banamex", "banamex.com", /^(TARJETAS BANAMEX|BANCO NACIONAL DE MEXICO)/u, "MX"],
  ["Banorte", "banorte.com", /^BANCO MERCANTIL DEL NORTE/u, "MX"],
  ["Bancolombia", "bancolombia.com", /^BANCOLOMBIA/u, "CO"],
  ["FNB", "fnb.co.za", /^FIRSTRAND/u, "ZA"],
  ["Absa", "absa.co.za", /^ABSA/u, "ZA"],
  ["Standard Bank", "standardbank.co.za", /^(THE )?STANDARD BANK OF SOUTH/u, "ZA"],
  ["Nedbank", "nedbank.co.za", /^NEDBANK/u, "ZA"],
  ["Capitec", "capitecbank.co.za", /^CAPITEC/u, "ZA"],
  ["First Abu Dhabi Bank", "bankfab.com", /^FIRST ABU DHABI/u, "AE"],
  ["Emirates NBD", "emiratesnbd.com", /^EMIRATES NBD/u, "AE"],
  ["Mashreq", "mashreq.com", /^MASHREQ/u, "AE"],
  ["Garanti BBVA", "garantibbva.com.tr", /GARANTI BANKASI/u, "TR"],
  ["Yapı Kredi", "yapikredi.com.tr", /^YAPI VE KREDI/u, "TR"],
  ["İş Bankası", "isbank.com.tr", /^TURKIYE IS BANKASI/u, "TR"],
];

/** Card tiers as the networks write them. The rest say nothing about the card. */
const TIERS: ReadonlyMap<string, string> = new Map([
  ["GOLD", "Gold"],
  ["PLATINUM", "Platinum"],
  ["TITANIUM", "Titanium"],
  ["BLACK", "Black"],
  ["SIGNATURE", "Signature"],
  ["SIGNATURE BUSINESS", "Signature Business"],
  ["INFINITE", "Infinite"],
  ["WORLD", "World"],
  ["WORLD ELITE", "World Elite"],
  ["WORLD BUSINESS", "World Business"],
  ["WORLD ELITE FOR BUSINESS", "World Elite Business"],
  ["BUSINESS", "Business"],
]);

const response = await fetch(SOURCE);
if (!response.ok) throw new Error(`Could not download the card list: ${response.status}.`);
const csv = await response.text();
if (NodeCrypto.createHash("sha256").update(csv).digest("hex") !== SHA256) {
  throw new Error("The card list is not the pinned one.");
}

const names = [...new Map(ISSUERS.map(([name, site]) => [`${name}\n${site}`, [name, site]]))];
const tiers = [...TIERS.values()];
const groups = new Map<string, Array<number>>();
const found = new Set<string>();
for (const line of csv.split("\n").slice(1)) {
  const [bin, network, , category, issuer, , , country] = Array.from(
    line.matchAll(/(?:"([^"]*)"|([^,]*))(?:,|$)/gu),
    (match) => (match[1] ?? match[2] ?? "").trim(),
  );
  if (!/^\d{6}$/u.test(bin ?? "") || !/^(?:VISA|MASTERCARD)$/u.test(network ?? "")) continue;
  const known = ISSUERS.find(
    ([, , pattern, countries]) =>
      pattern.test(issuer ?? "") && (countries?.split(" ").includes(country ?? "") ?? true),
  );
  if (known === undefined) continue;
  const index = names.findIndex(([key]) => key === `${known[0]}\n${known[1]}`);
  found.add(names[index]![0]);
  const tier = TIERS.get(category ?? "");
  const group = `${index}${tier === undefined ? "" : `/${tiers.indexOf(tier)}`}`;
  groups.set(group, [...(groups.get(group) ?? []), Number(bin)]);
}
const missing = names.filter(([key]) => !found.has(key)).map(([, [name]]) => name);
if (missing.length > 0) throw new Error(`No cards found for ${missing.join(", ")}.`);

/** Base 36: each run's distance from the end of the one before it, and its length if not one. */
function pack(numbers: ReadonlyArray<number>) {
  const runs: Array<string> = [];
  let end = 0;
  const sorted = [...new Set(numbers)].toSorted((left, right) => left - right);
  for (let at = 0; at < sorted.length;) {
    let length = 1;
    while (sorted[at + length] === sorted[at]! + length) length += 1;
    const gap = (sorted[at]! - end).toString(36);
    runs.push(length === 1 ? gap : `${gap}-${length.toString(36)}`);
    end = sorted[at]! + length;
    at += length;
  }
  return runs.join(" ");
}

const output = await format(
  "cardIssuers.json",
  JSON.stringify({
    source: `https://github.com/venelinkochev/bin-list-data/tree/${REVISION} (CC BY 4.0)`,
    issuers: names.map(([, issuer]) => issuer),
    tiers,
    cards: Object.fromEntries([...groups].map(([group, numbers]) => [group, pack(numbers)])),
  }),
);
if (output.errors.length > 0) throw new Error("Could not format the card issuers.");
NodeFS.writeFileSync(new URL("../src/openbot/cardIssuers.json", import.meta.url), output.code);
console.log(`Wrote ${names.length} issuers of ${[...groups.values()].flat().length} card ranges.`);
