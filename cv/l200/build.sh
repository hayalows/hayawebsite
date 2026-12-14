#!/bin/sh
set -eu
cd "$(dirname "$0")"
bundle() { esbuild "$@" --bundle --format=esm --minify; }
bundle src/studio.js '--external:/l200/*' '--external:/accra3d/*' --outfile=studio.js
bundle src/accra.js --outfile=pkm-drive.js
bundle ../accra3d/scene.js '--external:./engine.min.js*' '--external:./motion.js*' '--external:./drive-mode.js*' --outfile=../accra3d/city.min.js
esbuild ../accra3d/engine.js --alias:three=three128 --bundle --minify --outfile=../accra3d/engine.min.js
