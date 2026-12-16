#!/usr/bin/env bash
# Repository gate: secret / private-data scan + plugin sanity checks.
# Usage: scripts/check.sh            # scan the whole working tree
#        scripts/check.sh --staged   # scan only staged files (pre-commit)
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

mode="${1:-all}"
if [[ "$mode" == "--staged" ]]; then
  files=$(git diff --cached --name-only --diff-filter=ACMR)
else
  files=$(git ls-files --cached --others --exclude-standard)
fi
[[ -z "$files" ]] && { echo "check: nothing to scan"; exit 0; }

fail=0
err() { echo -e "✗ $*" >&2; fail=1; }

# 1. Private data patterns. Allowlist a line by appending: gate:allow
patterns=(
  '\b(10\.[0-9]{1,3}|192\.168|172\.(1[6-9]|2[0-9]|3[01]))\.[0-9]{1,3}\.[0-9]{1,3}\b'   # private IPv4
  '/Users/[A-Za-z0-9._-]+/|/home/[A-Za-z0-9._-]+/'                                      # absolute home paths
  '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.(com|io|net|org|cn)\b'                             # e-mail addresses
  '(^|[^.A-Za-z_])(password|passwd|secret|token|api[_-]?key)["'"'"']?\s*[:=]\s*["'"'"'][^"'"'"'<>{}$ ]{6,}["'"'"']' # hard-coded credentials
  '-----BEGIN [A-Z ]*PRIVATE KEY-----'
)
while IFS= read -r f; do
  [[ -f "$f" ]] || continue
  case "$f" in scripts/check.sh|.gitleaks.toml|*.svg|*.png|*.jpg|*.ico) continue ;; esac
  for p in "${patterns[@]}"; do
    hits=$(grep -nIE "$p" "$f" 2>/dev/null | grep -v 'gate:allow' | grep -vE 'example\.(com|org)|w3\.org|localhost|git@github\.com|noreply@' || true)
    [[ -n "$hits" ]] && err "$f: private data pattern\n$hits"
  done
done <<< "$files"

# 2. gitleaks (default rules + private IPs), if installed. CI always runs it.
if command -v gitleaks >/dev/null 2>&1; then
  if [[ "$mode" == "--staged" ]]; then
    gitleaks protect --staged --config .gitleaks.toml --no-banner --redact || fail=1
  else
    gitleaks detect --source . --config .gitleaks.toml --no-banner --redact --no-git || fail=1
  fi
else
  echo "! gitleaks not installed (brew install gitleaks); using built-in patterns only"
fi

# 3. Plugin sanity: JS syntax, JSON validity, required package fields.
while IFS= read -r f; do
  [[ -f "$f" ]] || continue
  case "$f" in
    *.js|*.mjs) node --check "$f" >/dev/null 2>&1 || err "$f: JavaScript syntax error" ;;
    *.json) node -e 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))' "$f" 2>/dev/null || err "$f: invalid JSON" ;;
  esac
done <<< "$files"
for pkg in plugins/*/package.json; do
  [[ -f "$pkg" ]] || continue
  [[ -f "$(dirname "$pkg")/README.md" ]] || err "$(dirname "$pkg"): missing README.md"
  node -e '
    const p = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))
    const miss = ["name", "version", "exports", "dsh"].filter(k => p[k] === undefined)
    if (miss.length) { console.error(process.argv[1] + ": missing " + miss.join(", ")); process.exit(1) }
  ' "$pkg" || fail=1
done

if [[ $fail -ne 0 ]]; then
  echo -e "\ncheck: FAILED — move real hosts/credentials to your DSH profile or the credential store" >&2
  exit 1
fi
echo "check: ok"
