# Distribution and installation (HM1, HM2)

How the PLUR1BUS memory plugin (`@cyb3rb1ade/plur1bus-memory`, plugin id
`memory-lancedb-namespaced`) reaches an OpenClaw host, and the PLUR1BUS memory
provider a Hermes host ([Hermes host mode](#hermes-host-mode-hm2)): the one-line installers,
what they do, every flag and exit code, the signed feed, update, rollback,
uninstall, adoption of an rsync deploy, the licence gate and the selftest.
Every command and flag below matches the installer's `--help`
(`plur1bus-plugin-installer.mjs --help`, source `scripts/dist/installer/main.mjs`).

Release owners: the per-release steps are in
[`release-checklist.md`](release-checklist.md#distribution-hm1).
The OpenClaw behaviour the installer relies on is recorded in
[`distribution/openclaw-cli-facts.md`](distribution/openclaw-cli-facts.md).

## Contents

1. [Targets](#targets)
2. [The one-liners](#the-one-liners)
3. [What the installer does](#what-the-installer-does)
4. [Flags](#flags)
5. [Exit codes](#exit-codes)
6. [Environment variables](#environment-variables)
7. [The feed and its signature](#the-feed-and-its-signature)
8. [Update, rollback and resume](#update-rollback-and-resume)
9. [Uninstall and purge](#uninstall-and-purge)
10. [Adopting an rsync deploy (legacy)](#adopting-an-rsync-deploy-legacy)
11. [The licence gate](#the-licence-gate-and-embedding-model-selection)
12. [Local reminder detection](#local-reminder-detection)
13. [The selftest](#the-selftest)
14. [Privacy: what is read, written and snapshotted](#privacy-what-is-read-written-and-snapshotted)
15. [Hermes host mode (HM2)](#hermes-host-mode-hm2)

## Targets

Five targets only. Anything else (musl/Alpine, darwin-x64, 32-bit, glibc older
than 2.27) is refused with exit 3 `unsupported-target` before any change. An
x64 Node running under Rosetta on Apple silicon counts as darwin-x64; the
refusal says so and asks for the native arm64 Node.

| Target | Host | Script |
|---|---|---|
| `linux-x64`, `linux-arm64` (glibc >= 2.27) | native | `install-plugin.sh` |
| `darwin-arm64` | native | `install-plugin.sh` |
| `win-x64`, `win-arm64` | native, **beta** | `install-plugin.ps1` |
| Windows with WSL2 | Linux inside the distro | `install-plugin.ps1 -Target wsl:<distro>` delegates to `install-plugin.sh` in that distro |

Hosts: OpenClaw (default) and, Hermes with `--host hermes`
([Hermes host mode](#hermes-host-mode-hm2)).

Windows native support prints "Windows native support is in beta" while the
signed feed carries `hosts.openclaw.windowsNativeBeta: true`. The owner clears
that flag by re-signing the feed; no client release is needed.

Requirements the installer checks: OpenClaw `2026.8.1` or newer (the tarball's
`openclaw.compat.minGatewayVersion`, re-checked by OpenClaw itself), the Node
that OpenClaw runs on within `>=24.16.0 <25 || >=26.1.0`, and about 1.5 GiB
free under the state directory (the plugin's dependency tree plus one
embedding model).

## The one-liners

Linux and macOS:

```sh
curl -fsSL https://plur1bus.app/install-plugin.sh | sh -s -- [installer flags]
```

Windows (Windows PowerShell 5.1 or PowerShell 7, no administrator rights):

```powershell
$s = (Invoke-WebRequest -UseBasicParsing https://plur1bus.app/install-plugin.ps1).Content; if ($s -is [byte[]]) { $s = [Text.Encoding]::UTF8.GetString($s) }; & ([scriptblock]::Create($s.TrimStart([char]0xFEFF))) [-Target native|wsl:<distro>] [-ProbeWsl] [installer flags]
```

The text-safe form matters: under PowerShell 7, `.Content` (and `irm`) returns
a byte array when the host does not serve the script as `text/*`, and
`[scriptblock]::Create` would then get the byte values. Decoding as UTF-8 and
trimming a BOM works on Windows PowerShell 5.1 and PowerShell 7 alike (the same
form as the harness `docs/manual-release.md` §6.4).

The `.ps1` looks for OpenClaw natively (`openclaw.cmd` / `openclaw` on `PATH`)
and inside the WSL distros (`wsl.exe -l -q`; running ones from
`wsl.exe -l -q --running`, so detection does not depend on the language of
Windows). A running distro is probed for `openclaw` directly; a **stopped**
distro is started for the probe only with `-ProbeWsl` or an interactive yes.
Several candidates and no `-Target`: an interactive choice, or exit 2 listing
them. `-Target wsl:<distro>` pipes the feed's `bootstrap.sh` (checked against
its SHA-256 from the signed feed) into the distro with the resolved version,
and the distro's own run verifies the feed again; `--offline <path>` is
translated with `wslpath -a`.

The bootstraps are thin. Each one:

1. finds `openclaw` and checks `node --version` against the plugin's engines
   range. On Linux and macOS, if `node` on `PATH` is missing or incompatible,
   it reads the wrapper's literal Node path or looks for `tools/node/bin/node`
   under the OpenClaw install prefix, following symlinks to the wrapper;
2. downloads `{channel}.json` and `{channel}.json.minisig` into a private temp
   dir and **verifies the signature first**, with the minisign verifier
   (`scripts/dist/minisign.mjs`) inlined at release time and run by that Node;
3. downloads the bundled installer that the feed names and checks its SHA-256;
4. runs `node plur1bus-plugin-installer.mjs --feed-file <verified feed> [flags]`
   **as a child process** (it does not `exec` into it), gives it the terminal
   for its questions when there is one, removes the temp dir on exit, and
   returns the installer's exit code.

Bootstrap-only exit codes: 1 for a bad or missing signature, a checksum
mismatch, a channel mismatch or a download failure (nothing downloaded beyond
the feed, nothing changed), 3 for `openclaw-not-found`, `node-not-found` and
`unsupported-target`, 2 for several Windows candidates without `-Target`.
Neither script uses `sudo` or writes outside its temp dir; the `.ps1` is
unsigned (Authenticode pending) and the bootstraps are hosted at
`https://plur1bus.app/` beside the harness installers.

Details worth knowing: the installer's SHA-256 check happens after its
download but before it runs, so a mismatch runs nothing; both bootstraps
download over https only, redirects included (`curl --proto-redir '=https'`;
the `.ps1` checks the final URL and fails on anything but https); without
`curl` and `wget` the shell script exits 3; the WSL delegation of the `.ps1` needs a Node
(`node.exe`) on the Windows side, because the feed signature is verified there
before anything is handed to the distro.

Channel: `PLUR1BUS_PLUGIN_CHANNEL=beta` selects `beta.json` and the beta key;
the default is `stable`.

## What the installer does

`install` (a fresh install), in this order. Failures while installing or verifying
the plugin roll back and exit 1 (4 if the rollback itself fails).

1. **Feed.** Loads the feed. With `--feed-file` (what the bootstraps pass) the
   signature was verified by the bootstrap; run directly, the installer
   verifies `<feed>.minisig` with the channel key rendered into the release
   bundle. Picks the release (`--version`, default the feed's `latest`).
2. **Source.** Default: `clawhub:@cyb3rb1ade/plur1bus-memory@<v>` when the
   feed release carries `clawpackDigest`; **otherwise the feed's GitHub Release
   tarball**, downloaded by the installer, capped at 200 MB and installed only
   after its SHA-256 matched the signed feed (`npm-pack:<file> --force
   --accept-capabilities`). `--source clawhub` without a digest refuses
   (exit 3 `clawpack-digest-missing`) instead of installing something that
   cannot be verified. `--source npm` uses `npm:@cyb3rb1ade/plur1bus-memory@<v>
   --pin`. `--offline <tgz>` verifies a local tarball against the feed and
   installs it like the tarball source.
3. **Detect.** `openclaw --version` on `PATH`, the Node OpenClaw runs on, and
   the state directory exactly as OpenClaw resolves it: `OPENCLAW_STATE_DIR`,
   else `<home>/.openclaw-<profile>` for `OPENCLAW_PROFILE`, else
   `<home>/.openclaw`, else a legacy `<home>/.clawdbot` when only that exists;
   `<home>` is `OPENCLAW_HOME`, `HOME`, `USERPROFILE`. `--state-dir` and
   `--profile` set the matching environment variables for OpenClaw. Paths with
   spaces and non-ASCII characters are supported.
4. **Compatibility**, read-only. Every fatal finding is printed together and
   the run exits 3 with nothing changed: `unsupported-target`,
   `openclaw-too-old`, `node-unsupported`, `insufficient-disk`,
   `config-readonly` (`OPENCLAW_CONFIG_READONLY=1` or `OPENCLAW_NIX_MODE=1`;
   the installer checks these itself, OpenClaw 2026.8.1 does not),
   `config-invalid` (`openclaw config validate` failed: run
   `openclaw doctor --fix`), `store-inside-harness-home` (the configured store
   lies inside a PLUR1BUS harness home; one engine per store). A harness home
   elsewhere only prints a notice.
5. **Interrupted run?** A state file with an unfinished operation is handled
   first, see [resume](#update-rollback-and-resume).
6. **Existing install?** Detected through `openclaw plugins inspect
   memory-lancedb-namespaced --json` (the install record), never by parsing the
   install message. A tracked install switches to the update path. A directory
   at `<state>/extensions/memory-lancedb-namespaced` without an install record
   is an rsync deploy: exit 2 `legacy-deploy`, naming `--adopt-legacy`.
   `install` never overwrites an existing install.
7. **Licence gate**, before any change, see [below](#the-licence-gate-and-embedding-model-selection).
8. **Install.** `openclaw plugins install <locator> [--pin | --force
   --accept-capabilities]`. Tarball and offline sources are installed from a
   verified copy kept at `<stateDir>/plur1bus-installer/artefacts/<version>.tgz`
   (the current and the previous version are kept, older ones deleted), so the
   path OpenClaw records outlives the run and a rollback or `--offline` update
   can find it.
9. **Config**, only through `openclaw config set` and only these keys:
   `plugins.slots.memory` (set to the plugin; the previous value is kept in the
   installer state and restored on uninstall if it was not `memory-core`),
   `plugins.entries.memory-lancedb-namespaced.config.modelPreparation.profile`
   and `.acceptNonCommercialLicense`, `.embedding.provider` (`local-transformers`)
   and `.embedding.model` (only when no embedding provider is configured; an
   existing choice is never changed), and
   `plugins.entries.memory-lancedb-namespaced.hooks.allowConversationAccess`.
   The last one is set to `true` on a **fresh install and an adoption only**;
   the summary calls it "conversation access for capture and recall", because
   the plugin cannot capture or recall without it. An update never sets it, and
   a value a person set to `false` stays `false`. If OpenClaw recorded the
   plugin disabled (its config was absent), the installer enables it.
10. **Feature crons.** Only with a Gateway that `openclaw gateway status --json`
    confirms as running: `node <pluginDir>/scripts/setup-feature-crons.mjs
    --json` (the step `--ignore-scripts` skipped); warnings are reported, never
    fatal. Otherwise the step is skipped and the plugin provisions its jobs on
    the next Gateway start.
11. **Verify.** (a) `plugins inspect --runtime --json`: status `loaded`,
    `imported`, no `sdk-incompatible` diagnostic. (b) Integrity: the install
    record's version equals the release; a ClawHub install's
    `clawpackSha256` equals the feed's `clawpackDigest`, any other source's npm
    integrity equals the feed's tarball integrity. (c) `openclaw plur1bus
    selftest --json` ([below](#the-selftest)). (d) The embedding model: present
    or downloaded is ok; missing is a warning (it downloads on first use, or
    pass `--download-models`).
12. **Rollback on failure.** Restores the previous values of the config keys it
    wrote (keys that had no previous value stay set and are listed, there is no
    `config unset` route), runs `openclaw plugins uninstall
    memory-lancedb-namespaced --force`, restores the previous memory slot. If
    that fails the report prints the exact commands to run and the exit code
    is 4.
13. **Local reminder detection.** Once installation and verification succeed,
    the installer can prepare an optional Decision model through the running
    Gateway. See [Local reminder detection](#local-reminder-detection).

With `--dry-run` the run stops after the checks and prints the plan (`plan`
lines); it changes nothing. With `--json` one `plur1bus.plugin-installer/1`
document goes to stdout and the human lines to stderr. See the [report schema](../scripts/dist/plugin-installer.schema.json).

Restart the Gateway afterwards (`openclaw gateway restart`); with a running
Gateway, OpenClaw applies the install live.

## Flags

| Flag | Meaning |
|---|---|
| `--host openclaw\|hermes` | Host to install into. Default `openclaw`; `hermes`: see [Hermes host mode](#hermes-host-mode-hm2). |
| `--version <v>` | Plugin version. Default: the feed's `latest`. |
| `--source clawhub\|npm` | Install source, see step 2. |
| `--offline <tgz>` | Install a local tarball after its SHA-256 matched the feed. |
| `--feed <url>` | Signed plugin feed. Default `https://updates.plur1bus.app/plugin/stable.json`. Works only when you run the installer bundle directly; the bootstraps always pass `--feed-file`, so through the one-liner use `PLUR1BUS_PLUGIN_FEED`. |
| `--feed-file <path>` | A feed the bootstrap already verified. Exclusive with `--feed`. |
| `--model <name>` | Local embedding model: `gemma2` (EmbeddingGemma 2, recommended, Apache-2.0), `e5` (Multilingual E5 Small, MIT), or `jina` (Jina v5 Nano, CC BY-NC 4.0). |
| `--accept-nc-licence` | Accept CC BY-NC 4.0 for Jina v5 Text Nano ([licence gate](#the-licence-gate-and-embedding-model-selection)). |
| `--reminder-model d1-2b\|kev-4b\|none` | Prepare and activate a local model for reminder detection on OpenClaw. `none` skips the step. |
| `--accept-lfm-licence` | Accept LFM Open License v1.0 for the d1-2B reminder model. |
| `--non-interactive` | Never prompt. The embedding licence defaults to E5-small unless `--model` is given. Reminder setup requires `--reminder-model`. |
| `--download-models` | Let the selftest download the embedding model. |
| `--update` | Update a tracked install (snapshot first, automatic rollback). |
| `--uninstall [--purge]` | Uninstall; `--purge` also deletes the store, the snapshots and the model cache. |
| `--yes-delete-memories` | With `--purge`: confirm the deletion without the two prompts. |
| `--adopt-legacy` | Adopt a deploy OpenClaw does not track (rsync install). |
| `--rollback` | Undo an interrupted update or adoption instead of finishing it. |
| `--yes` | Assume yes where a confirmation is optional (update: Now). |
| `--dry-run` | Check and print the plan, change nothing. |
| `--json` | One `plur1bus.plugin-installer/1` document on stdout. |
| `--verbose`, `--debug` | When `openclaw`, `hermes` or `plur1bus` fails, print its full error text (default: the exit code and a short excerpt, see [Privacy](#privacy-what-is-read-written-and-snapshotted)). URLs stay redacted. |
| `--state-dir <dir>` | OpenClaw state dir (sets `OPENCLAW_STATE_DIR` for OpenClaw). |
| `--profile <name>` | OpenClaw profile (sets `OPENCLAW_PROFILE` for OpenClaw). |
| `--lang de\|en` | Release-notes language. Default from `LANG`, else `en`. |
| `-h`, `--help` | Usage. |

`--update`, `--uninstall` and `--adopt-legacy` are mutually exclusive; `--purge`
needs `--uninstall`; `--yes-delete-memories` needs `--purge`. `-Target` and
`-ProbeWsl` belong to the `.ps1` bootstrap only.

## Exit codes

Identical for the bootstraps and the installer.

| Code | Meaning |
|---|---|
| 0 | Done (or a dry run that found nothing wrong). |
| 1 | Failed and rolled back, or nothing changed. |
| 2 | A choice is needed: several WSL candidates, a legacy deploy, an interrupted run that this mode may not continue, or a prompt without a terminal. |
| 3 | Incompatible host or environment (the findings above, `openclaw-not-found`, `node-not-found`, `unsupported-target`, `legacy-deploy-guard`, `unsafe-purge-path`, `clawpack-digest-missing`; for Hermes see [Hermes host mode](#hermes-host-mode-hm2)). Nothing was changed. |
| 4 | Verification failed **and** the rollback failed, or the Gateway blocked a needed store restore (the store had changed) without a terminal to ask. The report prints the manual steps. |

## Environment variables

| Variable | Effect |
|---|---|
| `PLUR1BUS_PLUGIN_CHANNEL` | Bootstraps: release channel `^[a-z0-9-]+$`, default `stable`. |
| `PLUR1BUS_PLUGIN_FEED` | Bootstraps: feed URL, `{channel}` is replaced, **https only**. A supported mirror override that needs no test flag, because the feed signature is still verified with the key built into the script. The `.ps1` forwards it into a WSL distro. The installer bundle run directly honours it too when `--feed` is not given (use it instead of `--feed` for a mirror URL that carries a token: argv is visible in `ps`). |
| `PLUR1BUS_ACCEPT_NONCOMMERCIAL_LICENSE=1` | Same as `--accept-nc-licence`. |
| `PLUR1BUS_ACCEPT_LFM_LICENSE=1` | Same as `--accept-lfm-licence`. Passed into the selected WSL distro by the PowerShell bootstrap. |
| `OPENCLAW_STATE_DIR`, `OPENCLAW_PROFILE`, `OPENCLAW_HOME`, `OPENCLAW_CONFIG_READONLY`, `OPENCLAW_NIX_MODE` | OpenClaw's own, honoured as OpenClaw honours them. |

**Test seams**, honoured only with `PLUR1BUS_PLUGIN_INSTALLER_TEST=1` and
ignored otherwise. They exist for the test suites and `plugin-dist.yml` and
are not a supported way to install:

| Seam | Effect |
|---|---|
| `PLUR1BUS_PLUGIN_INSTALLER_TEST` | Enables the seams below and permits `file://` feeds and downloads. |
| `PLUR1BUS_PLUGIN_FEED` (installer run directly, `file://`) | Feed location. |
| `PLUR1BUS_PLUGIN_PUBKEY` | A `TEST ONLY` minisign public key used instead of the channel keys. |
| `PLUR1BUS_PLUGIN_WSL_EXE` | Path of a `wsl.exe` shim (`.ps1`). |
| `PLUR1BUS_PLUGIN_TEST_FREE_BYTES` | A fixed free-space figure for the disk check. |
| `PLUR1BUS_SELFTEST_FORCE_FAIL=1` | Makes the selftest check of a new version fail after the real selftest ran, so CI can drive a real rollback. A rollback's own verify is never forced. |

## The feed and its signature

`https://updates.plur1bus.app/plugin/{channel}.json` (`stable`, `beta`), schema
`plur1bus.plugin-feed/1` (`scripts/dist/plugin-feed.schema.json`), with the
detached minisign signature at `{channel}.json.minisig`. It holds the installer
bundle and both bootstraps (URL and SHA-256), and per OpenClaw release: version,
`clawhub` and optional `npm` locator, the tarball (URL, SHA-256, npm sha512
integrity), the optional `clawpackDigest`, `openclaw.compat`, `engines.node`, a
`security` flag and release notes in German and English. `hosts.hermes`
carries the Hermes host-mode releases (see
[Hermes releases in the feed](#hermes-releases-in-the-feed)).

**Who signs.** The owner, **offline**, with the channel's secret key
(`minisign -S -s <channel>.key -m <channel>.json`), the same key and procedure
as the harness `release.json` (harness `docs/manual-release.md`). CI never holds
a secret key; the release workflow produces the unsigned feed. Promoting
`beta` to `stable` re-signs identical bytes.

**Where the keys come from.** The channel public keys are this repository's
variables, equal to the harness ones, rendered into both bootstraps and into
the installer bundle at release, before the feed hashes the bundle. An
installer build with an unrendered placeholder, or a dry-run `TEST ONLY`
render, refuses every feed it would have to verify itself (`--feed`) and runs
only with a bootstrap-verified `--feed-file`; a real release run fails if a
placeholder survives or any of the three files carries the `TEST ONLY` render.

**Comparison with the harness one-liner (HB19).** The harness one-liner cannot
verify minisign and relies on HTTPS plus SHA-256. The plugin bootstraps are
stronger: they verify the feed signature with Node **before** trusting any URL
or hash in it. A missing, malformed or wrong signature exits 1 with nothing
downloaded. Every later download (installer, tarball) is checked against a
SHA-256 in the signed feed.

## Update, rollback and resume

```sh
curl -fsSL https://plur1bus.app/install-plugin.sh | sh -s -- --update
```

A tracked install (or `--update`) takes this path:

1. Reads the installed version from the install record. Equal to the target:
   `up-to-date`. Newer than the feed's: nothing to do.
2. Prints the release notes of every version after the installed one up to the
   target, in `--lang`, with security fixes marked, then asks **Now / Later /
   Skip** on a terminal. `--yes` means Now; without a terminal and without
   `--yes` it exits 2. Later and Skip change nothing and record nothing (nothing is remembered between runs); there
   is no skip list.
3. Before any change: the rollback artefact for the installed version and, for
   the tarball source, the target tarball are fetched and verified against the
   signed feed. If the installed version cannot be reinstalled later
   (`no-rollback-artefact`) the update refuses.
4. Writes the installer state (`inProgress`), then takes a **snapshot** of the
   store, `pre-<target>` (no store yet: the step is skipped).
5. `openclaw plugins install <same-source locator>@<target> --force
   --accept-capabilities`. OpenClaw's `plugins update` rejects `npm:` and
   `clawhub:` locators, so an exact-version upgrade is a forced reinstall; the
   plugin's config and the memory slot survive it. An update never writes
   config. The plugin directory is read from the install record; old npm
   generation folders are never deleted, only reported with their size.
6. Verifies as above. Failure: reinstalls the previous exact version, then
   **compares the live store with the snapshot's SHA-256 manifest**. Unchanged
   (the usual case: `plugins install --force` does not write to the store) →
   no restore, so a running Gateway neither blocks nor prompts the rollback.
   Changed (the new version, or the Gateway, wrote to it after the snapshot) →
   the snapshot is **restored** (see the Gateway rule below) and the replaced
   store is **kept** at `<store>.pre-restore-<ts>`, named in the report, because
   it holds whatever was written after the snapshot; only `--uninstall
   --purge` deletes it. Then verifies; exit 1 (4 with manual commands if this
   fails).
7. Success: records the version, keeps the current and previous tarball, and
   tells you to restart the Gateway. If `allowConversationAccess` is still
   unset, the summary names it and prints `openclaw config set
   plugins.entries.memory-lancedb-namespaced.hooks.allowConversationAccess
   true`; an update never sets it itself.

Source on update: the recorded source is reused (`--source` overrides). A
ClawHub install whose target release has no `clawpackDigest` in the feed moves
to the verified GitHub Release tarball for that update, because a ClawHub
install could not be verified.

`--update --dry-run` (and `--dry-run` on a tracked install) prints the release
notes and the plan and exits 0 without `--yes` and without a terminal; it
changes nothing.

**Snapshots.** The installer takes a store snapshot (`pre-<target>`) before a
change and keeps the newest five; the bash tool's `*.tar.gz` snapshots are
listed as legacy and never pruned or restored by the installer. The snapshot
format and the manual snapshot tool belong to the plugin; see
[`docs/selftest.md`](https://github.com/Cyb3rb1ade/openclaw-plur1bus-memory/blob/main/docs/selftest.md) for the plugin-side description.

**The store is never restored under a running Gateway.** A restore is only
needed when the store differs from the snapshot (above); before such a restore
the installer asks `openclaw gateway status --json`. Running (or
anything ambiguous, a timeout, a non-zero exit, unparseable output: it fails
closed): on a terminal it asks you to stop the Gateway and checks again;
without a terminal it exits 4 with the manual steps (stop the Gateway, then
`--rollback`). The plugin reinstall part of a rollback may still proceed. Only
an explicit "unreachable" answer from a Gateway that exited 0, or a free port
with connection refused, counts as stopped.

**Resume.** Every step writes `<stateDir>/memory/.plur1bus-installer.json`
first. If a run was killed, lost its network or was interrupted with Ctrl-C,
the next run reports the interrupted operation and step and continues it (a
fresh install is rolled back and repeated), or with `--rollback` undoes it
(reinstalls the previous version and restores the snapshot if the store
changed, again only while the Gateway is stopped). A resume never runs a destructive step in another
mode: an interrupted purge continues only under `--uninstall --purge` with the
confirmations asked again; any other mode reports the interrupted operation and
exits 2. `--dry-run` never resumes: it names the interrupted operation and what
continuing or `--rollback` would do, and exits 0. A rollback that was itself
interrupted is retried by `--rollback`. No `*.tmp-*` file or half-restored
store is left behind.

## Uninstall and purge

```sh
curl -fsSL https://plur1bus.app/install-plugin.sh | sh -s -- --uninstall
```

Runs `openclaw plugins uninstall memory-lancedb-namespaced --force` (OpenClaw
resets a memory slot the plugin owned to `memory-core`), then restores the slot
the installer found before its first install if that was not `memory-core`.
The store, the snapshots, the model cache and the vault are **kept**.

`--uninstall --purge` additionally deletes the store (including `<baseDbPath>/_local-decision/`), the Node snapshots
(`<stateDir>/memory/.snapshots/plur1bus-*`, never the legacy `*.tar.gz`), the
`.pre-restore-*` copies beside the store and the plugin's model cache
(`${OPENCLAW_HOME}/models/plur1bus`, where the plugin resolves it, `~/.openclaw/models/plur1bus` by default; a `models` folder under `OPENCLAW_STATE_DIR` is not touched; a custom `embedding.local.cacheDir` is not purged either, because the installer does not read that key — delete it by hand if you set one). It lists exactly what it will delete, then asks
twice (type `delete`, then `y`), or takes `--yes-delete-memories`. Without a
terminal and without that flag it exits 2 before any change. It refuses to
delete a filesystem root, a home directory, the state directory or an ancestor
of either (`unsafe-purge-path`, exit 3). The exact deletion rules of the whole installer:
the store is deleted only by `--uninstall --purge`; snapshots are pruned to the
newest five Node snapshots after a new one is taken (legacy tarballs never) and
all of them go with `--purge`; the `.pre-restore-*` copy a restore leaves beside
the store is never deleted except by `--purge`; installed-tarball artefacts are pruned
to the current and the previous version; the legacy `.plur1bus-legacy-<ts>`
directory of an adoption is never deleted by the installer.

A bare `--uninstall` on an rsync deploy that OpenClaw does not track exits 2
`legacy-deploy` and changes nothing: adopt it first (`--adopt-legacy`) or
remove it by hand.

## Adopting an rsync deploy (legacy)

A plugin deployed by the legacy `install-memory-system.sh` (rsync into
`<state>/extensions/memory-lancedb-namespaced`) is not tracked by OpenClaw.
`install` and `--update` refuse it with exit 2 `legacy-deploy`; adoption is
explicit:

```sh
curl -fsSL https://plur1bus.app/install-plugin.sh | sh -s -- --adopt-legacy
```

Adoption: snapshot, rename the legacy directory to
`<state>/extensions/.plur1bus-legacy-<timestamp>` (kept, never deleted; the
dot name keeps it out of OpenClaw's plugin scan), `openclaw plugins install
<source> --force --accept-capabilities`, `allowConversationAccess` and the
memory slot, verify. On any failure it uninstalls the tracked copy, renames the
legacy directory back, restores the snapshot if the store changed (keeping the
replaced store at `.pre-restore-*`, as for an update) and the config values. The
embedding choice the deploy ran with is never changed, `memory-lancedb-stock`
and `plur1bus-release` are left alone, and an interrupted adoption is continued
or (`--rollback`) undone by the next run.

**The deploy guard.** `protect-plur1bus-deploy.sh` (run from cron every 15
minutes) restores the deploy directory from `<state>/plur1bus-release` whenever
it differs, and **may** silently revert an adoption (the live copy on a server
can differ from the repository mirror, so treat it as active). Detection is
limited: the file `<state>/scripts/protect-plur1bus-deploy.sh` exists, or a
non-comment line of the **invoking user's** `crontab -l` mentions
`protect-plur1bus-deploy` (the matched line is never printed). `/etc/cron.d`,
other users' crontabs and systemd timers are **not** detected. Run the installer
as the user that owns the state directory and the crontab. With a guard found,
`--adopt-legacy` exits 3 `legacy-deploy-guard`, changing nothing. The installer
never edits your crontab. Steps for the owner's VPS (check `/etc/cron.d` and
systemd timers by hand too):

1. Run `crontab -e` and comment out or delete the line that runs
   `protect-plur1bus-deploy.sh`. **Do this first.**
2. Move `<state>/scripts/protect-plur1bus-deploy.sh` out of the way (for
   example to `protect-plur1bus-deploy.sh.disabled`) and make sure no other
   copy remains under `<state>/scripts/`.
3. Re-run with `--adopt-legacy` (add `--dry-run` first to see the plan).
4. Do not re-enable the guard afterwards: it would restore the untracked copy.
   A rolled-back adoption leaves the guard disabled; re-enable it only if you
   go back to the rsync deploy for good. Delete `.plur1bus-legacy-<timestamp>` yourself once the adopted plugin runs
   well; `plur1bus-release` is no longer needed by the plugin.

## The licence gate and embedding model selection

The recommended local embedding model is **EmbeddingGemma 2** (`google/embeddinggemma-2`, profile `embeddinggemma-2-768`, 768 dimensions natively with Matryoshka support, Apache-2.0, ~350 MB download for q8). Because EmbeddingGemma 2 is licensed Apache-2.0, commercial and personal use are permitted without non-commercial restrictions.

Multilingual E5 Small (`intfloat/multilingual-e5-small`, profile `e5-multilingual-384`, MIT) and Jina v5 Text Nano (`jinaai/jina-embeddings-v5-text-nano-retrieval`, profile `jina-v5-nano-768`, CC BY-NC 4.0) remain selectable. Jina v5 is never accepted silently:

- Interactive: offers EmbeddingGemma 2 as the recommended choice, along with E5-small and Jina v5. Selecting Jina prompts for explicit CC BY-NC 4.0 acceptance.
- Explicit selection: `--model gemma2` (or `embeddinggemma-2`), `--model e5`, or `--model jina` (with `--accept-nc-licence`).
- Non-interactive (`--non-interactive`, no terminal): defaults to E5-small unless `--model` or `--accept-nc-licence` is provided.
- An acceptance is recorded in the installer state and the report with who (a short SHA-256 hash of the OS user name, `byHash`, never the name), when, model, revision and licence.
- An existing embedding choice wins: existing installations are preserved as-is and never converted automatically; a manual switch requires deliberate operator migration and re-embedding (~350 MB download for q8).
- Allowed OpenClaw embedding adapter IDs: `plur1bus-embeddinggemma-2`, `plur1bus-openai`, `plur1bus-openai-compatible`, `plur1bus-e5-small`.

## Local reminder detection

OpenClaw plugin 7.21.22 or newer can use a local Decision model for reminder detection.
With a TypeSafe key (`TYPESAFE_API_KEY`) the plugin can use Jev in automatic mode.
On a fresh interactive install, the installer offers the models after verification.
The default is **Not now**. If the installer sees `TYPESAFE_API_KEY` in its environment,
it skips the offer. An explicit `--reminder-model` still applies.

| Model | Download | Runtime on 6 CPU threads | Licence |
|---|---:|---|---|
| `d1-2b` (recommended) | 1.1 GB | About 10 s per message, plus about 20 s for an appointment | [LFM Open License v1.0](https://huggingface.co/LiquidAI/d1-2B-GGUF/blob/4a181094d1b6addfaa3a0956f78e7ab2aa406a0c/LICENSE). Commercial use is permitted only below 10 million USD in annual revenue. |
| `kev-4b` | 3 GB | About five times slower than d1-2B | Apache-2.0 |

The plugin also downloads the matching llama.cpp archive (up to 26 MB). The installer
checks for 1.3 GB of free space for d1-2B or 3.2 GB for Kev-4B in the OpenClaw
state directory. The running Gateway performs the download and checks the pinned
sizes and SHA-256 checksums. `--offline <tgz>` selects a local plugin tarball.
If you request a reminder model as well, the Gateway can still download its files.

In unattended mode or on update, supply `--reminder-model` explicitly. d1-2B
requires `--accept-lfm-licence` or `PLUR1BUS_ACCEPT_LFM_LICENSE=1` when there is
no prompt. Kev-4B needs no licence flag. `--dry-run` prints the plan without
calling `decision` or downloading model files. Hermes does not offer this step.

```sh
curl -fsSL https://plur1bus.app/install-plugin.sh | sh -s -- --non-interactive --reminder-model d1-2b --accept-lfm-licence
```

If setup is skipped or fails, the verified plugin stays installed. Start the
Gateway if it is stopped. Restart it if it still runs an older plugin. In the
PLUR1BUS dashboard, open **Reminder-Erkennung**, download the model, then select
the local model and apply when it is ready. The CLI works against the same
profile and state directory. Status needs `operator.read`, and changes need
`operator.write`.

```sh
openclaw plur1bus decision status
openclaw plur1bus decision download --model d1-2b --accept-license --wait
openclaw plur1bus decision switch --mode local --model d1-2b
```

For Kev-4B, use `--model kev-4b` in both commands and omit `--accept-license`.
To retry using the installer on an up-to-date plugin, pass `--update` and the
explicit model flags again.

When the installer reports this step, `--json` includes `reminderModel` with
`status` (`planned`, `ok`, `skipped` or `failed`) and `model` (the selected ID or
`null`). Skips and failures include a `reason`. When a selected model can be
retried, `commands` lists the three CLI commands. The plugin installation's
`ok` and `exitCode` still reflect the outcome of the installation itself.

## The selftest

`openclaw plur1bus selftest [--json]` is a plugin command; the installer runs it
as its verify step, and a failing selftest fails the verify and triggers the
rollback. What it checks, its flags and how to read a failed native addon are
documented in the plugin repository:
[`docs/selftest.md`](https://github.com/Cyb3rb1ade/openclaw-plur1bus-memory/blob/main/docs/selftest.md).

## Privacy: what is read, written and snapshotted

- The installer never opens `openclaw.json` and never reads a credential:
  not `auth-profiles.json`, not `<state>/credentials/**`, not
  `plugins.entries.<id>.config` as a whole. It reads exactly these paths with
  `openclaw config get`: `plugins.slots.memory`, `…config.baseDbPath`,
  `…config.embedding.provider`, `…config.embedding.model`,
  `…config.modelPreparation.profile`, `…config.reranker.enabled`,
  `…config.reranker.provider`, and two non-secret booleans read only to restore
  them on a rollback (`…config.modelPreparation.acceptNonCommercialLicense`,
  `…hooks.allowConversationAccess`). The installer writes the keys in step 9
  through `openclaw config set`. The optional `decision switch` command lets
  the plugin change its reminder settings through the Gateway.
- Nothing talks to ClawHub, npm or the Gateway except through the `openclaw`
  CLI. The scripts download only the feed, its signature, the installer
  bundle, the bootstraps and (default tarball source) the release tarball named
  by the signed feed. `--offline` supplies the plugin tarball locally. Opting
  into a reminder model can trigger a separate download from the running Gateway.
- Output redaction (audit K6 M-1, M-2, M-4). Every URL the installer prints or
  puts into `--json` is shown as `scheme://host/…/<file>#h=<8 hex>`: userinfo,
  query and path segments are dropped, so a mirror token never reaches a CI log.
  Pass such a URL in `PLUR1BUS_PLUGIN_FEED`, not `--feed`. The OS user of a
  licence acceptance is recorded as `byHash`. What `openclaw`, `hermes` and
  `plur1bus` print on failure is reduced to the exit code and an excerpt of at
  most 600 characters (first three or last two lines): lines that look like a
  credential are dropped, the home directory is shown as `~`, long token-like
  strings are masked. `--verbose` (alias `--debug`) prints the child's full error text,
  which may quote host output; share such a log with care.
- A snapshot contains the memory store and the plugin's run state files listed
  above, and never config or credentials.
- The installer state file (`<stateDir>/memory/.plur1bus-installer.json`, mode
  0600) holds slots, versions, the licence acceptance and artefact digests, no
  config values.
- Tests never touch a real OpenClaw: they run against `openclaw`, `node` and
  `wsl.exe` shims in a temp home, and real OpenClaw runs only in CI on
  disposable runners.

## Hermes host mode (HM2)

`--host hermes` installs the PLUR1BUS memory provider into a Hermes agent
(`$HERMES_HOME/plugins/plur1bus/`) together with a local PLUR1BUS sidecar (the
harness binary, set up with `plur1bus setup --profile host`). The provider holds
no engine, store or model: Hermes recalls and captures through the sidecar's
core on this machine. Sources: `scripts/dist/installer/hermes/*.mjs`.

### Hermes targets and requirements

The same five targets as above (`unsupported-target` otherwise, exit 3).
Native Windows prints "Hermes host mode on native Windows is in beta." while the
feed carries `hosts.hermes.windowsNativeBeta: true`. A missing `hermes` launcher
stops at once (`hermes-not-found`, exit 3). The other findings are checked before
any change and every fatal one is reported together (exit 3):

| Finding | When |
|---|---|
| `hermes-not-found` | no `hermes` launcher (PATH, then `~/.local/bin`; on Windows `hermes.exe`/`hermes.cmd`, `<home>\bin`, `<root>\bin`, `%LOCALAPPDATA%\hermes\bin`) |
| `hermes-home-missing` | the Hermes home does not exist yet (run Hermes once) |
| `hermes-too-old` | the parsed Hermes version is below the release's `minHermesVersion` (0.21.4) |
| `python-unsupported` | Hermes' Python is outside the feed's floor (`>=3.11`) or Hermes' own `requires-python` |
| `insufficient-disk` | less than 1 GiB free under the PLUR1BUS home |
| `harness-present` | a full PLUR1BUS harness is installed (Hermes on a full harness arrives with HM4) |
| `sidecar-manifest-invalid` | an existing PLUR1BUS home has an unreadable `manifest.json` (`1staid repair` first) |
| `agent-id-conflict` | another Hermes home already holds this home's agent id |
| `bindings-registry-invalid` | `<plur1bus home>/hosts/hermes-bindings.json` cannot be read |
| `hermes-config-uneditable` | the line edit (below) cannot change `config.yaml` safely |
| `hermes-config-unreadable` | `hermes config get memory.provider` fails |

Warnings, not fatal: `hermes-version-unknown` (a `vgit.<sha>` build),
`hermes-newer-than-tested`, `python-unknown`.

The Hermes home: `--hermes-home <dir>`, else `HERMES_HOME` (expanded as Hermes
does: `~`, `$VAR`, `${VAR}`, on Windows `%VAR%`), else the default: `~/.hermes`
on Linux and macOS, **`%LOCALAPPDATA%\hermes`** on native Windows.
`--hermes-profile <name>` selects `<root>/profiles/<name>`.

### One-liners

```bash
curl -fsSL https://plur1bus.app/install-plugin.sh | sh -s -- --host hermes
```

```powershell
$s = (Invoke-WebRequest -UseBasicParsing https://plur1bus.app/install-plugin.ps1).Content; if ($s -is [byte[]]) { $s = [Text.Encoding]::UTF8.GetString($s) }; & ([scriptblock]::Create($s.TrimStart([char]0xFEFF))) -Host hermes
```

`-Host hermes` is passed to the installer as `--host hermes`. With WSL the `.ps1`
probes the distros for `hermes` and hands over to `install-plugin.sh --host hermes`
inside the chosen one, as for OpenClaw.

### What `--host hermes` does

1. **Feed**: verifies the signed feed and reads `hosts.hermes` (the release's
   provider tarball and five pinned sidecar binaries with SHA-256). A feed
   without it exits 3; a release with an all-zero hash exits 1.
2. **Detect** Hermes, its version (`hermes --version`), Python and home.
3. An **interrupted run** is finished (each step checks and skips what is done)
   or, with `--rollback`, undone.
4. **Compatibility** (table above).
5. An **existing plur1bus install** in this home becomes the update (below).
6. **Another memory provider**: `memory.provider` names another provider →
   only with `--replace-provider` or an interactive yes; otherwise exit 2
   `provider-in-use` and nothing changes.
7. **Licence**: the use-class question (personal non-commercial use, then the
   CC BY-NC 4.0 model licence), or `--accept-nc-licence`; non-interactive →
   `general` without acceptance. An existing sidecar keeps its recorded use
   class (`--accept-nc-licence` is then reported as not applied).
8. **Downloads** the provider tarball and checks it against the feed before
   changing anything. The sidecar binary is downloaded and checked against the
   feed in the next step, before it replaces anything (not at all when the
   sidecar is reused).
9. **Sidecar binary**: `~/.local/bin/plur1bus` (Windows
   `%LOCALAPPDATA%\PLUR1BUS\bin\plur1bus.exe`), the harness's own places. A host
   sidecar is reused only when its `manifest.json` **and** the binary's own
   `plur1bus --version` are at least the release's version. An existing host
   sidecar that is older (or whose binary reports an older or no version) is
   updated the way `--update` does it: `daemon stop`, `manifest.json` and
   `config.json` saved, a store snapshot, the new binary (the previous one kept
   until the install finished), then `setup` (step 10). Other Hermes homes bound
   to it are named first.
10. `plur1bus --home <home> setup --profile host --non-interactive --use-class <c>`.
11. `plur1bus agent create <id>` and the bindings registry entry. Agent ids:
    `hermes-default` for the default home, `hermes-<profile>` for
    `<root>/profiles/<profile>` (lower-cased, other characters `-`; `Work` and
    `work` collide and are refused), `hermes-home-<hash8>` for any other home.
12. **Provider directory**: the tarball is extracted strictly (no links,
    absolute paths, `..` or duplicates) into a staging dir, checked against its
    `MANIFEST.json`, and renamed to `plugins/plur1bus` (an existing directory is
    moved aside and restored on failure).
13. **Binding file** `$HERMES_HOME/plur1bus.json` (0600).
14. **`memory.provider = plur1bus`**, after the directory exists: `hermes config
    set` only for a parsed Hermes 0.21.5 or newer; on 0.21.4 and unknown versions
    a one-line edit of `config.yaml` with a backup (0.21.4's `config set` strips
    every comment from `config.yaml`).
15. **Verify**: `hermes memory status` names plur1bus and `hermes plur1bus
    selftest --json` is ok (read-only).

Any failure rolls back in reverse: `memory.provider` first, to exactly the
previous value (`builtin`, `none` or no key at all; never removing a directory
it still names), then the provider directory, binding and registry entry. A
sidecar this run created goes next: its daemon and service stop, then its home
and then its binary are removed (all kept when another Hermes home is bound to
it by then). An existing sidecar this run updated gets the `--update` rollback
(below): the previous binary and its `setup`, `manifest.json` and `config.json`
byte for byte, the store only if it changed, the daemon started only if it ran.
Exit 1, or 4 with the manual steps.

### Hermes flags

| Flag | Effect |
|---|---|
| `--host hermes` (`-Host hermes`) | install into Hermes |
| `--hermes-profile <name>` | the Hermes profile `<root>/profiles/<name>` |
| `--hermes-home <dir>` | this Hermes home (overrides `HERMES_HOME`; exclusive with `--hermes-profile`) |
| `--replace-provider` | replace another active memory provider (restored on rollback and uninstall) |
| `--update [--yes]` | update (below) |
| `--uninstall [--purge [--yes-delete-memories]]` | uninstall, optionally purge |
| `--rollback` | undo an interrupted install, update or uninstall |
| `--accept-nc-licence`, `--non-interactive`, `--dry-run`, `--json`, `--lang` | as for OpenClaw |

OpenClaw-only flags (`--source`, `--offline`, `--state-dir`, `--profile`,
`--download-models`, `--adopt-legacy`, `--model`, `--embedding-model`,
`--reminder-model`, `--accept-lfm-licence`) are refused with `--host hermes`, and the
Hermes flags with OpenClaw (exit 1).

Exit codes are the installer's: `0` ok, `1` failed (rolled back or nothing
changed), `2` needs a choice (`provider-in-use`, `purge-refused`, an update
without a TTY or `--yes`, an interrupted run another mode does not continue),
`3` incompatible (findings above), `4` rollback failed (manual steps printed).

### The bootstrap's Node chain

The bootstrap verifies the feed with Node before it trusts anything, so it
needs a Node within `>=24.16.0 <25 || >=26.1.0` (Hermes' own Node 26 counts). A
Hermes machine may have none, so `--host hermes` looks in this order:

1. `node` on PATH;
2. Hermes' own Node (`<root>/node/bin/node`, `<root>/tools/node-*/bin/node`;
   Windows `%LOCALAPPDATA%\hermes\node\node.exe`, `<root>\tools\node-*`);
3. an existing sidecar's Node (`<plur1bus home>/runtime/node-v*/…`);
4. the **pinned portable Node 24.21.0** (the harness's own pin;
   `scripts/dist/node-pins.json`, from nodejs.org's `SHASUMS256.txt`): the
   archive is cached under `<user cache>/plur1bus/bootstrap-node-24.21.0/`
   (`%LOCALAPPDATA%\plur1bus\cache\…` on Windows), copied into the private temp
   dir, SHA-256-checked there and only then extracted; a cached archive that does
   not match is fetched again, a download that does not match exits 1 and runs
   nothing. The extracted Node lives only in the temp dir.

### Update, rollback, uninstall and purge (Hermes)

**Update** (`--update`, or an install over an older install): release notes
first, then Now / Later / Skip (`--yes` = Now; no TTY → exit 2). A sidecar
update also affects every other Hermes home bound to the same sidecar; they
are listed before the question.

- Provider only (the sidecar is current): the new provider directory is
  staged and swapped; the previous one is kept until verify passed.
- Sidecar update: `daemon stop` (what ran before is recorded) → the home's
  `manifest.json` and `config.json` saved byte for byte → a store snapshot under
  `<home>/backups/host-update` (`pre-<version>`) → the new binary (previous kept)
  → `setup --profile host` with the recorded use class → provider → binding →
  verify.
- Rollback: the previous binary, `setup` with it, `manifest.json` and
  `config.json` restored byte for byte, the store restored **only if it changed**
  (the replaced store is kept as `.pre-restore-*` and named; nothing deletes it
  except a purge), the sidecar started again only if it ran before, the previous
  provider directory and binding. A rollback killed midway resumes as a
  rollback.

**Uninstall** (`--uninstall`): `memory.provider` back to exactly what it was
(the install's line edit undone, a `config.yaml` the install created removed;
or `hermes config set|unset` on 0.21.5+), then the provider directory (only one
this installer owns), the binding and the registry entry. The agent, the store
and the sidecar are kept. The capture journal is kept and its path and entry
count are printed. A `memory.provider` that cannot be read stops before any
change.

**Purge** (`--uninstall --purge`): only when the sidecar home is a host
profile, every agent in it is a Hermes one (`hermes-*`) and **no other Hermes
home is bound to it** (checked before the confirmations and again under the
registry lock); two confirmations or `--yes-delete-memories` (non-interactive
without it: exit 2, nothing changed). Then `daemon stop`, `service uninstall`,
and the sidecar home (store, snapshots, `.pre-restore-*`), the binary and the
journal are deleted. A refusal at the last check keeps the home and exits 1.

### Hermes releases in the feed

The release workflow adds a `hosts.hermes` release from
`scripts/dist/hermes-sidecar.lock.json` (the harness release's provider tarball,
five sidecar binaries with SHA-256 and its Node pin), with the plugin release's
German and English notes.

- When the previous feed already holds the lock's version with the same
  provider and binary hashes (a later plugin release over an unchanged lock),
  its `hosts.hermes` is carried over unchanged.
- The same version with any other hash is refused: a published release's
  artefacts never change.
- While the lock is a placeholder (`"placeholder": true`, before the harness
  release fills it in), the release still runs. The feed then adds no Hermes
  release (`hosts.hermes` stays as in the previous feed, none before the first
  one), and the run warns in its log and in the job summary. OpenClaw-only
  releases are never blocked by the Hermes lock.
- `build-plugin-feed.mjs` itself refuses a placeholder lock or an all-zero
  hash passed to it with `--hermes-lock`.

### The sidecar and its home

The PLUR1BUS home is `PLUR1BUS_HOME` (an empty value counts as unset), else
`~/.plur1bus`, on Windows `%LOCALAPPDATA%\PLUR1BUS`. One sidecar serves every
Hermes home bound to it (`<home>/hosts/hermes-bindings.json`, one agent per
Hermes home). It runs as a user service set up by `plur1bus setup`; no
administrator rights.

### Privacy (Hermes)

- The installer changes in Hermes only `plugins/plur1bus/`, `plur1bus.json`,
  its state file `.plur1bus-installer.json` and the one `memory.provider` value.
  It never reads `.env` or any other value of `config.yaml`.
- The provider talks only to the local core (socket or named pipe; the token in
  `<home>/run/core.token` is read at connect time and never logged or stored).
  It sends the prompt text for recall and each completed turn (user and
  assistant messages) for capture, with the Hermes platform and user id as the
  caller (`accountId hermes:<platform>`).
- Turns that cannot be delivered (core stopped) wait in
  `$HERMES_HOME/plur1bus/journal.ndjson` (mode 0600, at most 1 000 entries and
  4 MiB) and are replayed in order. Uninstall keeps it; purge deletes it.
