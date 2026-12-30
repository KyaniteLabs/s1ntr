# Source for p5.js and p5.sound

Object files in this directory: `p5.min.js` (LGPL-2.1), `p5.sound.min.js` (MIT)

Licence: LGPL-2.1 for p5.js; MIT for p5.sound. These files are unmodified copies of the published npm package
(byte source of record); their sha256 pins are in `vendor/manifest.json`.

## Corresponding source

The complete upstream source at the exact commit these files were published
from ships with this package at:

    vendor/source/p5.js-37d3324.tar.gz

Upstream: https://github.com/processing/p5.js at commit `37d3324b457b177319ed65468201f2806a66eff5`.
Archive sha256, size and how it was produced: `vendor/source/SOURCES.json`.

## Rebuilding

Unpack the archive, then: npm install, then npm run build (grunt build); the output is lib/p5.min.js.
The commit is the tag `v1.9.0`. p5.sound.min.js is committed prebuilt at
lib/addons/p5.sound.min.js in this tree (upstream: https://github.com/processing/p5.js-sound, tag v1.0.1).

Rebuilding is optional: the published npm tarball for this version holds the
same bytes as the files here. To use a modified build, replace the file in
this directory with your own output: wrapped artifacts load it from this
path, so no other S1NTR file needs to change.
