// Exercise the real installer with the sandbox's OpenClaw and Node shims.
import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import { readState } from "../scripts/dist/installer/state.mjs";
import { createInstallerSandbox, makeTestFeed, mutatingCalls, runSandboxInstaller } from "./helpers/installer-sandbox.js";
import { makeTempDir } from "./helpers/temp-dir.js";

const VERSION = "7.21.22";
const STATUS = ["plur1bus", "decision", "status"];
const download = (model) => ["plur1bus", "decision", "download", "--model", model,
  ...(model === "d1-2b" ? ["--accept-license"] : []), "--wait"];
const activate = (model) => ["plur1bus", "decision", "switch", "--mode", "local", "--model", model];
const decisionCalls = (sb) => sb.openclawCalls().filter(([root, command]) => root === "plur1bus" && command === "decision");

function sandbox(opts = {}) {
  const { scenario, ...rest } = opts;
  return createInstallerSandbox({ feed: makeTestFeed({ version: VERSION }), ...rest, scenario: { gatewayRunning: true, ...scenario } });
}

async function run(sb, args = [], opts) {
  const r = await runSandboxInstaller(sb, ["--model", "e5", "--json", ...args], opts);
  assert.equal(r.code, 0, r.out);
  const doc = JSON.parse(r.stdout);
  assert.equal(doc.schema, "plur1bus.plugin-installer/1");
  assert.equal(doc.ok, true);
  return { ...r, doc, reminder: doc.reminderModel };
}

it("lists reminder model options in help and rejects an unknown model before touching OpenClaw", async () => {
  const sb = sandbox();
  const help = await runSandboxInstaller(sb, ["--help"]);
  assert.match(help.stdout, /--reminder-model\s+d1-2b\|kev-4b\|none/);
  assert.match(help.stdout, /--accept-lfm-licence.*PLUR1BUS_ACCEPT_LFM_LICENSE=1/);
  const bad = await runSandboxInstaller(sb, ["--reminder-model", "toString"]);
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /unknown --reminder-model/);
  assert.deepEqual(sb.openclawCalls(), []);
});

it("downloads and switches only after the verified installation is committed", async () => {
  const sb = sandbox({ root: makeTempDir("plur1bus reminder Jürgen "), profile: "test" });
  const r = await run(sb, ["--non-interactive", "--reminder-model", "d1-2b", "--accept-lfm-licence"]);
  assert.deepEqual(r.reminder, { status: "ok", model: "d1-2b" });
  assert.deepEqual(decisionCalls(sb), [STATUS, download("d1-2b"), activate("d1-2b")]);
  const calls = sb.openclawCalls();
  assert.ok(calls.findIndex((a) => a[1] === "selftest") < calls.findIndex((a) => a[1] === "decision"));
  assert.equal(readState(sb.stateDir).installedVersion, VERSION);
  assert.equal(readState(sb.stateDir).inProgress, undefined);
  assert.match(r.stderr, /\[ok\] reminder-model/);
});

it("accepts the LFM environment flag but skips a request missing explicit acceptance", async () => {
  const flags = ["--non-interactive", "--reminder-model", "d1-2b", "--yes"];
  const refused = sandbox();
  const r = await run(refused, flags);
  assert.equal(r.reminder.status, "skipped");
  assert.equal(r.reminder.reason, "licence-required");
  assert.match(r.stderr, /--accept-lfm-licence/);
  assert.match(r.stderr, /Reminder-Erkennung/);
  assert.deepEqual(r.reminder.commands, [STATUS, download("d1-2b"), activate("d1-2b")].map((a) => ["openclaw", ...a].join(" ")));
  assert.deepEqual(decisionCalls(refused), []);
  assert.equal(refused.shimState().installed, true);

  const accepted = sandbox({ extraEnv: { PLUR1BUS_ACCEPT_LFM_LICENSE: "1" } });
  assert.equal((await run(accepted, flags)).reminder.status, "ok");
  assert.deepEqual(decisionCalls(accepted), [STATUS, download("d1-2b"), activate("d1-2b")]);
});

it("offers both interactive models and allows accepting or declining d1-2B", async () => {
  for (const [answers, model, expected] of [
    [["1", "ja"], "d1-2b", "ok"], [["1", "n"], "d1-2b", "skipped"],
    [["2"], "kev-4b", "ok"], [[""], null, "skipped"],
  ]) {
    const sb = sandbox();
    const questions = [];
    const r = await run(sb, [], { isTTY: true, prompt: async (question) => {
      questions.push(question);
      assert.equal(readState(sb.stateDir).installedVersion, VERSION);
      return answers.shift();
    } });
    assert.equal(r.reminder.status, expected);
    assert.equal(r.reminder.model, model);
    assert.match(questions[0], /TypeSafe/);
    assert.match(questions[0], /d1-2B.*1\.1 GB.*LFM Open License v1\.0/);
    assert.match(questions[0], /Kev-4B.*3 GB.*Apache-2\.0/);
    assert.match(questions[0], /Not now/);
    assert.equal(questions.length, model === "d1-2b" ? 2 : 1);
    if (model === "d1-2b") assert.match(questions[1], /10 million USD.*\[y\/N\]/s);
    assert.deepEqual(decisionCalls(sb), expected === "ok" ? [STATUS, download(model), activate(model)] : []);
  }
});

it("does not offer or download a model in unattended runs, for 'none', or with a TypeSafe key and no model choice", async () => {
  for (const [args, env, isTTY] of [
    [["--non-interactive"], {}, true], [["--reminder-model", "none"], {}, true], [[], { TYPESAFE_API_KEY: "TEST-ONLY-KEY" }, true],
  ]) {
    const sb = sandbox({ extraEnv: env });
    const r = await run(sb, args, { isTTY });
    assert.equal(r.reminder.status, "skipped");
    assert.deepEqual(decisionCalls(sb), []);
    assert.doesNotMatch(r.out, /TEST-ONLY-KEY/);
  }
});

it("reports an unsupported decision command, a stopped Gateway and failed operations without rolling back", async () => {
  for (const [scenario, status, reason, calls] of [
    [{ decisionUnavailable: true }, "skipped", "decision-unavailable", [STATUS]],
    [{ gatewayRunning: false }, "skipped", "gateway-unavailable", [STATUS]],
    [{ decisionDownloadFails: true }, "failed", "download-failed", [STATUS, download("kev-4b")]],
    [{ decisionSwitchFails: true }, "failed", "switch-failed", [STATUS, download("kev-4b"), activate("kev-4b")]],
  ]) {
    const sb = sandbox({ scenario });
    const r = await run(sb, ["--non-interactive", "--reminder-model", "kev-4b"]);
    assert.equal(r.reminder.status, status);
    assert.equal(r.reminder.reason, reason);
    assert.match(r.stderr, /Reminder-Erkennung/);
    assert.deepEqual(r.reminder.commands, [STATUS, download("kev-4b"), activate("kev-4b")].map((a) => ["openclaw", ...a].join(" ")));
    assert.deepEqual(decisionCalls(sb), calls);
    assert.equal(sb.shimState().installed, true);
    assert.ok(!mutatingCalls(sb.openclawCalls()).some((a) => a[1] === "uninstall"));
  }
});

it("checks the state directory again after installation and skips a model that cannot fit", async () => {
  const root = makeTempDir("plur1bus reminder Jürgen ");
  const sb = sandbox({ root, profile: "test" });
  const stateDir = join(root, "home", ".openclaw-test");
  for (const [model, freeBytes] of [["d1-2b", 1_299_999_999], ["kev-4b", 3_199_999_999]]) {
    const isolated = model === "d1-2b" ? sb : sandbox({ extraEnv: { PLUR1BUS_PLUGIN_TEST_FREE_BYTES: String(freeBytes) } });
    const seen = [];
    const r = await run(isolated, ["--non-interactive", "--reminder-model", model, "--accept-lfm-licence"], {
      statfs: (path) => {
        seen.push(path);
        return { bavail: isolated.shimState().installed ? freeBytes : 4_000_000_000, bsize: 1 };
      },
    });
    if (isolated === sb) assert.deepEqual(seen, [stateDir, stateDir]);
    assert.equal(r.reminder.reason, "insufficient-disk");
    assert.deepEqual(decisionCalls(isolated), []);
    assert.match(r.stderr, /insufficient-disk/);
    assert.equal(isolated.shimState().installed, true);
  }
});

it("dry-run reports the planned step without calling decision or changing OpenClaw", async () => {
  const sb = sandbox();
  const r = await run(sb, ["--non-interactive", "--dry-run", "--reminder-model", "d1-2b", "--accept-lfm-licence"]);
  assert.equal(r.reminder.status, "planned");
  assert.equal(r.reminder.model, "d1-2b");
  assert.match(r.stderr, /\[plan\] reminder-model/);
  assert.deepEqual(decisionCalls(sb), []);
  assert.deepEqual(mutatingCalls(sb.openclawCalls()), []);
  assert.equal(readState(sb.stateDir), null);
});

it("on an update or up-to-date install only an explicit model request runs the optional step", async () => {
  const sb = sandbox({ scenario: { installed: true, installedSource: "clawhub", installedVersion: VERSION } });
  await run(sb, ["--update", "--yes"], { isTTY: true });
  assert.deepEqual(decisionCalls(sb), []);
  const planned = await run(sb, ["--update", "--dry-run", "--reminder-model", "kev-4b"]);
  assert.equal(planned.reminder.status, "planned");
  assert.deepEqual(decisionCalls(sb), []);
  const applied = await run(sb, ["--update", "--reminder-model", "kev-4b"]);
  assert.equal(applied.reminder.status, "ok");
  assert.deepEqual(decisionCalls(sb), [STATUS, download("kev-4b"), activate("kev-4b")]);
  assert.deepEqual(mutatingCalls(sb.openclawCalls()), []);
});

it("runs the explicit model step after verifying a real update through the shims", async () => {
  const sb = sandbox({ feed: makeTestFeed({ versions: [VERSION, "7.16.11"] }),
    scenario: { installed: true, installedSource: "clawhub", installedVersion: "7.16.11" } });
  const r = await run(sb, ["--update", "--yes", "--non-interactive", "--reminder-model", "kev-4b"]);
  assert.equal(r.reminder.status, "ok");
  assert.deepEqual(decisionCalls(sb), [STATUS, download("kev-4b"), activate("kev-4b")]);
  const calls = sb.openclawCalls();
  assert.ok(calls.findIndex((a) => a[1] === "selftest") < calls.findIndex((a) => a[1] === "decision"));
  assert.equal(readState(sb.stateDir).installedVersion, VERSION);
});

it("does not prepare a model when plugin verification fails or when targeting Hermes", async () => {
  const sb = sandbox({ extraEnv: { PLUR1BUS_SELFTEST_FORCE_FAIL: "1" } });
  const bad = await runSandboxInstaller(sb, ["--reminder-model", "kev-4b", "--non-interactive", "--json"]);
  assert.equal(bad.code, 1);
  assert.equal(JSON.parse(bad.stdout).reminderModel, undefined);
  assert.deepEqual(decisionCalls(sb), []);

  const hermes = sandbox();
  const foreign = await runSandboxInstaller(hermes, ["--host", "hermes", "--reminder-model", "kev-4b"]);
  assert.equal(foreign.code, 1);
  assert.match(foreign.stderr, /--reminder-model does not apply to --host hermes/);
  assert.deepEqual(hermes.openclawCalls(), []);
});
