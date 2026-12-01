#!/usr/bin/env bash
set -euo pipefail
umask 077

data_dir="${XDG_DATA_HOME:-$HOME/.local/share}/delivest-mobile"
signing_dir="$data_dir/signing"
environment_file="$signing_dir/demo.env"

if [[ ! -f "$environment_file" ]]; then
  if [[ -e "$signing_dir" ]]; then
    printf 'Signing directory has no demo.env: %s\n' "$signing_dir" >&2
    exit 1
  fi
  mkdir -p "$data_dir"
  pending=$(mktemp -d "$data_dir/.signing.XXXXXX")
  trap 'rm -rf -- "$pending"' EXIT
  {
    for profile in A B; do
      prefix="DELIVEST_DEMO_$profile"
      filename="demo-${profile,,}.p12"
      export DELIVEST_TEST_KEY_PASSWORD="$(openssl rand -hex 24)"
      "${JAVA_HOME:+$JAVA_HOME/bin/}keytool" -genkeypair -noprompt \
        -keystore "$pending/$filename" -storetype PKCS12 -alias delivest \
        -storepass:env DELIVEST_TEST_KEY_PASSWORD -keypass:env DELIVEST_TEST_KEY_PASSWORD \
        -keyalg RSA -keysize 2048 -validity 3650 -dname "CN=Delivest Demo $profile" >&2
      printf 'export %s_KEYSTORE=%q\n' "$prefix" "$signing_dir/$filename"
      printf 'export %s_STORE_PASSWORD=%q\n' "$prefix" "$DELIVEST_TEST_KEY_PASSWORD"
      printf 'export %s_KEY_PASSWORD=%q\n' "$prefix" "$DELIVEST_TEST_KEY_PASSWORD"
    done
    unset DELIVEST_TEST_KEY_PASSWORD
  } > "$pending/demo.env"
  mv -T -- "$pending" "$signing_dir"
fi

printf '%s\n' "$environment_file"
