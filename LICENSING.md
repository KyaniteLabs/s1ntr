# S1NTR Licensing

S1NTR is open-source software with a dual-licensing model. This document is the plain-language map; `LICENSE` and `LICENSE-APACHE` are the binding legal texts.

## License map

| Component | Paths | License |
|---|---|---|
| S1NTR core (studio, generation engine, server) | `src/` and all paths not listed below | **GNU AGPL-3.0-only** — see `LICENSE` |
| CLI | `bin/` | **Apache-2.0** — see `LICENSE-APACHE` |
| SDK and packages | `packages/` | **Apache-2.0** — see `LICENSE-APACHE` |
| Plugins | `plugins/`, `hermes-plugin/` | **Apache-2.0** — see `LICENSE-APACHE` |

SPDX identifiers: `AGPL-3.0-only` for the core, `Apache-2.0` for CLI/SDK/plugins.

## Why AGPL-3.0-only (not "or later")

The core is licensed under AGPL **version 3 only**, not "or any later version", keeping the license terms pinned to a text we have reviewed. As the sole copyright holder, Kyanite Labs can choose to adopt a future version at its discretion.

## What AGPL means for you

- You may use, modify, and distribute S1NTR commercially and non-commercially, free of charge.
- If you modify S1NTR and offer it to users over a network (e.g., as a hosted service), you must release your modified source under AGPL-3.0-only to those users. Plain personal, internal, or on-device use does not trigger network copyleft.
- Unmodified upstream copies remain subject to standard AGPL source-availability terms on distribution.

## CLI / SDK / plugins boundary

`bin/`, `packages/`, and `plugins/` are Apache-2.0 so integrations stay frictionless. Apache-2.0 is one-way compatible with AGPL: a plugin combined and distributed with the AGPL core is subject to AGPL obligations as a combined work; the plugin standing alone stays Apache-2.0.

## Commercial dual-licensing

Need to embed S1NTR in a closed-source product, run a hosted service without AGPL source obligations, or obtain an enterprise agreement? Commercial licenses with no copyleft obligations are available. Contact Kyanite Labs: licensing@s1ntr.com

## Trademark policy

The open-source licenses above grant **no** rights to the `S1NTR` and `KyaniteLabs` names, logos, or wordmarks. You may truthfully say your product is "built with S1NTR" or "compatible with S1NTR". You may not use the marks as your product name, in a way that implies sponsorship, or to imply affiliation. Forks must be renamed. Questions: trademark@s1ntr.com

## Contributions

External contributions require a signed Contributor License Agreement (CLA) granting Kyanite Labs relicensing rights and a patent grant before merge, preserving the ability to offer S1NTR under both open-source and commercial licenses.

## Third-party components

Bundled third-party software keeps its own licenses, listed in `THIRD_PARTY_NOTICES.md`. Vendored GSAP is proprietary and is **not** included in public releases or npm tarballs.

## Decision record (2026-11-24 / 2026-12-02)

On 2026-11-24, CEO Simon Gonzalez de Cruz decided that S1NTR's CLI (`bin/`), SDK/packages (`packages/`), and plugins (`plugins/`, `hermes-plugin/`) carry **Apache-2.0** permanently, based on the C-suite evidence review (`S1NTR-LICENCE-EVIDENCE-20261124.md`, sha256 `398a7e1cd6829925e1066c59d88eeb485220d6b8ff7d9bc4c1e41506eb26c6a6`). Both `BUSL-1.1` and `MIT` were considered and declined for that grant; because permissive Apache-2.0 rights cannot be clawed back, any earlier 2029 fallback schedule is moot. On 2026-12-02 (PR #2092), S1NTR core (`src/`) was aligned to `AGPL-3.0-only` while preserving `Apache-2.0` (`LICENSE-APACHE`) for `bin/`, `packages/`, `plugins/`, and `hermes-plugin/`.

## NO WARRANTY

S1NTR is provided "as is", without warranty of any kind, to the maximum extent permitted by the applicable license.
