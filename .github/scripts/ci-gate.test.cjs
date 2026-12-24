const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { decide, readWorkspace } = require("./ci-changes.cjs");

const workflow = fs.readFileSync(path.join(__dirname, "../workflows/ci.yml"), "utf8");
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
const renamed = {
  build: ["build", "typecheck"],
  mobile_native_static_analysis: ["mobile_native"],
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
test("Check depends on every CI job, including every split test group", () => {
  assert.deepEqual([...needs].sort(), [...jobs].sort());
  assert.match(check, /if: \$\{\{ always\(\) \}\}/);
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

test("only trusted main jobs use fresh local runner capacity", (t) => {
  const directory = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "sled-capacity-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const full = {
    at: 1_800_000_000,
    wsl: 4,
    mac: true,
    spare: true,
    ios: true,
    sengi: true,
    blacksmith: true,
  };
  const select = (event, ref, capacity = full) => {
    const run = spawnSync("bash", [path.join(__dirname, "sled-capacity.sh")], {
      encoding: "utf8",
      env: {
        ...process.env,
        GITHUB_REPOSITORY: "SamoyedLabs/sled-code",
        GITHUB_OUTPUT: path.join(directory, "output"),
        GITHUB_EVENT_NAME: event,
        GITHUB_REF: ref,
        CAPACITY: JSON.stringify(capacity),
        CAPACITY_NOW: "1800000060",
      },
    });
    assert.equal(run.status, 0, run.stderr);
    return Object.fromEntries(
      run.stdout
        .trim()
        .split("\n")
        .map((row) => row.split("=")),
    );
  };
  const main = "refs/heads/main";
  assert.equal(select("push", main).wsl, "4");
  assert.equal(select("push", main).host, "sled-mac-release");
  assert.equal(select("workflow_run", main).ios, "sled-ios-27");
  assert.equal(select("workflow_run", main).mac, "sled-mac-release");
  assert.equal(select("schedule", main, { ...full, mac: false }).mac, "macos-15");
  for (const [event, ref] of [
    ["pull_request", "refs/pull/1/merge"],
    ["workflow_dispatch", main],
    ["push", "refs/heads/other"],
  ]) {
    const pool = select(event, ref);
    assert.equal(pool.wsl, "0");
    assert.equal(pool.mobile, "ubuntu-24.04");
    assert.equal(pool.host, "blacksmith-6vcpu-macos-26");
    assert.equal(pool.server, "sengi-basic-4-ubuntu-2404");
  }
  for (const at of [full.at - 300, full.at + 3600]) {
    const pool = select("push", main, { ...full, at });
    assert.equal(pool.wsl, "0");
    assert.equal(pool.ios, "xcode-27");
    assert.equal(pool.host, "macos-15");
    assert.equal(pool.server, "ubuntu-24.04");
  }
});
