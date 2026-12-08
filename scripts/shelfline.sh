#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ ! -f .pitchfork-webapp-port ]]; then
    echo "The dev webapp is not running. Run: pitchfork start webapp" >&2
    exit 1
fi

if ! command -v shelfline >/dev/null 2>&1; then
    echo "shelfline is not installed. Run: mise install, then: mise run shelfline" >&2
    exit 1
fi

port="$(cat .pitchfork-webapp-port)"
config_dir="tmp/shelfline"
umask 077
mkdir -p "$config_dir/library"

cat > "$config_dir/config.json" <<JSON
{
  "library_path": "$config_dir/library",
  "catalogs": [
    {
      "name": "Corpus",
      "url": "http://127.0.0.1:${port}/opds",
      "auth": {
        "username": "alice@example.com",
        "password": "password123"
      }
    }
  ],
  "preferences": {
    "covers": { "display": "off" }
  }
}
JSON

exec shelfline --config "$config_dir/config.json"
