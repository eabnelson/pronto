#!/bin/bash
# Only run on an ephemeral GitHub-hosted Mac. Probe and release use separate
# keychains so the build itself never has access to a signing identity.
set -euo pipefail
test "${GITHUB_ACTIONS:-}" = true
test "${RUNNER_OS:-}" = macOS
private="$(mktemp -d "$RUNNER_TEMP/sign.XXXXXXXX")"
keychain="$private/signing.keychain-db"
cleanup_signing() {
  security delete-keychain "$keychain" 2>/dev/null || true
  rm -rf "$private"
}
trap cleanup_signing EXIT

echo "Verifying and converting the signing archive"
export TEMP_PASSWORD
TEMP_PASSWORD="$(openssl rand -hex 32)"
printf %s "$CERTIFICATE" | base64 -D | /usr/bin/openssl pkcs12 \
  -passin env:CERTIFICATE_PASSWORD -aes256 -passout env:TEMP_PASSWORD -out "$private/identity.pem"
/usr/bin/openssl pkcs12 -export -in "$private/identity.pem" -passin env:TEMP_PASSWORD -passout env:TEMP_PASSWORD \
  -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1 -out "$private/import.p12"
unset CERTIFICATE CERTIFICATE_PASSWORD

echo "Creating the runner signing keychain"
security create-keychain -p "$TEMP_PASSWORD" "$keychain"
security set-keychain-settings -lut 3600 "$keychain"
security unlock-keychain -p "$TEMP_PASSWORD" "$keychain"
keychains=("$keychain")
while IFS= read -r existing; do
  if [[ -n "$existing" && "$existing" != "$keychain" ]]; then
    keychains+=("$existing")
  fi
done < <(security list-keychains -d user | sed -E 's/^[[:space:]]*"//; s/"[[:space:]]*$//')
security list-keychains -d user -s "${keychains[@]}"
echo "Importing certificate and private key"
security import "$private/import.p12" -k "$keychain" -f pkcs12 -P "$TEMP_PASSWORD" -T /usr/bin/codesign
echo "Setting codesign access"
security set-key-partition-list -S apple-tool:,apple: -s -k "$TEMP_PASSWORD" "$keychain" >/dev/null
unset TEMP_PASSWORD
echo "Checking for a valid Developer ID identity"
identity="$(security find-identity -v -p codesigning "$keychain" | awk '/Developer ID Application:/{print $2; exit}')"
test -n "$identity"
if [[ "$1" = probe ]]; then
  echo "Testing the signing identity on a disposable binary"
  cp /usr/bin/true "$private/probe"
  codesign --force --timestamp=none --keychain "$keychain" --sign "$identity" "$private/probe"
  codesign --verify --strict "$private/probe"
fi
