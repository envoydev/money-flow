#!/usr/bin/env bash
# Creates the home root CA once, then regenerates the server certificate in private/secrets/tls/ (or $MONEY_FLOW_SECRETS/tls/).
# Usage: docker/make-certs.sh [extra-name-or-ip ...]
set -Eeuo pipefail
umask 077

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
secrets_dir="${MONEY_FLOW_SECRETS:-$root/private/secrets}"
tls_dir="$secrets_dir/tls"

mkdir -p "$tls_dir"
chmod 700 "$secrets_dir" "$tls_dir"

work_dir="$(mktemp -d)"
trap 'rm -rf "$work_dir"' EXIT

# A new CA means every phone must trust it again, so an existing one is kept.
if [[ -e "$tls_dir/ca.key" && -e "$tls_dir/ca.crt" ]]; then
  echo "kept $tls_dir/ca.crt"
else
  openssl genrsa -out "$tls_dir/ca.key" 3072 2>/dev/null
  printf 'basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n' >"$work_dir/ca.ext"
  openssl req -new -key "$tls_dir/ca.key" -subj "/CN=MoneyFlow Home Root CA" -out "$work_dir/ca.csr"
  openssl x509 -req -sha256 -days 3650 -in "$work_dir/ca.csr" -signkey "$tls_dir/ca.key" \
    -extfile "$work_dir/ca.ext" -out "$tls_dir/ca.crt" 2>/dev/null
  chmod 600 "$tls_dir/ca.key"
  chmod 644 "$tls_dir/ca.crt"
  echo "wrote $tls_dir/ca.crt"
fi

sans=("DNS:localhost" "IP:127.0.0.1")

if local_host_name="$(scutil --get LocalHostName 2>/dev/null)" && [[ -n "$local_host_name" ]]; then
  sans+=("DNS:${local_host_name}.local")
else
  echo "skipped: scutil --get LocalHostName returned nothing" >&2
fi

if lan_ip="$(ipconfig getifaddr en0 2>/dev/null)" && [[ -n "$lan_ip" ]]; then
  sans+=("IP:$lan_ip")
else
  echo "skipped: ipconfig getifaddr en0 returned nothing" >&2
fi

for extra in "$@"; do
  if [[ "$extra" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ || "$extra" == *:* ]]; then
    sans+=("IP:$extra")
  else
    sans+=("DNS:$extra")
  fi
done

san_list="$(IFS=,; echo "${sans[*]}")"

printf 'basicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=%s\n' \
  "$san_list" >"$work_dir/server.ext"

openssl genrsa -out "$tls_dir/server.key" 2048 2>/dev/null
chmod 600 "$tls_dir/server.key"
openssl req -new -key "$tls_dir/server.key" -subj "/CN=MoneyFlow server" -out "$work_dir/server.csr"
openssl x509 -req -sha256 -days 825 -in "$work_dir/server.csr" \
  -CA "$tls_dir/ca.crt" -CAkey "$tls_dir/ca.key" -CAcreateserial -CAserial "$work_dir/ca.srl" \
  -extfile "$work_dir/server.ext" -out "$tls_dir/server.crt" 2>/dev/null
chmod 644 "$tls_dir/server.crt"

echo "wrote $tls_dir/server.crt"
echo "SANs: $san_list"
openssl x509 -in "$tls_dir/server.crt" -noout -enddate
echo "CA to trust on each device: $tls_dir/ca.crt"
