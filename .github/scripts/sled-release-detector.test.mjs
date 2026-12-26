import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import { SOURCES, detect, latestRelease } from "./sled-release-detector.mjs";

const [t3, openbot] = SOURCES;
const old = "v0.1.10-nightly.20261111.4544";
const current = "v0.1.10-nightly.20261112.4564";
const feed = (repository, tags) =>
  tags
    .map(
      (tag) => `<entry><link href="https://github.com/${repository}/releases/tag/${tag}"/></entry>`,
    )
    .join("");

function fixture() {
  const state = {
    nightly: { tag: old },
    openbot: { tag: "v0.96.9" },
    simslim: { tag: "v0.19.0" },
  };
  const feeds = {
    "pingdotgg/t3code": [current, old],
    "openbot-hub/openbot": ["v0.96.9"],
    "MobAI-App/simslim": ["v0.19.0"],
  };
  const notifications = [];
  const env = {
    WEBHOOK_URL: "https://example.invalid/private-delivery-token",
    RELEASES: {
      get: async (key) => state[key] ?? null,
      put: async (key, value) => {
        state[key] = JSON.parse(value);
      },
    },
  };
  const request = async (url, options) => {
    if (url === env.WEBHOOK_URL) {
      notifications.push(JSON.parse(options.body));
      return new Response(null, { status: 202 });
    }
    const repository = Object.keys(feeds).find((name) => url.includes(name));
    return new Response(feed(repository, feeds[repository]));
  };
  return { env, feeds, notifications, request, state };
}

NodeTest.test("finds the newest version despite other release kinds and reordered entries", () => {
  NodeAssert.equal(
    latestRelease(
      t3,
      feed(t3.repository, [old, "v0.1.10", current, "v0.1.11-preview.20261113.4565"]) +
        "<content>https://github.com/pingdotgg/t3code/releases/tag/v0.1.11-nightly.20261113.9999 </content>",
    ),
    current,
  );
  NodeAssert.equal(
    latestRelease(
      openbot,
      feed(openbot.repository, ["mobile-announced%2Fv1.4.19%2Fios", "v0.96.10", "v0.96.9"]),
    ),
    "v0.96.10",
  );
  NodeAssert.throws(() => latestRelease(t3, feed(t3.repository, ["v0.1.10"])), /No published/);
});

NodeTest.test("sends everything new in one notification and suppresses repeats", async () => {
  const f = fixture();
  f.feeds["openbot-hub/openbot"] = ["v0.96.10"];
  await detect(f.env, f.request);
  await detect(f.env, f.request);
  NodeAssert.deepEqual(f.notifications, [
    {
      event: "sled.outside-code.releases",
      releases: `pingdotgg/t3code ${current}, openbot-hub/openbot v0.96.10`,
    },
  ]);
  NodeAssert.equal(f.state.nightly.tag, current);
  NodeAssert.equal(f.state.openbot.tag, "v0.96.10");
});

NodeTest.test("a failed notification is sent again at the next check", async () => {
  const f = fixture();
  const failed = async (url, options) =>
    url === f.env.WEBHOOK_URL ? new Response(null, { status: 503 }) : f.request(url, options);
  await NodeAssert.rejects(detect(f.env, failed), /HTTP 503/);
  NodeAssert.deepEqual(f.state.nightly, { tag: old });
  NodeAssert.deepEqual(await detect(f.env, f.request), [current]);
});

NodeTest.test(
  "an older feed never regresses, and one broken feed does not block others",
  async () => {
    const f = fixture();
    f.feeds["openbot-hub/openbot"] = ["v0.96.8"];
    const request = async (url, options) =>
      url.includes("simslim") ? new Response(null, { status: 429 }) : f.request(url, options);
    await NodeAssert.rejects(detect(f.env, request), /simslim: Release feed returned HTTP 429/);
    NodeAssert.equal(f.state.nightly.tag, current);
    NodeAssert.equal(f.state.openbot.tag, "v0.96.9");
    NodeAssert.equal(f.notifications.length, 1);
  },
);
