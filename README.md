# EQ Launcher data

[EQ Launcher](https://github.com/eq-p99-tools/eq-launcher) checks the
[stable index](stable/index.json) and [signature](stable/index.sig) at
startup and before planning pack changes. This repository contains metadata
only. No game content, installation media or signing secrets belong here.

| File | Purpose |
| --- | --- |
| [manifest.json](stable/manifest.json) | Profiles, zones, map and skin choices, HTTPS archive URLs, P99 release and per-file SHA-256 checks |
| [catalog.json](stable/catalog.json) | Torrent membership, filenames, descriptor SHA-256 values and info hashes |
| [Torrent descriptors](stable/) | One per layer. The launcher retrieves the descriptors needed for an approved repair or for seeding. |

## Updating the data

Edit the relevant component's `publisher` in the manifest for a pack URL
or its top-level `p99` object for the server ZIP. Keep the archive size,
SHA-256 and extraction paths in sync. If installed files change, regenerate
the affected layer metadata and match the resulting catalog to the manifest.
Unchanged layers retain their descriptors and swarms.

Follow the [signing and verification procedure](https://github.com/eq-p99-tools/eq-launcher/blob/main/tools/DATA_RELEASES.md).
Prepare a higher signed version before expiry, even for renewals or
rollbacks. Publish the verified files in one commit to `main`. Git history
preserves previous versions. Changing data inside the supported schema
requires no launcher rebuild.
