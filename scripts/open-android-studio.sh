#!/usr/bin/env bash
set -euo pipefail

profile="${1:-demo-a}"
if [[ $# -gt 1 || ( "$profile" != demo-a && "$profile" != demo-b ) ]]; then
  printf 'Usage: %s [demo-a|demo-b]\n' "${0##*/}" >&2
  exit 2
fi

project_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
export DELIVEST_PROFILE="$project_root/profiles/$profile.json"
export DELIVEST_BUILD_TYPE=debug

if [[ -z "${ANDROID_HOME:-}" ]]; then
  export ANDROID_HOME="${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}"
fi
if [[ ! -d "$ANDROID_HOME" ]]; then
  printf 'Android SDK not found at %s; set ANDROID_HOME.\n' "$ANDROID_HOME" >&2
  exit 1
fi

# The signing file is generated locally and contains shell export statements.
source "$("$project_root/scripts/prepare-demo-signing.sh")"
(cd -- "$project_root" && npm run android -- "$profile" validate)

studio_bin="${ANDROID_STUDIO_BIN:-}"
if [[ -z "$studio_bin" && -n "${ANDROID_STUDIO_HOME:-}" ]]; then
  studio_bin="$ANDROID_STUDIO_HOME/bin/studio.sh"
fi
if [[ -z "$studio_bin" ]]; then
  for candidate in \
    "$HOME/.local/opt/android-studio/bin/studio.sh" \
    "$HOME/android-studio/bin/studio.sh" \
    /opt/android-studio/bin/studio.sh; do
    if [[ -x "$candidate" ]]; then
      studio_bin="$candidate"
      break
    fi
  done
fi
if [[ -z "$studio_bin" || ! -x "$studio_bin" ]]; then
  printf 'Android Studio launcher not found; set ANDROID_STUDIO_BIN to its executable bin/studio.sh.\n' >&2
  exit 1
fi

exec "$studio_bin" "$project_root/android"
