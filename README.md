# EQ Launcher data

[EQ Launcher](https://github.com/eq-p99-tools/eq-launcher) checks the
[stable index](stable/v2/index.json) and [signature](stable/v2/index.sig) at
startup and before planning pack changes. This repository contains metadata
only. No game content, installation media or signing secrets belong here.

| File | Purpose |
| --- | --- |
| [manifest.json](stable/v2/manifest.json) | Profiles, zones, packs, texture compositions, HTTPS sources and per-file checksums |
| [catalog.json](stable/v2/catalog.json) | Torrent membership, filenames, descriptor SHA-256 values and info hashes |
| [Torrent descriptors](stable/v2/) | One per layer. The launcher retrieves the descriptors needed for approved downloads, repairs or seeding. |
| [MA Client release](ma-client/ma-client-index.json) | Supported release, platform, size and SHA-256 of the executable hosted in the client repository |
| [Resource index](resources/index.json) and [signature](resources/index.sig) | Titanium archive, P99 Login Proxy for Windows, Linux and macOS, optional NinjaLooter for Windows and Linux, and managed P99 scan exclusions |

## Updating the data

Edit the relevant component's `publisher` in the manifest for a pack URL
or the `server_layer` component's `package` for the server ZIP. Keep the archive size,
SHA-256 and extraction paths in sync. If installed files change, regenerate
the affected layer metadata and match the resulting catalog to the manifest.
Unchanged layers retain their descriptors and swarms.

Only the schema 2 manifest and catalog in `stable/v2/` are published for
the new launcher. Use the launcher's `data_release` tool to validate the
complete directory before signing the schema 1 index on channel `stable-v2`.
Keep at least version 10 and increase the number for every change.
Deploy this workflow with the first approved v2 publication. While testers
upgrade manually, keep [v1](stable/v1/index.json) on channel `stable` and
renew both directories independently. Each uses its own catalog and version.
After the new launcher is released and checked, remove v1, its renewal entry,
tests specific to the overlap and workflow staging paths together. That ends
pack downloads for old test launchers. Installed games remain usable.

Cursor sources use a single `files` entry per cursor. Keep the artist's page
when mirroring a file. The published cursors [Yellow](https://www.rw-designer.com/cursor-detail/243231)
by WAZZUPDANGER1133, [01 Normal select](https://www.rw-designer.com/cursor-detail/185299)
by GodRage and [Normal Arrow](https://www.rw-designer.com/cursor-detail/160563)
by Nightfury are listed as public domain by RealWorld Graphics. The launcher
calls them Signal Yellow, Lime Edge and Neon Pixel respectively.

Follow [Texture add-ons](https://github.com/eq-p99-tools/eq-launcher/blob/main/tools/TEXTURE_OVERLAYS.md)
to prepare signed archive compositions and verify equivalent imports.

Set `order` and `default` on expansion components to control the initial
checklist. List graphics files once under `graphics/packs/<id>/`. The
`legacy-<id>` component declares which stock layers Titanium may override.
Keep the original hashes in those stock layers for verification and restore.

The required `server_layer.package.disable` array identifies stock zone files to back up
without replacing during P99 setup. Use an empty array for no conflicts.
This is separate from the resource index's scan exclusions.

Follow the [signing and verification procedure](https://github.com/eq-p99-tools/eq-launcher/blob/main/tools/DATA_RELEASES.md).
Prepare a higher signed version before expiry, even for renewals or
rollbacks. Publish the verified files in one commit to `main`. Git history
preserves previous versions. Changing data inside the supported schema
requires no launcher rebuild.

The [MA Client index](ma-client/) uses its own signature, key, version
sequence and expiry. Follow the [MA release procedure](https://github.com/eq-p99-tools/eq-launcher/blob/main/tools/MA_CLIENT_RELEASES.md).

The resource index has an independent signing key and version sequence.
Renew it before `expires_at` with a higher version and a lifetime of at
most 31 days. Sign the exact JSON bytes and commit both files together.
Verify the package and installed executable digests against the reviewed
release assets. A draft asset URL becomes publicly usable only after
the corresponding GitHub release is published.

## Automatic renewal

[Renew launcher indexes](.github/workflows/renew.yml) checks all four signatures,
the manifest, catalog and torrent hashes on Mondays and Thursdays at 09:37 UTC.
When a list has 10 days or less left, the job increments its version, updates
its issue and expiry times for another 30 days, and signs the result. The
download choices, hashes, release versions and availability flags stay unchanged.
All changes land in one commit. A concurrent update to main stops the push.

The main-only `catalog-renewal` environment holds the three Ed25519 seeds
as base64 secrets. Only the signing step receives them. Pull requests run
the read-only checks with public keys. To rotate a key, coordinate the
public pin in the launcher and verifier before replacing the matching secret.

Use **Run workflow** on main with **Verify signing keys** checked to test
the environment without writing. Uncheck it to retry a due renewal.
Scheduled failures open or update an issue. If an index has expired or
verification fails, review the data and publish a corrected signed revision
using the release procedure above. The job refuses to extend invalid data.

Run `node --test tools/renew.test.mjs` and `node tools/renew.mjs --check`
from the repository root to test locally without keys.

The P99 rules use zero-based, half-open ranges of sorted lowercase active
stock paths. The launcher checks the path list digest before applying the
ranges. Generate them offline with the launcher's EQLite tool and a clean
inventory. They exclude files from verification without deleting them.
P99 patch files and selected packs stay in scope.
Signing a pack list cannot authorize a client executable.
