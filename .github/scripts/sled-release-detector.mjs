// Tags are matched by link because feeds also carry stable, mobile and runtime releases.
export const SOURCES = [
  {
    repository: "pingdotgg/t3code",
    tag: /v?\d+\.\d+\.\d+-nightly\.\d{8}\.\d+/,
    order: /-nightly\.(\d+)\.(\d+)$/,
    state: "nightly",
  },
  {
    repository: "openbot-hub/openbot",
    tag: /v\d+\.\d+\.\d+/,
    order: /^v(\d+)\.(\d+)\.(\d+)$/,
    state: "openbot",
  },
  {
    repository: "MobAI-App/simslim",
    tag: /v\d+\.\d+\.\d+/,
    order: /^v(\d+)\.(\d+)\.(\d+)$/,
    state: "simslim",
  },
];

function newer(source, left, right) {
  const a = source.order.exec(left).slice(1).map(Number);
  const b = source.order.exec(right).slice(1).map(Number);
  const index = a.findIndex((part, position) => part !== b[position]);
  return index !== -1 && a[index] > b[index];
}

export function latestRelease(source, feed) {
  const link = new RegExp(
    `<link\\b[^>]*\\bhref="https://github\\.com/${source.repository}/releases/tag/(${source.tag.source})"`,
    "g",
  );
  const tags = [...feed.matchAll(link)].map((match) => match[1]);
  if (!tags.length) throw new Error("No published release found in the feed");
  return tags.reduce((latest, tag) => (newer(source, tag, latest) ? tag : latest));
}

async function findUpdate(source, env, request) {
  const previous = await env.RELEASES.get(source.state, "json");
  const response = await request(`https://github.com/${source.repository}/releases.atom`, {
    headers: {
      "User-Agent": "Sled-Upstream-Release-Detector",
      Accept: "application/atom+xml",
    },
  });
  if (!response.ok) throw new Error(`Release feed returned HTTP ${response.status}`);
  const tag = latestRelease(source, await response.text());
  return previous && !newer(source, tag, previous.tag) ? null : { source, tag };
}

async function notify(env, updates, request) {
  if (!env.WEBHOOK_URL) throw new Error("Release notification webhook is not configured");
  const releases = updates.map(({ source, tag }) => `${source.repository} ${tag}`).join(", ");
  // Never log the webhook URL, which contains a private delivery token.
  const delivery = await request(env.WEBHOOK_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ event: "sled.outside-code.releases", releases }),
  }).catch(() => {
    throw new Error("Release webhook transport failed");
  });
  if (!delivery.ok) throw new Error(`Release webhook returned HTTP ${delivery.status}`);
  const notifiedAt = new Date().toISOString();
  for (const { source, tag } of updates) {
    await env.RELEASES.put(source.state, JSON.stringify({ tag, notifiedAt }));
  }
}

/** Sends one notification for everything new. A broken feed never holds back the others. */
export async function detect(env, request = fetch) {
  const results = await Promise.allSettled(
    SOURCES.map((source) => findUpdate(source, env, request)),
  );
  const updates = results.flatMap(({ value }) => (value ? [value] : []));
  if (updates.length) await notify(env, updates, request);
  const failures = results.flatMap(({ reason }, index) =>
    reason ? [`${SOURCES[index].repository}: ${reason.message}`] : [],
  );
  if (failures.length) throw new Error(failures.join("; "));
  return updates.map(({ tag }) => tag);
}

export default {
  async scheduled(_controller, env) {
    console.log(JSON.stringify({ notified: await detect(env) }));
  },
  async fetch(request, env) {
    if (new URL(request.url).pathname !== "/health" || request.method !== "GET") {
      return new Response("Not found", { status: 404 });
    }
    const entries = await Promise.all(
      SOURCES.map(async ({ repository, state }) => [
        repository,
        await env.RELEASES.get(state, "json"),
      ]),
    );
    return Response.json({
      service: "sled-release-detector",
      lastNotifications: Object.fromEntries(entries),
    });
  },
};
