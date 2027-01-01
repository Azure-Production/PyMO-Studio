#!/usr/bin/env bash
set -euo pipefail

# Build YukimiScript 0.8.3, as shipped by 26.0 on Windows, using supported .NET.
arch=${1:-}
case "$arch" in
  arm64) macho_arch=arm64 ;;
  x64) macho_arch=x86_64 ;;
  *) echo 'Usage: bash tools/build-macos-tools.sh {arm64|x64} [output-directory]' >&2; exit 2 ;;
esac

if [[ $(uname -s) != Darwin || $(uname -m) != "$macho_arch" ]]; then
  echo "Build and test $arch on a matching macOS runner." >&2
  exit 2
fi

repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
out=${2:-"$repo/build/macos-tools/$arch"}
mkdir -p -- "$out"
out=$(cd -- "$out" && pwd -P)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/pymo-macos-tools.XXXXXX")
trap 'rm -rf -- "$scratch"' EXIT

version=0.8.3
archive_hash=435847a377d24d281fd8f67e37864c41c4d777dfdf0065b1c4bc3fc92ab55db4
curl --fail --silent --show-error --location --retry 3 --max-time 120 \
  "https://codeload.github.com/Strrationalism/YukimiScript/tar.gz/refs/tags/v$version" \
  -o "$scratch/yukimiscript.tar.gz"
printf '%s  %s\n' "$archive_hash" "$scratch/yukimiscript.tar.gz" | shasum -a 256 --check
prefix="YukimiScript-$version"
tar -xzf "$scratch/yukimiscript.tar.gz" -C "$scratch" \
  "$prefix/LICENSE" "$prefix/YukimiScript.CommandLineTool" \
  "$prefix/YukimiScript.CodeGen" "$prefix/YukimiScript.Parser"
src="$scratch/$prefix"

compiler="$src/YukimiScript.CommandLineTool/YukimiScript.CommandLineTool.fsproj"
codegen="$src/YukimiScript.CodeGen/YukimiScript.CodeGen.fsproj"
for project in "$compiler" "$codegen"; do
  sed 's/<TargetFramework>net6\.0<\/TargetFramework>/<TargetFramework>net10.0<\/TargetFramework>/' \
    "$project" > "$project.new"
  mv -- "$project.new" "$project"
done

stage="$scratch/output"
mkdir -p -- "$stage"
dotnet publish "$compiler" --configuration Release --runtime "osx-$arch" \
  --self-contained true --output "$stage/ykmc-runtime" \
  -p:PackAsTool=false -p:DebugType=None -p:RestorePackagesPath="$scratch/packages"

cat > "$stage/ykmc" <<'LAUNCHER'
#!/bin/sh
set -eu
tools=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)
exec "$tools/ykmc-runtime/YukimiScript.CommandLineTool" "$@"
LAUNCHER
chmod 755 "$stage/ykmc"
lipo "$stage/ykmc-runtime/YukimiScript.CommandLineTool" -verify_arch "$macho_arch"

# Preserve the compiler and .NET runtime licenses.
cp -- "$src/LICENSE" "$stage/YukimiScript-LICENSE.txt"
printf 'YukimiScript %s built for macOS using .NET 10.\nSource: https://github.com/Strrationalism/YukimiScript/tree/v%s\n' \
  "$version" "$version" > "$stage/YukimiScript-NOTICES.txt"
for runtime in "$scratch/packages/microsoft.netcore.app.runtime.osx-$arch"/*; do
  cp -- "$runtime/LICENSE.TXT" "$stage/dotnet-LICENSE.txt"
  cp -- "$runtime/THIRD-PARTY-NOTICES.TXT" "$stage/dotnet-THIRD-PARTY-NOTICES.txt"
done
# The FSharp.Core NuGet package carries publisher attribution and an MIT expression.
for fsharp in "$scratch/packages/fsharp.core"/*; do
  cp -- "$fsharp/fsharp.core.nuspec" "$stage/FSharp.Core.nuspec"
done
sed 's/Copyright (c) .NET Foundation and Contributors/Copyright (c) Microsoft Corporation./' \
  "$stage/dotnet-LICENSE.txt" > "$stage/FSharp.Core-LICENSE.txt"

printf '%s\n' '- scene "start"' 'macOS smoke.' > "$scratch/start.ykm"
YKM_LIB_PATH="$repo/vendor-yukimi" "$stage/ykmc" "$scratch/start.ykm" \
  --target-pymo "$scratch/start.txt" "-L$repo/vendor-yukimi" -lpymo -g
grep -Fx '#say macOS smoke.' "$scratch/start.txt"
cp -R -- "$stage/." "$out/"
printf 'Verified native YukimiScript %s for macOS %s: %s\n' "$version" "$arch" "$out"
