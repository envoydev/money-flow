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

# Inside the target folder, so the last step is a rename and a failed run leaves the old files alone.
work_dir="$(mktemp -d "$tls_dir/.new.XXXXXX")"
trap 'rm -rf "$work_dir"' EXIT

# A new CA means every phone must trust it again, so an existing one is kept.
if [[ -e "$tls_dir/ca.key" && -e "$tls_dir/ca.crt" ]]; then
  echo "kept $tls_dir/ca.crt"
elif [[ -e "$tls_dir/ca.key" || -e "$tls_dir/ca.crt" ]]; then
  echo "only one of ca.key and ca.crt is in $tls_dir: restore the other one, or remove both to make a new CA" >&2
  exit 1
else
  openssl genrsa -out "$work_dir/ca.key" 3072
  printf 'basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n' >"$work_dir/ca.ext"
  openssl req -new -key "$work_dir/ca.key" -subj "/CN=Money Flow Home Root CA" -out "$work_dir/ca.csr"
  openssl x509 -req -sha256 -days 3650 -in "$work_dir/ca.csr" -signkey "$work_dir/ca.key" \
    -extfile "$work_dir/ca.ext" -out "$work_dir/ca.crt"
  chmod 600 "$work_dir/ca.key"
  chmod 644 "$work_dir/ca.crt"
  mv "$work_dir/ca.key" "$work_dir/ca.crt" "$tls_dir/"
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

openssl genrsa -out "$work_dir/server.key" 2048
chmod 600 "$work_dir/server.key"
openssl req -new -key "$work_dir/server.key" -subj "/CN=Money Flow server" -out "$work_dir/server.csr"
openssl x509 -req -sha256 -days 825 -in "$work_dir/server.csr" \
  -CA "$tls_dir/ca.crt" -CAkey "$tls_dir/ca.key" -CAcreateserial -CAserial "$work_dir/ca.srl" \
  -extfile "$work_dir/server.ext" -out "$work_dir/server.crt"
chmod 644 "$work_dir/server.crt"
mv "$work_dir/server.key" "$work_dir/server.crt" "$tls_dir/"

echo "wrote $tls_dir/server.crt"
echo "SANs: $san_list"
openssl x509 -in "$tls_dir/server.crt" -noout -enddate
echo "CA to trust on each device: $tls_dir/ca.crt"
