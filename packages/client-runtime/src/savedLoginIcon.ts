// What to draw for a saved login: its site's icon, the service a key is for, or a card's bank.
import type { OpenbotVaultItem } from "@t3tools/contracts";
import { faviconUrlForOrigin, themedFaviconUrlForPage } from "@t3tools/shared/favicon";

import type { SavedLogin } from "./savedLogins.ts";

type CardBrand = NonNullable<Extract<OpenbotVaultItem, { kind: "card" }>["brand"]>;

const mark = (shapes: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${shapes}</svg>`)}`;

// Visa's and Discover's paths are from Simple Icons (CC0). Amex's is its own small blue box.
const CARD_MARKS: Record<CardBrand, string> = {
  visa: mark(
    '<path fill="#1a1f71" d="M9.112 8.262L5.97 15.758H3.92L2.374 9.775c-.094-.368-.175-.503-.461-.658C1.447 8.864.677 8.627 0 8.479l.046-.217h3.3a.904.904 0 01.894.764l.817 4.338 2.018-5.102zm8.033 5.049c.008-1.979-2.736-2.088-2.717-2.972.006-.269.262-.555.822-.628a3.66 3.66 0 011.913.336l.34-1.59a5.207 5.207 0 00-1.814-.333c-1.917 0-3.266 1.02-3.278 2.479-.012 1.079.963 1.68 1.698 2.04.756.367 1.01.603 1.006.931-.005.504-.602.725-1.16.734-.975.015-1.54-.263-1.992-.473l-.351 1.642c.453.208 1.289.39 2.156.398 2.037 0 3.37-1.006 3.377-2.564m5.061 2.447H24l-1.565-7.496h-1.656a.883.883 0 00-.826.55l-2.909 6.946h2.036l.405-1.12h2.488zm-2.163-2.656l1.02-2.815.588 2.815zm-8.16-4.84l-1.603 7.496H8.34l1.605-7.496z"/>',
  ),
  mastercard: mark(
    '<circle cx="7.4" cy="12" r="7.4" fill="#eb001b"/><circle cx="16.6" cy="12" r="7.4" fill="#f79e1b"/><path fill="#ff5f00" d="M12 6.17a7.4 7.4 0 0 1 0 11.66 7.4 7.4 0 0 1 0-11.66z"/>',
  ),
  amex: mark(
    '<path fill="#006fcf" transform="scale(.53333)" d="M0 0v45h45v-7.1h-6.2l-2.3-2.7-2.4 2.7H16.5V23.6h-5.8L18 7.1h7l1.7 3.7V7.1h8.8L37 11l1.4-3.9H45V0H0zm40.2 23.6l-3.6 3.9-3.6-3.9H19v12h10V33h-7v-2.1h6.8v-2.6H22v-2.1h7v-2.6l5.6 6-5.6 6h3.9l3.6-3.9 3.6 3.9h4l-5.6-6 5.6-6h-3.9zm1.4 6L45 33v-6.9l-3.4 3.5zM39.9 9.4l-2.3 6.1-.6 1.7-.6-1.7L34 9.4h-5v12h3V12l.6 1.6 2.9 7.8h2.9l2.9-7.8.6-1.6v9.4H45v-12h-5.1zm-20.3 0l-5.3 12h3.5l.9-2.3h5.8l.9 2.3H29l-5.3-12h-4.1zm1.4 4.1l.6-1.5.6 1.5 1.2 3h-3.7l1.3-3z"/>',
  ),
  discover: mark(
    '<path fill="#f58220" d="M14.58 12a2.023 2.023 0 1 1-2.025-2.023h.002c1.118 0 2.023.906 2.023 2.023z"/><path fill="#231f20" d="M9.38 9.999c-1.124 0-2.025.884-2.025 1.99 0 1.118.878 1.984 2.007 1.984.319 0 .593-.063.93-.221v-.873c-.296.297-.559.416-.895.416-.747 0-1.277-.542-1.277-1.312 0-.73.547-1.306 1.243-1.306.354 0 .622.126.93.428v-.873a1.898 1.898 0 0 0-.913-.233zm-3.352 1.545c-.445-.165-.576-.273-.576-.479 0-.239.233-.422.553-.422.222 0 .405.091.598.308l.388-.508a1.665 1.665 0 0 0-1.117-.422c-.673 0-1.186.467-1.186 1.089 0 .524.239.792.936 1.043.291.103.438.171.513.217a.456.456 0 0 1 .222.394c0 .308-.245.536-.576.536-.354 0-.639-.177-.809-.507l-.479.461c.342.502.752.724 1.317.724.771 0 1.311-.513 1.311-1.249-.002-.603-.252-.876-1.095-1.185zM24 10.3a.29.29 0 0 1-.288.291.29.29 0 0 1-.291-.291v-.003A.29.29 0 1 1 24 10.3zm-.059.001a.235.235 0 0 0-.231-.239.234.234 0 0 0-.232.239c0 .132.104.239.232.239a.235.235 0 0 0 .231-.239zM3.472 13.887h.742v-3.803h-.742v3.803zm12.702-1.248l-1.014-2.554h-.81l1.614 3.9h.399l1.643-3.9h-.804l-1.028 2.554zm2.166 1.248h2.104v-.644h-1.362v-1.027h1.312v-.644h-1.312v-.844h1.362v-.644H18.34v3.803zm5.409-3.557l.11.138h-.097l-.094-.13v.13h-.08v-.334h.107c.081 0 .126.036.126.103.001.046-.025.08-.072.093zm-.006-.092c0-.029-.021-.043-.06-.043h-.014v.087h.014c.039 0 .06-.014.06-.044zm-1.228 2.047l1.197 1.602H22.8l-1.027-1.528h-.097v1.528h-.741v-3.803h1.1c.855 0 1.346.411 1.346 1.123 0 .583-.308.965-.866 1.078zm.103-1.038c0-.37-.251-.563-.713-.563h-.228v1.152h.217c.473-.001.724-.207.724-.589zm-19.487.742a1.91 1.91 0 0 1-.69 1.46c-.365.303-.781.439-1.357.439H.001v-3.803H1.09c1.202 0 2.041.781 2.041 1.904zm-.764-.006c0-.364-.154-.718-.411-.947-.245-.222-.536-.308-1.015-.308H.742v2.515h.199c.479 0 .782-.092 1.015-.302.256-.228.411-.593.411-.958z"/>',
  ),
};

/** Services by the words people put in their keys' names. */
const SERVICE_SITES: ReadonlyMap<string, string> = new Map(
  Object.entries({
    "openai.com": "openai chatgpt codex",
    "anthropic.com": "anthropic claude",
    "github.com": "github gh ghp",
    "gitlab.com": "gitlab glab",
    "bitbucket.org": "bitbucket",
    "gemini.google.com": "gemini",
    "cloud.google.com": "gcp googlecloud vertex vertexai",
    "firebase.google.com": "firebase fcm",
    "google.com": "google",
    "aws.amazon.com": "aws amazon s3 bedrock",
    "azure.microsoft.com": "azure",
    "cloudflare.com": "cloudflare cf wrangler r2",
    "vercel.com": "vercel",
    "netlify.com": "netlify",
    "render.com": "render",
    "railway.com": "railway",
    "fly.io": "fly flyio",
    "heroku.com": "heroku",
    "digitalocean.com": "digitalocean",
    "hetzner.com": "hetzner hcloud",
    "supabase.com": "supabase",
    "neon.com": "neon",
    "planetscale.com": "planetscale",
    "mongodb.com": "mongodb mongo atlas",
    "upstash.com": "upstash",
    "convex.dev": "convex",
    "x.ai": "xai grok",
    "groq.com": "groq",
    "openrouter.ai": "openrouter",
    "mistral.ai": "mistral",
    "deepseek.com": "deepseek",
    "cohere.com": "cohere",
    "perplexity.ai": "perplexity pplx",
    "huggingface.co": "huggingface hf",
    "replicate.com": "replicate",
    "fal.ai": "fal",
    "together.ai": "together togetherai",
    "fireworks.ai": "fireworks",
    "cerebras.ai": "cerebras",
    "elevenlabs.io": "elevenlabs",
    "deepgram.com": "deepgram",
    "assemblyai.com": "assemblyai",
    "pinecone.io": "pinecone",
    "langchain.com": "langchain langsmith",
    "cursor.com": "cursor",
    "exa.ai": "exa",
    "tavily.com": "tavily",
    "firecrawl.dev": "firecrawl",
    "browserbase.com": "browserbase",
    "e2b.dev": "e2b",
    "modal.com": "modal",
    "stripe.com": "stripe",
    "paypal.com": "paypal",
    "squareup.com": "square",
    "plaid.com": "plaid",
    "shopify.com": "shopify",
    "twilio.com": "twilio",
    "sendgrid.com": "sendgrid",
    "resend.com": "resend",
    "postmarkapp.com": "postmark",
    "mailgun.com": "mailgun",
    "mailchimp.com": "mailchimp",
    "slack.com": "slack",
    "discord.com": "discord",
    "telegram.org": "telegram",
    "linear.app": "linear",
    "notion.com": "notion",
    "figma.com": "figma",
    "airtable.com": "airtable",
    "asana.com": "asana",
    "trello.com": "trello",
    "atlassian.com": "atlassian jira confluence",
    "hubspot.com": "hubspot",
    "salesforce.com": "salesforce",
    "zendesk.com": "zendesk",
    "intercom.com": "intercom",
    "dropbox.com": "dropbox",
    "npmjs.com": "npm npmjs",
    "pypi.org": "pypi",
    "docker.com": "docker dockerhub",
    "sentry.io": "sentry",
    "datadoghq.com": "datadog",
    "grafana.com": "grafana",
    "posthog.com": "posthog",
    "mixpanel.com": "mixpanel",
    "amplitude.com": "amplitude",
    "algolia.com": "algolia",
    "clerk.com": "clerk",
    "auth0.com": "auth0",
    "okta.com": "okta",
    "workos.com": "workos",
    "mapbox.com": "mapbox",
    "expo.dev": "expo eas",
    "apple.com": "apple appstoreconnect asc",
    "play.google.com": "googleplay",
    "reddit.com": "reddit",
    "spotify.com": "spotify",
    "youtube.com": "youtube",
    "linkedin.com": "linkedin",
    "facebook.com": "facebook",
    "instagram.com": "instagram",
    "zoom.us": "zoom",
    "twitch.tv": "twitch",
    "tailscale.com": "tailscale",
    "ngrok.com": "ngrok",
    "doppler.com": "doppler",
    "bitwarden.com": "bitwarden bws",
    "1password.com": "1password onepassword",
    "terraform.io": "terraform tfe",
    "circleci.com": "circleci",
    "buildkite.com": "buildkite",
    "snowflake.com": "snowflake",
    "databricks.com": "databricks",
    "wandb.ai": "wandb",
    "apify.com": "apify",
    "serpapi.com": "serpapi",
    "brave.com": "brave",
    "steampowered.com": "steam",
    "coinbase.com": "coinbase",
  }).flatMap(([site, words]) => words.split(" ").map((word) => [word, site] as const)),
);

const SSH_WORDS: ReadonlySet<string> = new Set(["ssh", "rsa", "ed25519", "ecdsa"]);

const words = (name: string) => name.toLowerCase().split(/[^a-z0-9]+/u);

function serviceSite(name: string) {
  const parts = words(name);
  // `hugging-face` and `open-ai` are one word in the list.
  const pairs = parts.slice(1).map((part, index) => `${parts[index]}${part}`);
  for (const word of [...pairs, ...parts]) {
    const site = SERVICE_SITES.get(word);
    if (site !== undefined) return site;
  }
  return null;
}

/** Large enough for a phone's tile at 3x. */
const ICON_PIXELS = 128;

/** A site's icon, then the one of the site it is part of: `app.example.com`, `example.com`. */
function siteIcons(website: string): ReadonlyArray<string> {
  const address = /^[a-z][a-z0-9+.-]*:\/\//iu.test(website) ? website : `https://${website}`;
  if (!URL.canParse(address)) return [];
  const icon = (host: string) =>
    themedFaviconUrlForPage(`https://${host}`, "light") ??
    faviconUrlForOrigin(`https://${host}`, ICON_PIXELS);
  const host = new URL(address).hostname;
  const own = icon(host);
  // A private machine or a bare address is part of no site.
  if (own === null || /(?:^|\.)\d+$/u.test(host)) return [];
  const parent = host.split(".").length > 2 ? icon(host.slice(host.indexOf(".") + 1)) : null;
  return parent === null ? [own] : [own, parent];
}

/**
 * Pictures for a row, best first, for a light background. Empty when only a symbol fits. Only a
 * site's name is sent to look one up, never the account.
 */
export function savedLoginImages({ kind, title, item }: SavedLogin): ReadonlyArray<string> {
  if (item?.kind === "login") return siteIcons(item.website.trim());
  if (item?.kind === "card") {
    return [
      ...(item.issuer === undefined ? [] : siteIcons(item.issuer.site)),
      ...(item.brand === null ? [] : [CARD_MARKS[item.brand]]),
    ];
  }
  const site = kind === "apiKey" ? serviceSite(title) : null;
  return site === null ? [] : siteIcons(site);
}

export type SavedLoginSymbol = "login" | "key" | "ssh" | "card" | "contact";

/** What to draw when no picture is found. */
export const savedLoginSymbol = ({ kind, title }: SavedLogin): SavedLoginSymbol =>
  kind !== "apiKey" ? kind : words(title).some((word) => SSH_WORDS.has(word)) ? "ssh" : "key";
