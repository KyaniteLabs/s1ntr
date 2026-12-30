# Source for @strudel/web

Object files in this directory: `strudel-web.js`, `assets/clockworker-ZDiUtESR.js`

Licence: AGPL-3.0-or-later. These files are unmodified copies of the published npm package
(byte source of record); their sha256 pins are in `vendor/manifest.json`.

## Corresponding source

The complete upstream source at the exact commit these files were published
from ships with this package at:

    vendor/source/strudel-f610965.tar.gz

Upstream: https://codeberg.org/uzu/strudel at commit `f610965f4332837febe45743105da170e8b331ed`.
Archive sha256, size and how it was produced: `vendor/source/SOURCES.json`.

## Rebuilding

Unpack the archive, then: pnpm install at the repository root, then pnpm --filter @strudel/web build (vite build); the output is packages/web/dist/index.js and packages/web/dist/assets/clockworker-*.js.
The commit is the tag `@strudel/web@1.3.0`. The bundle embeds @strudel/core, mini, tonal,
transpiler and webaudio, so the whole monorepo at that commit is the source.

Rebuilding is optional: the published npm tarball for this version holds the
same bytes as the files here. To use a modified build, replace the file in
this directory with your own output: wrapped artifacts load it from this
path, so no other S1NTR file needs to change.
