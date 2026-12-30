# Corresponding source for vendored copyleft libraries

S1NTR ships three browser libraries under copyleft licences in `vendor/`:
hydra-synth (AGPL-3.0), @strudel/web (AGPL-3.0-or-later) and p5.js
(LGPL-2.1). This directory holds the complete upstream source for each, at
the exact commit its published build came from:

| Archive | Covers | Upstream commit |
|---|---|---|
| `hydra-synth-3dda975.tar.gz` | `vendor/hydra-synth/1.3.10/` | ojack/hydra-synth `3dda975` |
| `strudel-f610965.tar.gz` | `vendor/strudel-web/1.3.0/` | uzu/strudel `f610965` (tag `@strudel/web@1.3.0`) |
| `p5.js-37d3324.tar.gz` | `vendor/p5/1.9.0/` | processing/p5.js `37d3324` (tag `v1.9.0`) |

`SOURCES.json` records each archive's sha256, size, licence, upstream URL
and the command that produced it. A `SOURCE.md` beside each object file
explains how to rebuild it. S1NTR does not modify these libraries.
