const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { decide, readWorkspace } = require("./ci-changes.cjs");

const workflow = fs.readFileSync(path.join(__dirname, "../workflows/ci.yml"), "utf8");
const localWorkflow = fs.readFileSync(
  path.join(__dirname, "../workflows/sled-local-jobs.yml"),
  "utf8",
);
const jobs = [...workflow.split("\njobs:\n")[1].matchAll(/^  ([a-z_]+):$/gm)]
  .map((match) => match[1])
  .filter((job) => job !== "check");
const check = workflow.split("  check:\n")[1];
const needs = check
  .match(/    needs:\s*\[([\s\S]*?)\]/)[1]
  .split(",")
  .map((job) => job.trim())
  .filter(Boolean);
const gateStep = check
  .split("      - name: Require every job to pass\n")[1]
  .split(/\n      (?:#|- name:)/)[0];
const script = gateStep.split("        run: |\n")[1].replace(/^          /gm, "");

const localJobs = [...localWorkflow.split("\njobs:\n")[1].matchAll(/^  ([a-z_]+):$/gm)]
  .map((match) => match[1])
  .filter((job) => job !== "local_check");
const localCheck = localWorkflow.split("  local_check:\n")[1];
const localNeeds = localCheck
  .match(/    needs:\s*\[([\s\S]*?)\]/)[1]
  .split(",")
  .map((job) => job.trim())
  .filter(Boolean);

const renamed = {
  local_jobs: [
    "lint",
    "typecheck",
    "build",
    "desktop_launch",
    "test",
    "test_server",
    "mobile_native",
    "remote_native",
    "test_mobile",
    "test_web",
  ],
  test_web_boot: ["test_web"],
};
function resultsFor(files) {
  const { outputs } = decide(files, readWorkspace(), false);
  const gates = Object.fromEntries(
    Object.entries(outputs).map(([key, value]) => [key, String(value)]),
  );
  return Object.fromEntries(
    jobs.map((job) => [
      job,
      {
        result:
          job === "changes" || (renamed[job] || [job]).some((gate) => gates[gate] !== "false")
            ? "success"
            : "skipped",
        ...(job === "changes" ? { outputs: gates } : {}),
      },
    ]),
  );
}
function passes(results) {
  const run = spawnSync("bash", ["-e", "-o", "pipefail", "-c", script], {
    encoding: "utf8",
    env: { ...process.env, RESULTS: JSON.stringify(results) },
  });
  assert.ifError(run.error);
  return run.status === 0;
}
test("Check depends on every CI job, including local_jobs and split test groups", () => {
  assert.deepEqual([...needs].sort(), [...jobs].sort());
  assert.match(check, /if: \$\{\{ always\(\) \}\}/);
  assert.deepEqual([...localNeeds].sort(), [...localJobs].sort());
  assert.match(localCheck, /if: \$\{\{ always\(\) \}\}/);
});
test("the real Check gate accepts full, affected and documentation-only results", () => {
  for (const files of [
    null,
    ["README.md"],
    ["apps/mobile/src/example.tsx"],
    ["apps/web/src/example.tsx"],
  ]) {
    assert.equal(passes(resultsFor(files)), true, JSON.stringify(files));
  }
});
test("the real Check gate rejects failures, cancellation and missing required work", () => {
  for (const job of jobs) {
    for (const result of ["failure", "cancelled", "skipped"]) {
      const results = resultsFor(null);
      results.changes.outputs.docs = "true";
      results.docs.result = "success";
      results[job].result = result;
      assert.equal(passes(results), false, `${job}: ${result}`);
    }
  }
});
test("missing routing output cannot authorize a skipped compiler job", () => {
  const results = resultsFor(["README.md"]);
  delete results.changes.outputs.test_mobile;
  assert.equal(passes(results), false);
});

test("only trusted main and allowlisted same-repo PR jobs use fresh local runner capacity", (t) => {
  const directory = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "sled-capacity-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const full = {
    at: 1_800_000_000,
    wsl: 4,
    mac: true,
    mac_idle: 3,
    mac_lint: true,
    spare: true,
    ios: true,
    sengi: true,
    blacksmith: true,
  };
  const select = (event, ref, capacity = full, extraEnv = {}, eventPayload = null) => {
    let eventPath = "";
    if (eventPayload) {
      eventPath = path.join(directory, `event-${Math.random().toString(36).slice(2)}.json`);
      fs.writeFileSync(eventPath, JSON.stringify(eventPayload));
    }
    const run = spawnSync("bash", [path.join(__dirname, "sled-capacity.sh")], {
      encoding: "utf8",
      env: {
        ...process.env,
        GITHUB_REPOSITORY: "SamoyedLabs/sled-code",
        GITHUB_OUTPUT: path.join(directory, "output"),
        GITHUB_EVENT_NAME: event,
        GITHUB_REF: ref,
        GITHUB_EVENT_PATH: eventPath,
        CAPACITY: JSON.stringify(capacity),
        CAPACITY_NOW: "1800000060",
        ...extraEnv,
      },
    });
    assert.equal(run.status, 0, run.stderr);
    return Object.fromEntries(
      run.stdout
        .trim()
        .split("\n")
        .map((row) => [row.slice(0, row.indexOf("=")), row.slice(row.indexOf("=") + 1)]),
    );
  };
  const main = "refs/heads/main";
  const mainPush = select("push", main);
  assert.equal(mainPush.lint, "sled-wsl-server");
  assert.equal(mainPush.build, "sled-wsl-server");
  assert.equal(mainPush.test, "sled-mac-release");
  assert.equal(mainPush.host, "sled-mac-release");
  assert.equal(mainPush.lint_mac, "sled-mac-lint");
  const runners = (matrix) => JSON.parse(matrix).map((job) => job.runner);
  assert.deepEqual(runners(mainPush.mobile), ["sled-mac-release"]);
  assert.deepEqual(new Set(runners(mainPush.web_unit)), new Set(["ubuntu-24.04"]));
  // Two of three idle Macs share the server tests and the third keeps the package tests.
  assert.deepEqual(
    JSON.parse(mainPush.server).map((job) => [job.runner, job.part]),
    [
      ["sled-mac-release", "1-8"],
      ["sled-mac-release", "9-16"],
    ],
  );
  const noServer = select("push", main, full, { RUN_TEST_SERVER: "false" });
  assert.deepEqual(runners(noServer.web_unit), ["sled-mac-release"]);
  // Whatever the capacity, every shard runs exactly once.
  const count = (pool, runner) => runners(pool.server).filter((name) => name === runner).length;
  for (const [mac_idle, wsl, sengi, expected] of [
    [3, 4, true, { macs: 2, wsl: 0, sengi: 0, hosted: 0 }],
    [2, 4, true, { macs: 1, wsl: 2, sengi: 6, hosted: 0 }],
    [1, 4, false, { macs: 0, wsl: 2, sengi: 0, hosted: 14 }],
    [0, 4, true, { macs: 0, wsl: 2, sengi: 8, hosted: 6 }],
  ]) {
    const pool = select("push", main, { ...full, mac_idle, wsl, sengi });
    assert.deepEqual(
      JSON.parse(pool.server).flatMap((job) => job.shards.split(" ").map(Number)),
      Array.from({ length: 16 }, (_, index) => index + 1),
    );
    assert.deepEqual(
      {
        macs: count(pool, "sled-mac-release"),
        wsl: count(pool, "sled-wsl-server"),
        sengi: count(pool, "sengi-basic-4-ubuntu-2404"),
        hosted: count(pool, "ubuntu-24.04"),
      },
      expected,
    );
  }
  // Native work waits for a busy Mac; tests that Linux can run do not.
  const busy = select("push", main, { ...full, mac_idle: 0 });
  assert.equal(busy.host, "sled-mac-release");
  assert.deepEqual(new Set(runners(busy.mobile)), new Set(["ubuntu-24.04"]));
  assert.deepEqual(new Set(runners(busy.web_unit)), new Set(["ubuntu-24.04"]));

  // Server-only change releases all 4 WSL runners to server shards.
  const serverOnly = select(
    "push",
    main,
    { ...full, mac_idle: 0 },
    { RUN_LINT: "false", RUN_BUILD: "false" },
  );
  assert.equal(count(serverOnly, "sled-wsl-server"), 4);

  assert.equal(select("workflow_run", main).ios, "sled-ios-27");
  assert.equal(select("workflow_run", main).mac, "sled-mac-release");
  assert.equal(select("schedule", main, { ...full, mac: false }).mac, "macos-15");
  for (const [actor, ios] of [
    ["RaajYedida", "sled-ios-27"],
    ["stranger", "xcode-27"],
  ]) {
    const dispatched = { GITHUB_ACTOR: actor, GITHUB_TRIGGERING_ACTOR: actor };
    assert.equal(select("workflow_dispatch", main, full, dispatched).ios, ios);
    assert.equal(select("workflow_dispatch", "refs/heads/other", full, dispatched).ios, "xcode-27");
  }

  // Trusted same-repo PR by allowlisted owner when SLED_LOCAL_PR_READY=true.
  const ownerPr = {
    sender: { login: "RaajYedida" },
    pull_request: {
      user: { login: "RaajYedida" },
      head: { repo: { full_name: "SamoyedLabs/sled-code" } },
      base: { repo: { full_name: "SamoyedLabs/sled-code" } },
    },
  };
  const trustedPr = select(
    "pull_request",
    "refs/pull/79/merge",
    full,
    {
      SLED_LOCAL_PR_READY: "true",
      GITHUB_ACTOR: "RaajYedida",
      GITHUB_TRIGGERING_ACTOR: "RaajYedida",
    },
    ownerPr,
  );
  assert.equal(trustedPr.lint, "sled-wsl-server");
  assert.equal(trustedPr.build, "sled-wsl-server");
  assert.equal(trustedPr.test, "sled-mac-release");
  assert.equal(trustedPr.host, "sled-mac-release");
  assert.equal(trustedPr.lint_mac, "sled-mac-lint");
  assert.equal(count(trustedPr, "sled-mac-release"), 2);

  // A pull request that could supply its own router could send itself to a local runner.
  assert.match(
    localWorkflow,
    /name: Checkout trusted router\n.*\n\s+with:\n\s+ref: \$\{\{ github\.event_name == 'pull_request' && 'main' \|\| github\.sha \}\}/,
  );

  // Fork PR, untrusted actor, or disabled SLED_LOCAL_PR_READY never touches local runners.
  const forkPr = {
    ...ownerPr,
    pull_request: {
      ...ownerPr.pull_request,
      head: { repo: { full_name: "stranger/sled-code" } },
    },
  };
  for (const [label, extraEnv, payload] of [
    [
      "fork PR",
      {
        SLED_LOCAL_PR_READY: "true",
        GITHUB_ACTOR: "RaajYedida",
        GITHUB_TRIGGERING_ACTOR: "RaajYedida",
      },
      forkPr,
    ],
    [
      "untrusted actor",
      {
        SLED_LOCAL_PR_READY: "true",
        GITHUB_ACTOR: "stranger",
        GITHUB_TRIGGERING_ACTOR: "stranger",
      },
      ownerPr,
    ],
    [
      "PR routing not enabled",
      {
        SLED_LOCAL_PR_READY: "false",
        GITHUB_ACTOR: "RaajYedida",
        GITHUB_TRIGGERING_ACTOR: "RaajYedida",
      },
      ownerPr,
    ],
  ]) {
    const pool = select("pull_request", "refs/pull/99/merge", full, extraEnv, payload);
    assert.equal(count(pool, "sled-wsl-server") + count(pool, "sled-mac-release"), 0, label);
    assert.equal(pool.lint, "blacksmith-8vcpu-ubuntu-2404", label);
    assert.equal(pool.build, "ubuntu-24.04", label);
    assert.equal(pool.test, "blacksmith-8vcpu-ubuntu-2404", label);
    assert.equal(pool.host, "blacksmith-6vcpu-macos-26", label);
    assert.equal(pool.lint_mac, "blacksmith-6vcpu-macos-27", label);
    for (const matrix of [pool.mobile, pool.web_unit]) {
      assert.deepEqual(new Set(runners(matrix)), new Set(["ubuntu-24.04"]), label);
    }
  }

  for (const [event, ref] of [
    ["workflow_dispatch", main],
    ["push", "refs/heads/other"],
  ]) {
    const pool = select(event, ref);
    assert.deepEqual(new Set(runners(pool.mobile)), new Set(["ubuntu-24.04"]));
    assert.equal(pool.host, "blacksmith-6vcpu-macos-26");
    assert.deepEqual(
      new Set(runners(pool.server)),
      new Set(["sengi-basic-4-ubuntu-2404", "ubuntu-24.04"]),
    );
  }
  for (const at of [full.at - 300, full.at + 3600]) {
    const pool = select("push", main, { ...full, at });
    assert.equal(pool.ios, "xcode-27");
    assert.equal(pool.host, "macos-15");
    assert.deepEqual(new Set(runners(pool.server)), new Set(["ubuntu-24.04"]));
  }
});
