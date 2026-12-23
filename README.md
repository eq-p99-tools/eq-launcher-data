# EQ Launcher data

[EQ Launcher](https://github.com/eq-p99-tools/eq-launcher) checks the
[stable index](stable/v1/index.json) and [signature](stable/v1/index.sig) at
startup and before planning pack changes. This repository contains metadata
only. No game content, installation media or signing secrets belong here.

| File | Purpose |
| --- | --- |
| [manifest.json](stable/v1/manifest.json) | Profiles, zones, packs, texture compositions, HTTPS sources and per-file checksums |
| [catalog.json](stable/v1/catalog.json) | Torrent membership, filenames, descriptor SHA-256 values and info hashes |
| [Torrent descriptors](stable/v1/) | One per layer. The launcher retrieves the descriptors needed for approved downloads, repairs or seeding. |
| [MA Client release](ma-client/ma-client-index.json) | Supported release, platform, size and SHA-256 of the executable hosted in the client repository |
| [Resource index](resources/index.json) and [signature](resources/index.sig) | Titanium archive, P99 Login Proxy for Windows, Linux and macOS, optional NinjaLooter for Windows and Linux, and managed P99 scan exclusions |

## Updating the data

Edit the relevant component's `publisher` in the manifest for a pack URL
or its top-level `p99` object for the server ZIP. Keep the archive size,
SHA-256 and extraction paths in sync. If installed files change, regenerate
the affected layer metadata and match the resulting catalog to the manifest.
Unchanged layers retain their descriptors and swarms.

The first versioned directory is `stable/v1/`, starting at signed revision
15. Update this directory for compatible changes. When a new format breaks
existing readers, start a new directory and keep the previous one intact.
RC15 and later read the versioned directory. Earlier preview builds used
the files directly under `stable/`.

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

The required `p99.disable` array identifies stock zone files to back up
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

The P99 rules use zero-based, half-open ranges of sorted lowercase active
stock paths. The launcher checks the path list digest before applying the
ranges. Generate them offline with the launcher's EQLite tool and a clean
inventory. They exclude files from verification without deleting them.
P99 patch files and selected packs stay in scope.
Signing a pack list cannot authorize a client executable.
