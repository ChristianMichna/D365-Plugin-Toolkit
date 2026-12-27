#!/bin/bash
# Builds the package where there is no .NET SDK, which the helper needs: the machines of Cloudflare come without one.
set -euo pipefail

if ! command -v dotnet >/dev/null; then
    export DOTNET_ROOT="$HOME/.dotnet"
    export PATH="$DOTNET_ROOT:$PATH"
    # The script brings no ICU, and without it dotnet would not start. The build needs no language.
    export DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1
    curl -sSfL https://dot.net/v1/dotnet-install.sh | bash -s -- --channel 8.0 --install-dir "$DOTNET_ROOT" --no-path
fi

npm run marketplace
