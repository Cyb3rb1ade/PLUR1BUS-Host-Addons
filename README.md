# PLUR1BUS Host Add-ons

Installers, bootstraps, signed feed and release tooling that put PLUR1BUS memory onto a host:

- **OpenClaw**: installs the memory plugin
  [`@cyb3rb1ade/plur1bus-memory`](https://github.com/Cyb3rb1ade/openclaw-plur1bus-memory) through OpenClaw's own
  `plugins install`, verifies it with `openclaw plur1bus selftest` and rolls back on failure.
- **Hermes** (`--host hermes`): installs the PLUR1BUS memory provider into a Hermes agent plus a local PLUR1BUS sidecar.

This repository has its own version line (`0.1.0`, see `package.json` and `CHANGELOG.md`). It is private and never published to npm.
The versions the installer *installs* are plugin versions (and harness sidecar versions); they come from the signed feed
(`plur1bus.plugin-feed/1`), not from this repository's version.

## Install (what the add-ons ship)

Linux and macOS:

```bash
curl -fsSL https://plur1bus.app/install-plugin.sh | sh
```

Windows PowerShell (5.1 or 7):

```powershell
$s = (Invoke-WebRequest -UseBasicParsing https://plur1bus.app/install-plugin.ps1).Content; if ($s -is [byte[]]) { $s = [Text.Encoding]::UTF8.GetString($s) }; & ([scriptblock]::Create($s.TrimStart([char]0xFEFF)))
```

Hermes host mode (installs the PLUR1BUS memory provider into a Hermes agent, with a local sidecar):

```bash
curl -fsSL https://plur1bus.app/install-plugin.sh | sh -s -- --host hermes
```

On Windows append `-Host hermes` to the PowerShell one-liner. Every flag, exit code and the feed are in
[docs/distribution.md](docs/distribution.md).

### Local Embedding Models & Adapters

- **EmbeddingGemma 2** (`google/embeddinggemma-2`, profile `embeddinggemma-2-768`, 768d, Apache-2.0, ~350 MB q8): recommended local standard (selectable via `--model gemma2`).
- **E5 Small** (`intfloat/multilingual-e5-small`, profile `e5-multilingual-384`, 384d, MIT) and **Jina v5 Text Nano** (`jinaai/jina-embeddings-v5-text-nano-retrieval`, profile `jina-v5-nano-768`, 768d, CC BY-NC 4.0 via `--accept-nc-licence`) remain selectable.
- **Allowed OpenClaw Embedding Adapters**: `plur1bus-embeddinggemma-2`, `plur1bus-openai`, `plur1bus-openai-compatible`, `plur1bus-e5-small`.
- Existing installations are preserved as-is; switching requires deliberate re-embedding (~350 MB download for q8).

### Local reminder detection on OpenClaw

On a fresh interactive install, the installer can offer d1-2B or Kev-4B after
verification. The default is to skip. If you have a TypeSafe key, the plugin
can use Jev in automatic mode. The local model step requires a running Gateway
with plugin 7.21.22 or newer and is available for OpenClaw.

```sh
curl -fsSL https://plur1bus.app/install-plugin.sh | sh -s -- --non-interactive --reminder-model d1-2b --accept-lfm-licence
```

Unattended installs and updates require an explicit `--reminder-model` choice.
Use `kev-4b` for the Apache-2.0 model or `none` to skip. d1-2B uses the LFM Open
License v1.0 and requires explicit acceptance. Details on licence terms, disk
space and setup after installation are in the [distribution guide](docs/distribution.md#local-reminder-detection).

## Relation to the other repositories

| Repository | Role |
|---|---|
| [`openclaw-plur1bus-memory`](https://github.com/Cyb3rb1ade/openclaw-plur1bus-memory) | The plugin (engine, OpenClaw adapter), its own release line, npm and ClawHub. Provides `openclaw plur1bus selftest`, the store snapshot format and the local-model profiles this repo's installer depends on. |
| PLUR1BUS harness | The Hermes provider (`hosts/hermes`) and the sidecar binary the Hermes legs install. Its `hermes-sidecar.lock.json` seed is copied to `scripts/dist/hermes-sidecar.lock.json` here at release time. |
| **this repository** | Installer bundle, `install-plugin.sh` / `install-plugin.ps1`, minisign verification, feed builder, install/upgrade/rollback matrix in CI. |

Two plugin modules are inlined into the installer bundle. They are **vendored** byte for byte in
`vendor/plur1bus-memory/` (provenance and SHA-256 in `vendor/plur1bus-memory/SOURCES.json`, checked by
`tests/vendor-sources.test.js`). Refresh them only from a plugin commit and update `SOURCES.json` in the same change.
The plugin commit that CI installs and packs is pinned in `plugin-pin.json`.

## Layout

```
scripts/dist/            build-installer.mjs, render-bootstraps.mjs, build-plugin-feed.mjs, minisign.mjs,
                         install-plugin.{sh,ps1}.in, installer/ (OpenClaw), installer/hermes/ (Hermes),
                         hermes-sidecar.lock.json, node-pins.json, plugin-feed.schema.json
vendor/plur1bus-memory/  vendored plugin modules + SOURCES.json
tests/                   dist-*.test.js, vendor-sources.test.js, helpers/, fixtures/
docs/                    distribution.md (user and operator reference), distribution/, release-notes/, release-checklist.md
.github/workflows/       ci.yml, plugin-dist.yml (install matrix), addons-release.yml
plugin-pin.json          the plugin repo + commit the install matrix packs
harness-pin.json         the harness repo + commit used to build the Hermes provider in CI when there is no release
```

## Test

Node `>=24.16.0 <25 || >=26.1.0` (CI uses 24.21.0), Python >= 3.11 for the lock-interop test.

```bash
npm ci
npm test            # node --test over tests/, 120 s per test (--test-timeout); sync children go through tests/helpers/run-sync.js
npm run lint        # node --check over scripts/ and tests/
npm run build:installer
npm run build:bootstraps
```

The Windows PowerShell 5.1 bootstrap tests and the shellcheck test skip where the tool is missing; CI sets
`PLUR1BUS_REQUIRE_LOCK_INTEROP=1` and `PLUR1BUS_REQUIRE_PS51=1` so they cannot skip silently there.
See `AGENTS.md` for the test seams, and `docs/distribution.md` for the installer reference.
