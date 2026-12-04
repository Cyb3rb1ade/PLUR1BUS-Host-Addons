/** Optional reminder setup after the plugin installation has been verified and recorded. */
import { failureSummary } from "./openclaw-cli.mjs";

const LFM_LICENCE = "LFM Open License v1.0";
const LFM_URL = "https://huggingface.co/LiquidAI/d1-2B-GGUF/blob/4a181094d1b6addfaa3a0956f78e7ab2aa406a0c/LICENSE";
const LFM_TERMS = "Commercial use is permitted only below 10 million USD in annual revenue.";

export const REMINDER_MODELS = Object.freeze({
  "d1-2b": { label: "LiquidAI d1-2B", size: "1.1 GB", freeBytes: 1_300_000_000, licence: LFM_LICENCE, speed: "about 10 s per message, plus about 20 s for an appointment" },
  "kev-4b": { label: "Kev-4B", size: "3 GB", freeBytes: 3_200_000_000, licence: "Apache-2.0", speed: "about five times slower than d1-2B" },
});

const MENU = "A local Decision model detects reminders. If you have a TypeSafe key (TYPESAFE_API_KEY), the plugin can use Jev and you can skip local setup.\n" +
  "Times assume 6 CPU threads. The llama.cpp archive adds up to 26 MB.\n" +
  Object.values(REMINDER_MODELS).map(({ label, size, licence, speed }, i) =>
    `  [${i + 1}] ${label}${i === 0 ? " (recommended)" : ""}, ${size}, ${speed}, ${licence}`).join("\n") +
  "\n  [3] Not now\nChoose a reminder model [1/2/3, default 3]: ";

function decisionArgs(model) {
  return [
    ["status"],
    ["download", "--model", model, ...(model === "d1-2b" ? ["--accept-license"] : []), "--wait"],
    ["switch", "--mode", "local", "--model", model],
  ];
}

function outcome(report, model, status, detail, { reason, retry = false } = {}) {
  const commands = retry ? decisionArgs(model).map((args) => ["openclaw", "plur1bus", "decision", ...args].join(" ")) : undefined;
  report.set("reminderModel", { status, model: model ?? null, ...(reason ? { reason } : {}), ...(commands ? { commands } : {}) });
  report.step("reminder-model", status, detail);
  if (commands) {
    report.note('Use the "Reminder-Erkennung" card in the PLUR1BUS dashboard, or run these commands against the same OpenClaw profile and state directory.');
    if (model === "d1-2b") report.note(`Pass --accept-license only if you accept the ${LFM_LICENCE}.`);
    for (const command of commands) report.note(`  ${command}`);
  }
}

function commandFailure(response) {
  const code = response.result?.code ?? response.result?.model?.errorCode;
  return typeof code === "string" && /^[a-z][a-z_]*$/.test(code) ? code : failureSummary(response);
}

async function prepareAndSwitch({ cli, report, readStateFreeBytes }, model) {
  const finish = (status, detail, reason) => outcome(report, model, status, detail, { reason, retry: status !== "ok" });
  const { label, freeBytes } = REMINDER_MODELS[model];
  let phase = "status";
  try {
    const available = readStateFreeBytes();
    if (available === null || available < freeBytes) {
      const gb = (bytes) => `${(bytes / 1e9).toFixed(2)} GB`;
      const detail = available === null ? "free space could not be verified" : `${gb(available)} free`;
      return finish("skipped", `insufficient-disk (${detail}, need ${gb(freeBytes)} for ${label} in the OpenClaw state directory).`, "insufficient-disk");
    }

    const [status, download, activate] = decisionArgs(model);
    const probe = await cli.reminderDecision(status);
    if (probe.code !== 0 || !Array.isArray(probe.result?.models)) {
      const detail = commandFailure(probe);
      if (/unknown command|unknown (?:gateway )?method|no such command|method not found|too many arguments/i.test(detail)) {
        return finish("skipped", `Decision commands require plugin 7.21.22 or newer in the running Gateway. Update the plugin or restart the Gateway to load the installed version (${detail}).`, "decision-unavailable");
      }
      const gateway = await cli.gatewayStatus();
      if (!gateway.running) {
        return finish("skipped", `The OpenClaw Gateway is stopped (${gateway.detail}). Start it with \`openclaw gateway restart\`.`, "gateway-unavailable");
      }
      return finish("skipped", `Decision status failed (${detail}). Check that the Gateway is running, loads plugin 7.21.22 or newer and permits operator.read.`, "status-failed");
    }
    if (probe.result.supported === false || !probe.result.models.some(({ id }) => id === model)) {
      return finish("skipped", `${label} is unavailable on the running Gateway. Check the plugin version and supported targets.`, "model-unavailable");
    }
    if (probe.result.writable === false) {
      return finish("skipped", "The running Gateway cannot apply reminder settings. Check its configuration and restart it if needed.", "decision-readonly");
    }

    phase = "download";
    report.note(`Preparing ${label} through the OpenClaw Gateway. Waiting for the model download and validation.`);
    const downloaded = await cli.reminderDecision(download);
    if (downloaded.code !== 0 || downloaded.result?.ok !== true) {
      return finish("failed", `Reminder model download failed (${commandFailure(downloaded)}).`, "download-failed");
    }

    phase = "switch";
    const switched = await cli.reminderDecision(activate);
    if (switched.code !== 0 || switched.result?.ok !== true) {
      return finish("failed", `Could not switch reminder detection to ${label} (${commandFailure(switched)}).`, "switch-failed");
    }
    return finish("ok", `${label} is prepared and selected for local reminder detection.`);
  } catch (err) {
    return finish("failed", `Reminder model ${phase} failed (${failureSummary(String(err?.message ?? err))}).`, `${phase}-failed`);
  }
}

export async function runReminderModel(ctx, { offer = false } = {}) {
  const { env, flags, isTTY, prompt, report } = ctx;
  let model = flags["reminder-model"];
  if (!offer && model === undefined) return;

  const interactive = isTTY && !flags["non-interactive"];
  const accepted = flags["accept-lfm-licence"] || env.PLUR1BUS_ACCEPT_LFM_LICENSE === "1";
  if (model === "none" || (!interactive && model === undefined)) {
    return outcome(report, null, "skipped", "No reminder model requested.", { reason: "not-requested" });
  }
  if (model === undefined && env.TYPESAFE_API_KEY?.trim()) {
    return outcome(report, null, "skipped", "A TypeSafe key is available in the installer's environment for Jev.", { reason: "typesafe-key-present" });
  }
  if (flags["dry-run"]) {
    const detail = model === undefined
      ? "Offer a local reminder model after verifying the plugin."
      : `Check disk space and Decision status, then download and switch to ${REMINDER_MODELS[model].label}.`;
    return outcome(report, model, "planned", detail + (model === "d1-2b" && !accepted ? " Requires LFM licence acceptance." : ""));
  }

  let licenceAccepted = accepted;
  try {
    if (model === undefined) {
      const choice = String((await prompt(MENU)) ?? "").trim().toLowerCase();
      if (choice === "1" || choice === "d1-2b") model = "d1-2b";
      else if (choice === "2" || choice === "kev-4b") model = "kev-4b";
      else return outcome(report, null, "skipped", "No reminder model selected.", { reason: "not-requested" });
    }
    if (model === "d1-2b" && interactive && !accepted) {
      const answer = await prompt(`${REMINDER_MODELS[model].label} uses the ${LFM_LICENCE}. ${LFM_TERMS}\n${LFM_URL}\nAccept this licence? [y/N] `);
      licenceAccepted = /^\s*(y|yes|j|ja)\s*$/i.test(String(answer ?? ""));
    }
  } catch {
    return outcome(report, model, "skipped", "The reminder model prompt closed before a choice or consent was recorded.", { reason: "prompt-unavailable", retry: model !== undefined });
  }
  if (model === "d1-2b" && !licenceAccepted) {
    const detail = interactive ? "LFM licence was declined." : "d1-2B requires --accept-lfm-licence or PLUR1BUS_ACCEPT_LFM_LICENSE=1.";
    return outcome(report, model, "skipped", detail, { reason: interactive ? "licence-declined" : "licence-required", retry: true });
  }
  return prepareAndSwitch(ctx, model);
}
