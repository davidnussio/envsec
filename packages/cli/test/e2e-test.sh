#!/usr/bin/env bash
#
# envsec — End-to-End Integration Test
#
# Testa il ciclo completo: add, get, list, search, env-file, load, delete, run, cmd.
# Usa contesti dedicati "test.e2e" / "test.e2e-second" per non interferire con dati reali.
# Alla fine pulisce tutto e verifica che non rimangano segreti orfani.
#
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
if [[ -n "${ENVSEC_E2E_CLI:-}" ]]; then
  CLI="$ENVSEC_E2E_CLI"
  export ENVSEC_E2E_ISOLATED="${ENVSEC_E2E_ISOLATED:-0}"
else
  CLI="$SCRIPT_DIR/e2e-main.mjs"
  export ENVSEC_E2E_ISOLATED=1
fi
CTX="test.e2e"
CTX2="test.e2e-second"
PASS=0
FAIL=0

# ─── Helpers ──────────────────────────────────────────────────────────────────

cleanup_secrets() {
  for key in db.password api.token special.chars special.emoji special.utf8 stale.secret; do
    node "$CLI" -c "$CTX" delete -y "$key" >/dev/null 2>&1 || true
  done
  for key in redis.host redis.port redis.password smtp.user smtp.pass smtp.host db.password; do
    node "$CLI" -c "$CTX2" delete -y "$key" >/dev/null 2>&1 || true
  done
  node "$CLI" -c "test.e2e-all" delete --all -y >/dev/null 2>&1 || true
  node "$CLI" -c "test.e2e-expiry" delete --all -y >/dev/null 2>&1 || true
  node "$CLI" -c "test.e2e-rename" delete --all -y >/dev/null 2>&1 || true
  node "$CLI" -c "test.e2e-move-src" delete --all -y >/dev/null 2>&1 || true
  node "$CLI" -c "test.e2e-move-dst" delete --all -y >/dev/null 2>&1 || true
  node "$CLI" -c "test.e2e-copy-src" delete --all -y >/dev/null 2>&1 || true
  node "$CLI" -c "test.e2e-copy-dst" delete --all -y >/dev/null 2>&1 || true
  node "$CLI" -c "test.e2e-secret" delete --all -y >/dev/null 2>&1 || true
  node "$CLI" -c "e2e-rescue-app.dev" delete --all -y >/dev/null 2>&1 || true
  node "$CLI" -c "test.e2e-roundtrip" delete --all -y >/dev/null 2>&1 || true
  node "$CLI" -c "test.e2e-json" delete --all -y >/dev/null 2>&1 || true
  node "$CLI" -c "test.e2e-names" delete --all -y >/dev/null 2>&1 || true
  node "$CLI" -c "test.e2e-names2" delete --all -y >/dev/null 2>&1 || true
  node "$CLI" -c "test.e2e-clash" delete --all -y >/dev/null 2>&1 || true
  node "$CLI" -c "test.e2e-json2" delete --all -y >/dev/null 2>&1 || true
  node "$CLI" -c "test.e2e-roundtrip2" delete --all -y >/dev/null 2>&1 || true
  node "$CLI" -c "e2e-rescue-app.prod" delete --all -y >/dev/null 2>&1 || true
  node "$CLI" -c "e2e-rescue-git.dev" delete --all -y >/dev/null 2>&1 || true
  node "$CLI" -c "e2e-rescue-git.prod" delete --all -y >/dev/null 2>&1 || true
  node "$CLI" -c "e2e-rescue-dup.dev" delete --all -y >/dev/null 2>&1 || true
  node "$CLI" -c "e2e-rescue-bom.dev" delete --all -y >/dev/null 2>&1 || true
  node "$CLI" cmd delete "test-echo" >/dev/null 2>&1 || true
  node "$CLI" cmd delete "test-multi" >/dev/null 2>&1 || true
}

TMPDIR_TEST=$(mktemp -d)
export ENVSEC_DB="$TMPDIR_TEST/store.sqlite"
export ENVSEC_E2E_KEYCHAIN="$TMPDIR_TEST/keychain.json"
trap 'cleanup_secrets; rm -rf "$TMPDIR_TEST"' EXIT

cleanup_secrets

green()  { printf "\033[32m%s\033[0m\n" "$1"; }
red()    { printf "\033[31m%s\033[0m\n" "$1"; }

assert_eq() {
  local name="$1" expected="$2" actual="$3"
  if [[ "$expected" == "$actual" ]]; then
    green "  ✓ $name"; ((PASS++))
  else
    red "  ✗ $name"; red "    expected: '$expected'"; red "    actual:   '$actual'"; ((FAIL++))
  fi
}

assert_contains() {
  local name="$1" needle="$2" haystack="$3"
  if [[ "$haystack" == *"$needle"* ]]; then
    green "  ✓ $name"; ((PASS++))
  else
    red "  ✗ $name"; red "    expected to contain: '$needle'"; red "    got: '$haystack'"; ((FAIL++))
  fi
}

assert_not_contains() {
  local name="$1" needle="$2" haystack="$3"
  if [[ "$haystack" != *"$needle"* ]]; then
    green "  ✓ $name"; ((PASS++))
  else
    red "  ✗ $name"; red "    should NOT contain: '$needle'"; ((FAIL++))
  fi
}

assert_exit() {
  local name="$1" expected="$2" actual="$3"
  if [[ "$expected" == "$actual" ]]; then
    green "  ✓ $name"; ((PASS++))
  else
    red "  ✗ $name"; red "    expected exit: $expected, got: $actual"; ((FAIL++))
  fi
}

# Cattura solo stdout (stderr va a /dev/null)
run_ok() { node "$CLI" "$@" 2>/dev/null; }

# Cattura stdout+stderr insieme (per verificare messaggi di errore)
run_all() { node "$CLI" "$@" 2>&1; }


echo ""
echo "═══════════════════════════════════════════════════════════════"
echo "  envsec — End-to-End Integration Test"
echo "═══════════════════════════════════════════════════════════════"

# ─── 1. ADD & GET ────────────────────────────────────────────────────────────
echo ""
echo "── 1. ADD & GET ──"

out=$(run_ok -c "$CTX" add db.password -v "supersecret123")
assert_contains "add: conferma" "stored" "$out"

out=$(run_ok -c "$CTX" get db.password)
assert_eq "get: valore corretto" "supersecret123" "$out"

run_ok -c "$CTX" add api.token -v "tok_abc_999" >/dev/null
out=$(run_ok -c "$CTX" get api.token)
assert_eq "get: secondo segreto" "tok_abc_999" "$out"

# Sovrascrittura
run_ok -c "$CTX" add db.password -v "newpassword" >/dev/null
out=$(run_ok -c "$CTX" get db.password)
assert_eq "add: sovrascrittura" "newpassword" "$out"

# Caratteri speciali
run_ok -c "$CTX" add special.chars -v 'p@ss w0rd!#$%' >/dev/null
out=$(run_ok -c "$CTX" get special.chars)
assert_eq "get: caratteri speciali" 'p@ss w0rd!#$%' "$out"

# Non-ASCII / emoji (macOS security returns hex for these)
run_ok -c "$CTX" add special.emoji -v "hello ⭐ world 🚀" >/dev/null
out=$(run_ok -c "$CTX" get special.emoji)
assert_eq "get: emoji value decoded" "hello ⭐ world 🚀" "$out"

run_ok -c "$CTX" add special.utf8 -v "café résumé naïve" >/dev/null
out=$(run_ok -c "$CTX" get special.utf8)
assert_eq "get: accented chars" "café résumé naïve" "$out"

# ─── 1b. GET --quiet ──────────────────────────────────────────────────────────
echo ""
echo "── 1b. GET --quiet ──"

out=$(run_ok -c "$CTX" get -q db.password)
assert_eq "get -q: only value" "newpassword" "$out"

out=$(run_ok -c "$CTX" get --quiet api.token)
assert_eq "get --quiet: only value" "tok_abc_999" "$out"

# ─── 2. LIST ─────────────────────────────────────────────────────────────────
echo ""
echo "── 2. LIST ──"

out=$(run_ok -c "$CTX" list)
assert_contains "list: db.password" "db.password" "$out"
assert_contains "list: api.token" "api.token" "$out"
assert_contains "list: special.chars" "special.chars" "$out"
assert_contains "list: summary count" "5 secrets in $CTX" "$out"

out=$(run_ok list)
assert_contains "list contesti: test.e2e" "test.e2e" "$out"

out=$(run_ok -c "$CTX" --json list)
assert_contains "list --json: array" "[" "$out"
assert_contains "list --json: chiave" "db.password" "$out"

# ─── 3. SEARCH ───────────────────────────────────────────────────────────────
echo ""
echo "── 3. SEARCH ──"

out=$(run_ok -c "$CTX" search "db*")
assert_contains "search: db.password" "db.password" "$out"
assert_not_contains "search: no api.token" "api.token" "$out"

out=$(run_ok -c "$CTX" search "*token*")
assert_contains "search wildcard: api.token" "api.token" "$out"

out=$(run_ok search "test*")
assert_contains "search contesti: test.e2e" "test.e2e" "$out"

# ─── 4. ENV-FILE ─────────────────────────────────────────────────────────────
echo ""
echo "── 4. ENV-FILE ──"

ENV_OUT="$TMPDIR_TEST/test.env"
out=$(run_ok -c "$CTX" env-file -o "$ENV_OUT")
assert_contains "env-file: scritto" "Written" "$out"

env_content=$(cat "$ENV_OUT")
assert_contains "env-file: DB_PASSWORD" 'DB_PASSWORD="newpassword"' "$env_content"
assert_contains "env-file: API_TOKEN" 'API_TOKEN="tok_abc_999"' "$env_content"
assert_contains "env-file: quotato" '"' "$env_content"

# ─── 4b. ENV (export to stdout) ──────────────────────────────────────────────
echo ""
echo "── 4b. ENV ──"

# Default (bash) export
out=$(run_ok -c "$CTX" env)
assert_contains "env: bash export db.password" "export DB_PASSWORD=" "$out"
assert_contains "env: bash export api.token" "export API_TOKEN=" "$out"
assert_contains "env: bash value" "newpassword" "$out"

# Explicit --shell bash
out=$(run_ok -c "$CTX" env --shell bash)
assert_contains "env --shell bash: export" "export DB_PASSWORD=" "$out"

# --shell fish
out=$(run_ok -c "$CTX" env --shell fish)
assert_contains "env --shell fish: set -gx" "set -gx DB_PASSWORD" "$out"

# --shell powershell
out=$(run_ok -c "$CTX" env --shell powershell)
assert_contains "env --shell powershell: \$env:" '$env:DB_PASSWORD' "$out"

# --unset (bash)
out=$(run_ok -c "$CTX" env --unset)
assert_contains "env --unset bash: unset" "unset DB_PASSWORD" "$out"
assert_contains "env --unset bash: unset api" "unset API_TOKEN" "$out"

# --unset --shell fish
out=$(run_ok -c "$CTX" env --unset --shell fish)
assert_contains "env --unset fish: set -e" "set -e DB_PASSWORD" "$out"

# --unset --shell powershell
out=$(run_ok -c "$CTX" env --unset --shell powershell)
assert_contains "env --unset powershell: Remove-Item" "Remove-Item" "$out"

# Empty context
ec=0
out=$(run_all -c "nonexistent.ctx.e2e" env 2>&1) || ec=$?
assert_contains "env: empty context message" "No secrets" "$out"

# ─── 5. LOAD ─────────────────────────────────────────────────────────────────
echo ""
echo "── 5. LOAD ──"

LOAD_ENV="$TMPDIR_TEST/load-test.env"
cat > "$LOAD_ENV" << 'ENVEOF'
# Comment — should be ignored
REDIS_HOST=localhost
REDIS_PORT=6379
REDIS_PASSWORD=r3d1s_s3cr3t

SMTP_USER=mailer@example.com
SMTP_PASS="quoted value with spaces"
export SMTP_HOST=smtp.example.com # inline comment
ENVEOF

out=$(run_ok -c "$CTX2" load -i "$LOAD_ENV")
assert_contains "load: done" "Done" "$out"
assert_contains "load: added" "added" "$out"

out=$(run_ok -c "$CTX2" get redis.host)
assert_eq "load: redis.host" "localhost" "$out"

out=$(run_ok -c "$CTX2" get redis.port)
assert_eq "load: redis.port" "6379" "$out"

out=$(run_ok -c "$CTX2" get redis.password)
assert_eq "load: redis.password" "r3d1s_s3cr3t" "$out"

out=$(run_ok -c "$CTX2" get smtp.user)
assert_eq "load: smtp.user" "mailer@example.com" "$out"

out=$(run_ok -c "$CTX2" get smtp.pass)
assert_eq "load: smtp.pass (quoted)" "quoted value with spaces" "$out"

out=$(run_ok -c "$CTX2" get smtp.host)
assert_eq "load: export prefix and inline comment" "smtp.example.com" "$out"

# env-file → load round trip keeps escapes and newlines intact
ROUNDTRIP_VALUE=$'line1\nline2 "quoted" back\\slash'
ROUNDTRIP_ENV="$TMPDIR_TEST/roundtrip.env"
run_ok -c "test.e2e-roundtrip" add multi.line -v "$ROUNDTRIP_VALUE" >/dev/null
run_ok -c "test.e2e-roundtrip" env-file -o "$ROUNDTRIP_ENV" >/dev/null
run_ok -c "test.e2e-roundtrip2" load -i "$ROUNDTRIP_ENV" >/dev/null
out=$(run_ok -c "test.e2e-roundtrip2" get -q multi.line)
assert_eq "load: env-file round trip" "$ROUNDTRIP_VALUE" "$out"
run_ok -c "test.e2e-roundtrip" delete --all -y >/dev/null || true
run_ok -c "test.e2e-roundtrip2" delete --all -y >/dev/null || true

# Without --force: should skip duplicates
out=$(run_ok -c "$CTX2" load -i "$LOAD_ENV")
assert_contains "load no-force: skip" "skipped" "$out"

# With --force: should overwrite
out=$(run_ok -c "$CTX2" load -i "$LOAD_ENV" -f)
assert_contains "load --force: overwritten" "overwritten" "$out"

# JSON: keys as written, nested objects flattened with dots
CTX_JSON="test.e2e-json"
LOAD_JSON="$TMPDIR_TEST/load-test.json"
cat > "$LOAD_JSON" << 'JSONEOF'
{
  "api.token": "tok_json_1",
  "PLAIN_NAME": "kept as written",
  "db": { "password": "p@ss \"quoted\"\nline2", "port": 5432 }
}
JSONEOF

out=$(run_ok -c "$CTX_JSON" load -i "$LOAD_JSON")
assert_contains "load json: summary" "4" "$out"
assert_contains "load json: added" "added" "$out"

out=$(run_ok -c "$CTX_JSON" get -q api.token)
assert_eq "load json: flat key" "tok_json_1" "$out"

out=$(run_ok -c "$CTX_JSON" get -q PLAIN_NAME)
assert_eq "load json: key used as written" "kept as written" "$out"

out=$(run_ok -c "$CTX_JSON" get -q db.password)
assert_eq "load json: nested key, escapes and newline" $'p@ss "quoted"\nline2' "$out"

out=$(run_ok -c "$CTX_JSON" get -q db.port)
assert_eq "load json: number stored as text" "5432" "$out"

out=$(run_ok -c "$CTX_JSON" load -i "$LOAD_JSON")
assert_contains "load json no-force: skip" "4" "$out"
assert_contains "load json no-force: skipped" "skipped" "$out"

# stdin, with the format detected from the content
out=$(printf '{"from.stdin":"piped"}' | run_ok -c "$CTX_JSON" load -i -)
assert_contains "load json stdin: added" "added" "$out"
out=$(run_ok -c "$CTX_JSON" get -q from.stdin)
assert_eq "load json stdin: value" "piped" "$out"

out=$(printf 'DOTENV_STDIN=also-piped\n' | run_ok -c "$CTX_JSON" load -i -)
out=$(run_ok -c "$CTX_JSON" get -q dotenv.stdin)
assert_eq "load dotenv stdin: value" "also-piped" "$out"

# share --json payload shape
out=$(printf '{"context":"x","secrets":[{"key":"shared.key","value":"shared"}]}' | run_ok -c "$CTX_JSON" load -i - --format json)
out=$(run_ok -c "$CTX_JSON" get -q shared.key)
assert_eq "load json: share --json payload" "shared" "$out"

# An invalid key stops the import before anything is written
ec=0
out=$(printf '{"good.key":"1","bad key!":"2"}' | run_all -c "test.e2e-json2" load -i -) || ec=$?
assert_exit "load json: invalid key fails" "1" "$ec"
assert_contains "load json: invalid key is named" 'Cannot import "bad key!"' "$out"
out=$(run_ok -c "test.e2e-json2" list)
assert_contains "load json: nothing written on invalid key" "No secrets" "$out"

# Malformed JSON never echoes the content
ec=0
out=$(printf '{"api.token":"hunter2-secret"' | run_all -c "test.e2e-json2" load -i -) || ec=$?
assert_exit "load json: malformed fails" "1" "$ec"
assert_contains "load json: malformed message" "not valid JSON" "$out"
assert_not_contains "load json: malformed does not leak" "hunter2" "$out"

ec=0
out=$(printf '{"list":[1,2]}' | run_all -c "test.e2e-json2" load -i -) || ec=$?
assert_exit "load json: array value fails" "1" "$ec"
assert_contains "load json: array value is named" '"list" (array)' "$out"

# --format dotenv forces the dotenv parser even for content starting with {
ec=0
printf '{"a":"b"}' | run_all -c "test.e2e-json2" load -i - --format dotenv >/dev/null || ec=$?
assert_exit "load --format dotenv: no JSON parsing" "0" "$ec"
out=$(run_ok -c "test.e2e-json2" list)
assert_contains "load --format dotenv: nothing imported" "No secrets" "$out"

run_ok -c "$CTX_JSON" delete --all -y >/dev/null || true

# ─── 5b. ENV NAMES ───────────────────────────────────────────────────────────
echo ""
echo "── 5b. ENV NAMES ──"

# Keys with hyphens or a leading digit export under names a shell accepts
CTX_NAMES="test.e2e-names"
run_ok -c "$CTX_NAMES" add api-key -v "hyphen" >/dev/null
run_ok -c "$CTX_NAMES" add 1pw.token -v "digit" >/dev/null
out=$(run_ok -c "$CTX_NAMES" env)
assert_contains "env names: hyphen becomes underscore" "export API_KEY='hyphen'" "$out"
assert_contains "env names: leading digit gets an underscore" "export _1PW_TOKEN='digit'" "$out"
out=$(run_ok -c "$CTX_NAMES" env | sh -c 'eval "$(cat)" 2>&1; printf "%s/%s" "$API_KEY" "$_1PW_TOKEN"')
assert_eq "env names: sh evaluates the exports" "hyphen/digit" "$out"
out=$(run_ok -c "$CTX_NAMES" env --unset)
assert_contains "env names: unset uses the same name" "unset _1PW_TOKEN" "$out"
out=$(run_ok -c "$CTX_NAMES" run --inject 'printf "%s/%s" "$API_KEY" "$_1PW_TOKEN"')
assert_contains "env names: run --inject uses the same names" "hyphen/digit" "$out"
NAMES_ENV="$TMPDIR_TEST/names.env"
run_ok -c "$CTX_NAMES" env-file -o "$NAMES_ENV" >/dev/null
assert_contains "env names: env-file uses the same names" 'API_KEY="hyphen"' "$(cat "$NAMES_ENV")"

# env-file --format json keeps the keys, so load reads them back exactly
NAMES_JSON="$TMPDIR_TEST/names.json"
run_ok -c "$CTX_NAMES" add multi.line -v $'line1\nline2 "quoted"' >/dev/null
out=$(run_ok -c "$CTX_NAMES" env-file --format json -o "$NAMES_JSON")
assert_contains "env-file json: written" "Written" "$out"
assert_contains "env-file json: keys as stored" '"api-key": "hyphen"' "$(cat "$NAMES_JSON")"
assert_eq "env-file json: private file" "600" "$(stat -c %a "$NAMES_JSON" 2>/dev/null || stat -f %Lp "$NAMES_JSON")"
run_ok -c "test.e2e-names2" load -i "$NAMES_JSON" >/dev/null
out=$(run_ok -c "test.e2e-names2" --json list | tr ',' '\n' | grep -c '"key"')
assert_eq "env-file json → load: every key back" "3" "$out"
out=$(run_ok -c "test.e2e-names2" get -q api-key)
assert_eq "env-file json → load: hyphenated key" "hyphen" "$out"
out=$(run_ok -c "test.e2e-names2" get -q 1pw.token)
assert_eq "env-file json → load: leading-digit key" "digit" "$out"
out=$(run_ok -c "test.e2e-names2" get -q multi.line)
assert_eq "env-file json → load: multi-line value" $'line1\nline2 "quoted"' "$out"
(cd "$TMPDIR_TEST" && run_ok -c "$CTX_NAMES" env-file --format json >/dev/null)
assert_eq "env-file json: default output is secrets.json" "yes" "$([[ -f "$TMPDIR_TEST/secrets.json" ]] && echo yes || echo no)"

# Two keys under one variable name: fail instead of exporting the wrong value
CTX_CLASH="test.e2e-clash"
run_ok -c "$CTX_CLASH" add api-key -v "one" >/dev/null
run_ok -c "$CTX_CLASH" add api.key -v "two" >/dev/null
ec=0
out=$(run_all -c "$CTX_CLASH" env) || ec=$?
assert_exit "env clash: env fails" "1" "$ec"
assert_contains "env clash: names the variable" "API_KEY" "$out"
assert_contains "env clash: names both keys" '"api-key", "api.key"' "$out"
assert_not_contains "env clash: exports nothing" "export " "$out"
ec=0
run_all -c "$CTX_CLASH" env-file -o "$TMPDIR_TEST/clash.env" >/dev/null || ec=$?
assert_exit "env clash: env-file fails" "1" "$ec"
assert_eq "env clash: env-file writes nothing" "no" "$([[ -f "$TMPDIR_TEST/clash.env" ]] && echo yes || echo no)"
ec=0
run_all -c "$CTX_CLASH" run --inject 'echo ran' >/dev/null || ec=$?
assert_exit "env clash: run --inject fails" "1" "$ec"
ec=0
run_all -c "$CTX_CLASH" env-file --format json -o "$TMPDIR_TEST/clash.json" >/dev/null || ec=$?
assert_exit "env clash: env-file --format json still works" "0" "$ec"

run_ok -c "$CTX_NAMES" delete --all -y >/dev/null || true
run_ok -c "test.e2e-names2" delete --all -y >/dev/null || true
run_ok -c "$CTX_CLASH" delete --all -y >/dev/null || true

# ─── 6. DELETE ────────────────────────────────────────────────────────────────
echo ""
echo "── 6. DELETE ──"

out=$(run_ok -c "$CTX" delete -y special.chars)
assert_contains "delete: confirmed" "removed" "$out"

# Verify secret no longer exists
ec=0
run_all -c "$CTX" get special.chars >/dev/null || ec=$?
assert_exit "delete: get fails after delete" "1" "$ec"

# Other secrets still intact
out=$(run_ok -c "$CTX" get db.password)
assert_eq "delete: others intact" "newpassword" "$out"

# ─── 6b. DELETE --all ──────────────────────────────────────────────────────────
echo ""
echo "── 6b. DELETE --all ──"

# Seed a temporary context with multiple secrets
CTX_ALL="test.e2e-all"
run_ok -c "$CTX_ALL" add one.key -v "v1" >/dev/null
run_ok -c "$CTX_ALL" add two.key -v "v2" >/dev/null
run_ok -c "$CTX_ALL" add three.key -v "v3" >/dev/null

out=$(run_ok -c "$CTX_ALL" list)
assert_contains "delete --all: seeded one.key" "one.key" "$out"
assert_contains "delete --all: seeded two.key" "two.key" "$out"
assert_contains "delete --all: seeded three.key" "three.key" "$out"

# Delete all with --all -y (skip confirmation)
out=$(run_ok -c "$CTX_ALL" delete --all -y)
assert_contains "delete --all: removed count" "Removed 3" "$out"

# Verify context is empty
out=$(run_ok -c "$CTX_ALL" list || true)
assert_contains "delete --all: context empty" "No secrets" "$out"

# Delete --all on already empty context
out=$(run_ok -c "$CTX_ALL" delete --all -y)
assert_contains "delete --all: empty context" "No secrets" "$out"

# ─── 7. RUN ──────────────────────────────────────────────────────────────────
echo ""
echo "── 7. RUN ──"

out=$(run_ok -c "$CTX" run "echo hello-no-secrets")
assert_contains "run: no secrets" "hello-no-secrets" "$out"

out=$(run_ok -c "$CTX" run "echo {db.password}")
assert_contains "run: interpolation" "newpassword" "$out"

# Missing secret
ec=0
out=$(run_all -c "$CTX" run "echo {nonexistent.key}") || ec=$?
assert_exit "run: missing secret fails" "1" "$ec"

# A command killed by a signal (e.g. Ctrl-C on `npm run dev`) must not crash
# envsec: exit with 128 + signal number, quietly for SIGINT
ec=0
err=$(node "$CLI" -c "$CTX" run 'kill -INT $$' 2>&1 >/dev/null) || ec=$?
assert_exit "run: child killed by SIGINT exits 130" "130" "$ec"
assert_eq "run: child killed by SIGINT prints nothing" "" "$err"

ec=0
err=$(node "$CLI" -c "$CTX" run 'kill -TERM $$' 2>&1 >/dev/null) || ec=$?
assert_exit "run: child killed by SIGTERM exits 143" "143" "$ec"
assert_contains "run: child killed by SIGTERM is reported" "terminated by SIGTERM" "$err"

ec=0
run_all -c "$CTX" run 'exit 3' >/dev/null || ec=$?
assert_exit "run: propagates the child exit code" "3" "$ec"
assert_contains "run: missing message" "Missing" "$out"

# --inject: all context secrets available as env vars
out=$(run_ok -c "$CTX" run --inject 'echo $DB_PASSWORD')
assert_contains "run --inject: db.password as env" "newpassword" "$out"

out=$(run_ok -c "$CTX" run -i 'echo $API_TOKEN')
assert_contains "run -i: api.token as env" "tok_abc_999" "$out"

# --inject combined with placeholder interpolation
out=$(run_ok -c "$CTX" run --inject 'echo {db.password} $API_TOKEN')
assert_contains "run --inject+placeholder: interpolated" "newpassword" "$out"
assert_contains "run --inject+placeholder: env var" "tok_abc_999" "$out"

# without --inject: env vars should NOT be set
out=$(run_ok -c "$CTX" run 'echo ${DB_PASSWORD:-UNSET}')
assert_eq "run: no inject means no env" "UNSET" "$out"

# ─── 8. CMD ──────────────────────────────────────────────────────────────────
echo ""
echo "── 8. CMD ──"

out=$(run_ok -c "$CTX" run -s -n test-echo "echo {db.password}")
# run --save refreshes the completion cache, so `cmd run <Tab>` sees it
assert_contains "run --save: completion cache lists the command" '"test-echo"' "$(cat "$TMPDIR_TEST/completions.cache" 2>/dev/null)"
assert_contains "cmd save: executed" "newpassword" "$out"

out=$(run_ok cmd list)
assert_contains "cmd list: test-echo" "test-echo" "$out"

out=$(run_ok cmd run test-echo)
assert_contains "cmd run: executed" "newpassword" "$out"

# cmd run --quiet: suppress informational output
out=$(run_ok cmd run -q test-echo)
assert_contains "cmd run -q: executed" "newpassword" "$out"
assert_not_contains "cmd run -q: no resolved msg" "Resolved" "$out"

out=$(run_ok cmd run --quiet test-echo)
assert_contains "cmd run --quiet: executed" "newpassword" "$out"
assert_not_contains "cmd run --quiet: no resolved msg" "Resolved" "$out"

# cmd run: an explicit -c overrides the saved context; ENVSEC_CONTEXT does not
run_ok -c "$CTX2" add db.password -v "second-db" >/dev/null

out=$(run_ok -c "$CTX2" cmd run test-echo)
assert_contains "cmd run -c: uses the explicit context" "second-db" "$out"

err=$(node "$CLI" -c "$CTX2" cmd run test-echo 2>&1 >/dev/null)
assert_contains "cmd run -c: warns about the context change" "(saved: \"$CTX\")" "$err"

err=$(node "$CLI" -c "$CTX2" cmd run -q test-echo 2>&1 >/dev/null)
assert_not_contains "cmd run -c -q: no warning" "saved:" "$err"

out=$(ENVSEC_CONTEXT="$CTX2" run_ok cmd run test-echo)
assert_contains "cmd run: ENVSEC_CONTEXT does not override the saved context" "newpassword" "$out"

ec=0
run_all cmd run --override-context "$CTX2" test-echo >/dev/null || ec=$?
assert_exit "cmd run: --override-context was removed" "1" "$ec"

node "$CLI" -c "$CTX2" delete -y db.password >/dev/null 2>&1 || true

# cmd run --inject: all context secrets as env vars
out=$(run_ok -c "$CTX" run -s -n test-multi "echo {db.password} \$API_TOKEN")
assert_contains "cmd save multi: executed" "newpassword" "$out"

out=$(run_ok cmd run --inject test-multi)
assert_contains "cmd run --inject: placeholder" "newpassword" "$out"
assert_contains "cmd run --inject: env var" "tok_abc_999" "$out"

node "$CLI" cmd delete "test-multi" >/dev/null 2>&1 || true

out=$(run_ok cmd search "test*")
assert_contains "cmd search: test-echo" "test-echo" "$out"

out=$(run_ok cmd delete test-echo)
assert_contains "cmd delete: confirmed" "removed" "$out"

ec=0
run_all cmd run test-echo >/dev/null || ec=$?
assert_exit "cmd delete: run fails after" "1" "$ec"

# ─── 9. ENVSEC_CONTEXT env var ───────────────────────────────────────────────
echo ""
echo "── 9. ENVSEC_CONTEXT ──"

out=$(ENVSEC_CONTEXT="$CTX" run_ok get db.password)
assert_eq "env var: get without -c" "newpassword" "$out"

out=$(ENVSEC_CONTEXT="$CTX" run_ok list)
assert_contains "env var: list without -c" "db.password" "$out"

# ─── 10. ERROR HANDLING ──────────────────────────────────────────────────────
echo ""
echo "── 10. ERRORS ──"

ec=0
run_all get db.password >/dev/null || ec=$?
assert_exit "error: missing context" "1" "$ec"

ec=0
run_ok -c "$CTX" add singlepart -v "test-single" >/dev/null
out=$(run_ok -c "$CTX" get singlepart)
assert_eq "add: single-part key works" "test-single" "$out"
run_ok -c "$CTX" delete -y singlepart >/dev/null

ec=0
run_all -c "$CTX" add "a..b" -v test >/dev/null || ec=$?
assert_exit "error: key with empty parts" "1" "$ec"

ec=0
run_all -c "../../etc" get db.password >/dev/null || ec=$?
assert_exit "error: path traversal context" "1" "$ec"

ec=0
run_all -c "$CTX" load -i /nonexistent/file.env >/dev/null || ec=$?
assert_exit "error: load missing file" "1" "$ec"

# Deleting a key that does not exist is an error, not a silent success
ec=0
out=$(run_all -c "$CTX" delete -y no.such.key) || ec=$?
assert_exit "error: delete missing key" "1" "$ec"
assert_not_contains "error: delete missing key reports no removal" "removed" "$out"

# copy/move refuse a target context that -c could never address again
ec=0
out=$(run_all -c "$CTX" copy api.token --to "bad name!!") || ec=$?
assert_exit "error: copy to invalid context" "1" "$ec"
assert_contains "error: copy to invalid context message" "is invalid" "$out"
ec=0
run_all -c "$CTX" move api.token --to "../etc" >/dev/null || ec=$?
assert_exit "error: move to invalid context" "1" "$ec"
out=$(run_ok -c "$CTX" get -q api.token)
assert_eq "error: move to invalid context keeps the secret" "tok_abc_999" "$out"

# ─── 11. JSON OUTPUT ─────────────────────────────────────────────────────────
echo ""
echo "── 11. JSON ──"

out=$(run_ok -c "$CTX" --json get db.password)
assert_contains "json get: context field" '"context"' "$out"
assert_contains "json get: key field" '"key"' "$out"
assert_contains "json get: value field" '"value"' "$out"

out=$(run_ok --json list)
assert_contains "json list: is array" "[" "$out"

# ─── 12. CUSTOM DATABASE PATH ────────────────────────────────────────────────
echo ""
echo "── 12. CUSTOM DB PATH ──"

CUSTOM_DB="$TMPDIR_TEST/custom-store.sqlite"

# --db flag: add and get with custom database
out=$(run_ok --db "$CUSTOM_DB" -c "$CTX" add db.custom -v "custom-value")
assert_contains "db flag: add" "stored" "$out"

out=$(run_ok --db "$CUSTOM_DB" -c "$CTX" get db.custom)
assert_eq "db flag: get" "custom-value" "$out"

# Custom DB should not see secrets from default DB
out=$(run_ok --db "$CUSTOM_DB" -c "$CTX" list)
assert_contains "db flag: list shows custom secret" "db.custom" "$out"
assert_not_contains "db flag: list no default secrets" "api.token" "$out"

# ENVSEC_DB env var: same behavior
CUSTOM_DB2="$TMPDIR_TEST/custom-store2.sqlite"
out=$(ENVSEC_DB="$CUSTOM_DB2" run_ok -c "$CTX" add db.envvar -v "envvar-value")
assert_contains "ENVSEC_DB: add" "stored" "$out"

out=$(ENVSEC_DB="$CUSTOM_DB2" run_ok -c "$CTX" get db.envvar)
assert_eq "ENVSEC_DB: get" "envvar-value" "$out"

# --db flag takes precedence over ENVSEC_DB
out=$(ENVSEC_DB="$CUSTOM_DB2" run_ok --db "$CUSTOM_DB" -c "$CTX" get db.custom)
assert_eq "db flag precedence over ENVSEC_DB" "custom-value" "$out"

# Verify custom DB file was created
if [[ -f "$CUSTOM_DB" ]]; then
  green "  ✓ db flag: file created"; ((PASS++))
else
  red "  ✗ db flag: file not created at $CUSTOM_DB"; ((FAIL++))
fi

# Clean up custom DB secrets (keychain still has them)
run_ok --db "$CUSTOM_DB" -c "$CTX" delete -y db.custom >/dev/null || true
ENVSEC_DB="$CUSTOM_DB2" run_ok -c "$CTX" delete -y db.envvar >/dev/null || true

# ─── 13. SECRET EXPIRY & AUDIT ───────────────────────────────────────────────
echo ""
echo "── 13. SECRET EXPIRY & AUDIT ──"

CTX_EXP="test.e2e-expiry"

# Add a secret with --expires
out=$(run_ok -c "$CTX_EXP" add exp.short -v "shortlived" --expires 1m)
assert_contains "add --expires: stored" "stored" "$out"
assert_contains "add --expires: expiry note" "expires:" "$out"

# Add a secret with long expiry
out=$(run_ok -c "$CTX_EXP" add exp.long -v "longlived" --expires 1y)
assert_contains "add --expires long: stored" "stored" "$out"

# Add a secret without expiry
run_ok -c "$CTX_EXP" add exp.none -v "noexpiry" >/dev/null

# List should show expiry info for secrets that have it
out=$(run_ok -c "$CTX_EXP" list)
assert_contains "list expiry: exp.short" "exp.short" "$out"
assert_contains "list expiry: expires marker" "expires" "$out"

# Get with JSON should include expires_at
out=$(run_ok -c "$CTX_EXP" --json get exp.short)
assert_contains "get json: expires_at field" '"expires_at"' "$out"

out=$(run_ok -c "$CTX_EXP" --json get exp.none)
assert_contains "get json: null expires_at" "null" "$out"

# Audit within 30d — should find the 1m secret (expires within 30d)
out=$(run_ok -c "$CTX_EXP" audit --within 30d)
assert_contains "audit 30d: finds short" "exp.short" "$out"
assert_not_contains "audit 30d: no long" "exp.long" "$out"

# Audit within 2y — should find both expiring secrets
out=$(run_ok -c "$CTX_EXP" audit --within 2y)
assert_contains "audit 2y: finds short" "exp.short" "$out"
assert_contains "audit 2y: finds long" "exp.long" "$out"

# Audit with no context — all contexts
out=$(run_ok audit --within 2y)
assert_contains "audit all: finds expiry context" "$CTX_EXP" "$out"

# Audit JSON output
out=$(run_ok -c "$CTX_EXP" --json audit --within 2y)
assert_contains "audit json: is array" "[" "$out"
assert_contains "audit json: has key" '"key"' "$out"
assert_contains "audit json: has expired field" '"expired"' "$out"

# Audit with nothing expiring
out=$(run_ok -c "$CTX_EXP" audit --within 0m)
# 0m means only already-expired, and our 1m secret hasn't expired yet
assert_contains "audit 0m: nothing expired" "No secrets" "$out"

# Invalid duration
ec=0
out=$(run_all -c "$CTX_EXP" add exp.bad -v "x" --expires "abc") || ec=$?
assert_exit "add: invalid duration fails" "1" "$ec"

# Update expiry on existing secret
out=$(run_ok -c "$CTX_EXP" add exp.short -v "updated" --expires 7d)
assert_contains "add update expiry: stored" "stored" "$out"

# Clean up expiry context
run_ok -c "$CTX_EXP" delete --all -y >/dev/null || true

# ─── 14. ENV FILE EXPORT TRACKING ────────────────────────────────────────────
echo ""
echo "── 14. ENV FILE EXPORT TRACKING ──"

# Generate an env file — should be tracked
ENV_TRACK_OUT="$TMPDIR_TEST/first-tracked.env"
run_ok -c "$CTX" env-file -o "$ENV_TRACK_OUT" >/dev/null

# Audit should show the generated env file
out=$(run_ok -c "$CTX" audit --within 30d)
assert_contains "audit env-file: shows path" "$ENV_TRACK_OUT" "$out"
assert_contains "audit env-file: section header" "Generated .env files" "$out"

# Generate a second env file with different path
ENV_TRACK_OUT2="$TMPDIR_TEST/second-tracked.env"
run_ok -c "$CTX" env-file -o "$ENV_TRACK_OUT2" >/dev/null

# Audit without context should show all env files
out=$(run_ok audit --within 30d)
assert_contains "audit all env-files: first path" "$ENV_TRACK_OUT" "$out"
assert_contains "audit all env-files: second path" "$ENV_TRACK_OUT2" "$out"

# Audit JSON should include env_files array
out=$(run_ok -c "$CTX" --json audit --within 30d)
assert_contains "audit json: has env_files" '"env_files"' "$out"
assert_contains "audit json: has secrets key" '"secrets"' "$out"
assert_contains "audit json: env file path" "$ENV_TRACK_OUT" "$out"

# Delete a tracked env file and verify audit prunes it
rm -f "$ENV_TRACK_OUT"
out=$(run_ok -c "$CTX" audit --within 30d)
assert_contains "audit prune: stale removed msg" "stale" "$out"
assert_not_contains "audit prune: removed file gone" "$ENV_TRACK_OUT" "$out"
assert_contains "audit prune: existing file still shown" "$ENV_TRACK_OUT2" "$out"

# Second audit should not show stale message (already cleaned)
out=$(run_ok -c "$CTX" audit --within 30d)
assert_not_contains "audit prune: no stale on second run" "stale" "$out"

# ─── 15. SHARE (GPG ENCRYPTION) ───────────────────────────────────────────────
echo ""
echo "── 15. SHARE ──"

# Check if gpg is available
if command -v gpg &>/dev/null; then
  # Generate a temporary GPG key for testing
  GPG_HOME="$TMPDIR_TEST/gnupg"
  mkdir -p "$GPG_HOME"
  chmod 700 "$GPG_HOME"

  cat > "$GPG_HOME/keygen-params" << 'GPGEOF'
%no-protection
Key-Type: RSA
Key-Length: 2048
Subkey-Type: RSA
Subkey-Length: 2048
Name-Real: envsec test
Name-Email: envsec-test@localhost
Expire-Date: 0
%commit
GPGEOF

  if GNUPGHOME="$GPG_HOME" gpg --batch --gen-key "$GPG_HOME/keygen-params" 2>/dev/null; then

  # Seed secrets for share test
  run_ok -c "$CTX" add db.password -v "sharepass123" >/dev/null
  run_ok -c "$CTX" add api.token -v "tok_share_456" >/dev/null

  # Share to stdout (default .env format)
  out=$(GNUPGHOME="$GPG_HOME" run_ok -c "$CTX" share --encrypt-to envsec-test@localhost)
  assert_contains "share: PGP header" "BEGIN PGP MESSAGE" "$out"
  assert_contains "share: PGP footer" "END PGP MESSAGE" "$out"

  # Decrypt and verify content
  decrypted=$(echo "$out" | GNUPGHOME="$GPG_HOME" gpg --batch --decrypt 2>/dev/null)
  assert_contains "share: decrypted has DB_PASSWORD" 'DB_PASSWORD=' "$decrypted"
  assert_contains "share: decrypted has API_TOKEN" 'API_TOKEN=' "$decrypted"

  # Share to file
  SHARE_OUT="$TMPDIR_TEST/shared.enc"
  GNUPGHOME="$GPG_HOME" run_ok -c "$CTX" share --encrypt-to envsec-test@localhost -o "$SHARE_OUT" >/dev/null
  if [[ -f "$SHARE_OUT" ]]; then
    green "  ✓ share -o: file created"; ((PASS++))
  else
    red "  ✗ share -o: file not created"; ((FAIL++))
  fi

  file_content=$(cat "$SHARE_OUT")
  assert_contains "share -o: PGP header in file" "BEGIN PGP MESSAGE" "$file_content"

  # Decrypt file and verify
  decrypted_file=$(GNUPGHOME="$GPG_HOME" gpg --batch --decrypt "$SHARE_OUT" 2>/dev/null)
  assert_contains "share -o: decrypted file has DB_PASSWORD" 'DB_PASSWORD=' "$decrypted_file"

  # Share with --json format
  out=$(GNUPGHOME="$GPG_HOME" run_ok -c "$CTX" --json share --encrypt-to envsec-test@localhost)
  decrypted_json=$(echo "$out" | GNUPGHOME="$GPG_HOME" gpg --batch --decrypt 2>/dev/null)
  assert_contains "share --json: has context" '"context"' "$decrypted_json"
  assert_contains "share --json: has secrets" '"secrets"' "$decrypted_json"

  # Share empty context
  ec=0
  out=$(GNUPGHOME="$GPG_HOME" run_all -c "nonexistent.ctx.e2e" share --encrypt-to envsec-test@localhost 2>&1) || ec=$?
  assert_contains "share: empty context message" "No secrets" "$out"

  # Share with invalid GPG key
  ec=0
  out=$(GNUPGHOME="$GPG_HOME" run_all -c "$CTX" share --encrypt-to nonexistent-key@invalid 2>&1) || ec=$?
  assert_exit "share: invalid GPG key fails" "1" "$ec"
  else
    echo "  ⚠ Unable to create an isolated GPG key — skipping share tests"
  fi

  # Clean up GPG home
  rm -rf "$GPG_HOME"
else
  echo "  ⚠ gpg not found — skipping share tests"
fi

# ─── 16. STALE METADATA (get/delete orphaned secrets) ─────────────────────────
echo ""
echo "── 16. STALE METADATA ──"

CTX_STALE="test.e2e"

# Add a secret normally
run_ok -c "$CTX_STALE" add stale.secret -v "will-be-orphaned" >/dev/null

# Verify it works
out=$(run_ok -c "$CTX_STALE" get stale.secret)
assert_eq "stale: get before removal" "will-be-orphaned" "$out"

# Delete directly from the credential store (bypass envsec), leaving metadata orphaned.
if [[ "$ENVSEC_E2E_ISOLATED" == "1" ]]; then
  node "$CLI" __e2e_delete_keychain "envsec.${CTX_STALE}.stale" "secret"
elif [[ "$(uname)" == "Darwin" ]]; then
  security delete-generic-password -s "envsec.${CTX_STALE}.stale" -a "secret" >/dev/null 2>&1 || true
else
  secret-tool clear service "envsec.${CTX_STALE}.stale" account "secret" >/dev/null 2>&1 || true
fi

# get should fail with a helpful message suggesting delete
ec=0
out=$(run_all -c "$CTX_STALE" get stale.secret) || ec=$?
assert_exit "stale: get exits with error" "1" "$ec"
assert_contains "stale: get mentions missing from keychain" "missing from the OS keychain" "$out"
assert_contains "stale: get suggests delete command" "envsec delete" "$out"

# get --quiet should also show the suggestion
ec=0
out=$(run_all -c "$CTX_STALE" get -q stale.secret) || ec=$?
assert_exit "stale: get -q exits with error" "1" "$ec"
assert_contains "stale: get -q suggests delete" "envsec delete" "$out"

# list should still show the key (metadata exists)
out=$(run_ok -c "$CTX_STALE" list)
assert_contains "stale: list still shows key" "stale.secret" "$out"

# delete should succeed and clean up the orphaned metadata
out=$(run_ok -c "$CTX_STALE" delete -y stale.secret)
assert_contains "stale: delete succeeds" "removed" "$out"

# After delete, list should no longer show the key
out=$(run_ok -c "$CTX_STALE" list || true)
assert_not_contains "stale: list after cleanup" "stale.secret" "$out"

# get should now fail with standard not found (no metadata either)
ec=0
run_all -c "$CTX_STALE" get stale.secret >/dev/null || ec=$?
assert_exit "stale: get after cleanup fails" "1" "$ec"

# ─── 17. RENAME ───────────────────────────────────────────────────────────────
echo ""
echo "── 17. RENAME ──"

CTX_REN="test.e2e-rename"

# Seed secrets
run_ok -c "$CTX_REN" add old.key -v "rename-value" >/dev/null
run_ok -c "$CTX_REN" add existing.key -v "existing-value" >/dev/null

# Basic rename
out=$(run_ok -c "$CTX_REN" rename old.key new.key)
assert_contains "rename: success" "Renamed" "$out"
assert_contains "rename: shows old key" "old.key" "$out"
assert_contains "rename: shows new key" "new.key" "$out"

# Verify value moved
out=$(run_ok -c "$CTX_REN" get new.key)
assert_eq "rename: value preserved" "rename-value" "$out"

# Old key should be gone
ec=0
run_all -c "$CTX_REN" get old.key >/dev/null || ec=$?
assert_exit "rename: old key gone" "1" "$ec"

# Rename to existing key without --force should fail
ec=0
out=$(run_all -c "$CTX_REN" rename new.key existing.key) || ec=$?
assert_exit "rename: conflict fails" "1" "$ec"
assert_contains "rename: conflict message" "already exists" "$out"

# Rename to existing key with --force should succeed
out=$(run_ok -c "$CTX_REN" rename new.key existing.key -f)
assert_contains "rename: force success" "Renamed" "$out"

out=$(run_ok -c "$CTX_REN" get existing.key)
assert_eq "rename: force value" "rename-value" "$out"

# Rename same key should fail
ec=0
out=$(run_all -c "$CTX_REN" rename existing.key existing.key) || ec=$?
assert_exit "rename: same key fails" "1" "$ec"

# JSON output
run_ok -c "$CTX_REN" add json.test -v "json-val" >/dev/null
out=$(run_ok -c "$CTX_REN" --json rename json.test json.renamed)
assert_contains "rename json: action" '"rename"' "$out"
assert_contains "rename json: from" '"json.test"' "$out"
assert_contains "rename json: to" '"json.renamed"' "$out"

# Clean up
run_ok -c "$CTX_REN" delete --all -y >/dev/null || true

# ─── 18. MOVE ─────────────────────────────────────────────────────────────────
echo ""
echo "── 18. MOVE ──"

CTX_MSRC="test.e2e-move-src"
CTX_MDST="test.e2e-move-dst"

# Seed source context
run_ok -c "$CTX_MSRC" add redis.host -v "localhost" >/dev/null
run_ok -c "$CTX_MSRC" add redis.port -v "6379" >/dev/null
run_ok -c "$CTX_MSRC" add redis.password -v "r3d1s" >/dev/null
run_ok -c "$CTX_MSRC" add api.token -v "tok_move" >/dev/null

# Move single key
out=$(run_ok -c "$CTX_MSRC" move api.token --to "$CTX_MDST")
assert_contains "move single: success" "Moved" "$out"
assert_contains "move single: count" "1 secret" "$out"

# Verify moved
out=$(run_ok -c "$CTX_MDST" get api.token)
assert_eq "move single: value in target" "tok_move" "$out"

# Source should not have it
ec=0
run_all -c "$CTX_MSRC" get api.token >/dev/null || ec=$?
assert_exit "move single: gone from source" "1" "$ec"

# Move with glob pattern (redis.*)
out=$(run_ok -c "$CTX_MSRC" move "redis.*" --to "$CTX_MDST" -y)
assert_contains "move glob: success" "Moved" "$out"
assert_contains "move glob: count" "3 secrets" "$out"

# Verify all redis keys moved
out=$(run_ok -c "$CTX_MDST" get redis.host)
assert_eq "move glob: redis.host" "localhost" "$out"
out=$(run_ok -c "$CTX_MDST" get redis.port)
assert_eq "move glob: redis.port" "6379" "$out"
out=$(run_ok -c "$CTX_MDST" get redis.password)
assert_eq "move glob: redis.password" "r3d1s" "$out"

# Source should be empty
out=$(run_ok -c "$CTX_MSRC" list || true)
assert_contains "move glob: source empty" "No secrets" "$out"

# Move with --all
run_ok -c "$CTX_MSRC" add new.one -v "v1" >/dev/null
run_ok -c "$CTX_MSRC" add new.two -v "v2" >/dev/null

# Clean target first to avoid conflicts
run_ok -c "$CTX_MDST" delete --all -y >/dev/null || true

out=$(run_ok -c "$CTX_MSRC" move --all --to "$CTX_MDST" -y)
assert_contains "move all: success" "Moved" "$out"
assert_contains "move all: count" "2 secrets" "$out"

# Conflict detection
run_ok -c "$CTX_MSRC" add conflict.key -v "src-val" >/dev/null
run_ok -c "$CTX_MDST" add conflict.key -v "dst-val" >/dev/null

ec=0
out=$(run_all -c "$CTX_MSRC" move conflict.key --to "$CTX_MDST") || ec=$?
assert_exit "move conflict: fails" "1" "$ec"
assert_contains "move conflict: message" "already has" "$out"

# Move with --force overwrites
out=$(run_ok -c "$CTX_MSRC" move conflict.key --to "$CTX_MDST" -f)
assert_contains "move force: success" "Moved" "$out"

out=$(run_ok -c "$CTX_MDST" get conflict.key)
assert_eq "move force: value overwritten" "src-val" "$out"

# Same context should fail
run_ok -c "$CTX_MSRC" add same.ctx -v "val" >/dev/null
ec=0
out=$(run_all -c "$CTX_MSRC" move same.ctx --to "$CTX_MSRC") || ec=$?
assert_exit "move same ctx: fails" "1" "$ec"

# JSON output
run_ok -c "$CTX_MSRC" add json.move -v "jval" >/dev/null
run_ok -c "$CTX_MDST" delete -y json.move >/dev/null 2>&1 || true
out=$(run_ok -c "$CTX_MSRC" --json move json.move --to "$CTX_MDST")
assert_contains "move json: action" '"move"' "$out"
assert_contains "move json: from" "$CTX_MSRC" "$out"
assert_contains "move json: to" "$CTX_MDST" "$out"

# Clean up
run_ok -c "$CTX_MSRC" delete --all -y >/dev/null || true
run_ok -c "$CTX_MDST" delete --all -y >/dev/null || true

# ─── 19. COPY ─────────────────────────────────────────────────────────────────
echo ""
echo "── 19. COPY ──"

CTX_CSRC="test.e2e-copy-src"
CTX_CDST="test.e2e-copy-dst"

# Seed source context
run_ok -c "$CTX_CSRC" add redis.host -v "localhost" >/dev/null
run_ok -c "$CTX_CSRC" add redis.port -v "6379" >/dev/null
run_ok -c "$CTX_CSRC" add redis.password -v "r3d1s" >/dev/null
run_ok -c "$CTX_CSRC" add api.token -v "tok_copy" >/dev/null

# Copy single key
out=$(run_ok -c "$CTX_CSRC" copy api.token --to "$CTX_CDST")
assert_contains "copy single: success" "Copied" "$out"
assert_contains "copy single: count" "1 secret" "$out"

# Verify copied
out=$(run_ok -c "$CTX_CDST" get api.token)
assert_eq "copy single: value in target" "tok_copy" "$out"

# Source should still have it (unlike move)
out=$(run_ok -c "$CTX_CSRC" get api.token)
assert_eq "copy single: source intact" "tok_copy" "$out"

# Copy with glob pattern (redis.*)
out=$(run_ok -c "$CTX_CSRC" copy "redis.*" --to "$CTX_CDST" -y)
assert_contains "copy glob: success" "Copied" "$out"
assert_contains "copy glob: count" "3 secrets" "$out"

# Verify all redis keys copied
out=$(run_ok -c "$CTX_CDST" get redis.host)
assert_eq "copy glob: redis.host" "localhost" "$out"
out=$(run_ok -c "$CTX_CDST" get redis.password)
assert_eq "copy glob: redis.password" "r3d1s" "$out"

# Source still has everything
out=$(run_ok -c "$CTX_CSRC" list)
assert_contains "copy glob: source has redis.host" "redis.host" "$out"
assert_contains "copy glob: source has api.token" "api.token" "$out"

# Copy with --all
run_ok -c "$CTX_CDST" delete --all -y >/dev/null || true
out=$(run_ok -c "$CTX_CSRC" copy --all --to "$CTX_CDST" -y)
assert_contains "copy all: success" "Copied" "$out"
assert_contains "copy all: count" "4 secrets" "$out"

# Conflict detection
ec=0
out=$(run_all -c "$CTX_CSRC" copy api.token --to "$CTX_CDST") || ec=$?
assert_exit "copy conflict: fails" "1" "$ec"
assert_contains "copy conflict: message" "already has" "$out"

# Copy with --force overwrites
run_ok -c "$CTX_CSRC" add api.token -v "updated-tok" >/dev/null
out=$(run_ok -c "$CTX_CSRC" copy api.token --to "$CTX_CDST" -f)
assert_contains "copy force: success" "Copied" "$out"

out=$(run_ok -c "$CTX_CDST" get api.token)
assert_eq "copy force: value overwritten" "updated-tok" "$out"

# Same context should fail
ec=0
out=$(run_all -c "$CTX_CSRC" copy api.token --to "$CTX_CSRC") || ec=$?
assert_exit "copy same ctx: fails" "1" "$ec"

# JSON output
run_ok -c "$CTX_CDST" delete -y json.copy >/dev/null 2>&1 || true
run_ok -c "$CTX_CSRC" add json.copy -v "jval" >/dev/null
out=$(run_ok -c "$CTX_CSRC" --json copy json.copy --to "$CTX_CDST")
assert_contains "copy json: action" '"copy"' "$out"
assert_contains "copy json: from" "$CTX_CSRC" "$out"
assert_contains "copy json: to" "$CTX_CDST" "$out"

# Clean up
run_ok -c "$CTX_CSRC" delete --all -y >/dev/null || true
run_ok -c "$CTX_CDST" delete --all -y >/dev/null || true

# ─── 20. DOCTOR ───────────────────────────────────────────────────────────────
echo ""
echo "── 20. DOCTOR ──"

# Doctor probes the native credential store directly and cannot use the injected fixture.
if [[ "$ENVSEC_E2E_ISOLATED" == "1" ]]; then
  echo "  ⚠ Skipping doctor tests with the isolated credential-store fixture"
else
  # Basic doctor run should succeed
  ec=0
  out=$(run_ok doctor) || ec=$?
  assert_exit "doctor: exit 0" "0" "$ec"
  assert_contains "doctor: shows version" "Version" "$out"
  assert_contains "doctor: shows platform" "Platform" "$out"
  assert_contains "doctor: shows node" "Node.js" "$out"
  assert_contains "doctor: shows credential store" "Credential store" "$out"
  assert_contains "doctor: keychain round-trip" "Write/read/delete OK" "$out"
  assert_contains "doctor: shows database" "Database" "$out"
  assert_contains "doctor: shows integrity" "integrity" "$out"
  assert_contains "doctor: shows orphaned" "Orphaned" "$out"
  assert_contains "doctor: shows expired" "Expired" "$out"
  assert_contains "doctor: all passed" "passed" "$out"

  # JSON output
  out=$(run_ok --json doctor)
  assert_contains "doctor json: is array" "[" "$out"
  assert_contains "doctor json: has name" '"name"' "$out"
  assert_contains "doctor json: has ok" '"ok"' "$out"

  # Doctor with custom --db
  DOCTOR_DB="$TMPDIR_TEST/doctor-test.sqlite"
  out=$(run_ok --db "$DOCTOR_DB" doctor)
  assert_contains "doctor --db: shows database" "Database" "$out"
fi

# ─── 21. COMPLETIONS ──────────────────────────────────────────────────────────
echo ""
echo "── 21. COMPLETIONS ──"

# __complete contexts should list test.e2e context (we still have secrets)
out=$(node "$CLI" __complete contexts 2>/dev/null)
assert_contains "complete contexts: test.e2e" "$CTX" "$out"

# __complete keys should list keys for the context
out=$(node "$CLI" __complete keys "$CTX" 2>/dev/null)
assert_contains "complete keys: db.password" "db.password" "$out"

# __complete commands should work (may be empty, just check exit code)
ec=0
node "$CLI" __complete commands >/dev/null 2>&1 || ec=$?
assert_exit "complete commands: exit 0" "0" "$ec"

# __complete unknown type should exit silently
ec=0
node "$CLI" __complete unknown >/dev/null 2>&1 || ec=$?
assert_exit "complete unknown: exit 0" "0" "$ec"

# --completions bash should output completion script
out=$(node "$CLI" --completions bash 2>/dev/null)
assert_contains "completions bash: function" "_envsec_completions" "$out"
assert_contains "completions bash: __complete" "__complete" "$out"

# --completions zsh should output completion script
out=$(node "$CLI" --completions zsh 2>/dev/null)
assert_contains "completions zsh: compdef" "#compdef" "$out"
assert_contains "completions zsh: __complete" "__complete" "$out"

# --completions fish should output completion script
out=$(node "$CLI" --completions fish 2>/dev/null)
assert_contains "completions fish: complete" "complete -c envsec" "$out"
assert_contains "completions fish: __complete" "__complete" "$out"

# ─── 22. SHELL ────────────────────────────────────────────────────────────────
echo ""
echo "── 22. SHELL ──"

CTX_SHELL="test.e2e"

# shell command: ENVSEC_CONTEXT is set inside subshell
result=$(echo 'echo $ENVSEC_CONTEXT' | node "$CLI" -c "$CTX_SHELL" shell --quiet --shell bash 2>/dev/null)
assert_eq "shell: ENVSEC_CONTEXT set" "$CTX_SHELL" "$result"

# shell command: secret is visible inside subshell (use api.token which is stable)
expected_val=$(run_ok -c "$CTX_SHELL" get api.token)
result=$(echo 'echo $API_TOKEN' | node "$CLI" -c "$CTX_SHELL" shell --quiet --shell bash 2>/dev/null)
assert_eq "shell: secret visible" "$expected_val" "$result"

# shell command: --no-inherit hides parent vars
result=$(echo 'echo ${HOME:-UNSET}' | node "$CLI" -c "$CTX_SHELL" shell --quiet --no-inherit --shell bash 2>/dev/null)
assert_eq "shell: --no-inherit hides HOME" "UNSET" "$result"

# shell command: --no-inherit preserves PATH
result=$(echo 'echo ${PATH:-EMPTY}' | node "$CLI" -c "$CTX_SHELL" shell --quiet --no-inherit --shell bash 2>/dev/null)
assert_not_contains "shell: --no-inherit keeps PATH" "EMPTY" "$result"

# shell command: banner appears on stderr without --quiet
out=$(echo 'exit 0' | node "$CLI" -c "$CTX_SHELL" shell --shell bash 2>&1 >/dev/null)
assert_contains "shell: banner on stderr" "envsec shell" "$out"
assert_contains "shell: banner shows context" "$CTX_SHELL" "$out"
assert_contains "shell: exit message" "Exiting" "$out"

# shell command: --quiet suppresses banner
out=$(echo 'exit 0' | node "$CLI" -c "$CTX_SHELL" shell --quiet --shell bash 2>&1 >/dev/null)
assert_not_contains "shell: --quiet no banner" "envsec shell" "$out"

# shell command: nesting warning when ENVSEC_CONTEXT is already set
out=$(ENVSEC_CONTEXT="other.ctx" node "$CLI" -c "$CTX_SHELL" shell --quiet --shell bash 2>&1 < /dev/null)
assert_contains "shell: nesting warning" "Already inside" "$out"

# ─── 23. SECRET (generate & store) ────────────────────────────────────────────
echo ""
echo "── 23. SECRET ──"

CTX_SEC="test.e2e-secret"

# Basic secret generation (default: alphanumeric, 32 chars)
out=$(run_ok -c "$CTX_SEC" secret gen.basic)
assert_contains "secret: Generated" "Generated" "$out"
assert_contains "secret: stored" "stored" "$out"
assert_contains "secret: alphanumeric label" "alphanumeric" "$out"

# Verify the secret was stored and is retrievable
val=$(run_ok -c "$CTX_SEC" get gen.basic)
assert_eq "secret: default length 32" "32" "${#val}"

# Custom length
out=$(run_ok -c "$CTX_SEC" secret gen.long --length 64)
assert_contains "secret long: Generated 64" "64" "$out"
val=$(run_ok -c "$CTX_SEC" get gen.long)
assert_eq "secret: custom length 64" "64" "${#val}"

# Short length
out=$(run_ok -c "$CTX_SEC" secret gen.short -l 8)
val=$(run_ok -c "$CTX_SEC" get gen.short)
assert_eq "secret: short length 8" "8" "${#val}"

# Alphanumeric only (explicit flag)
out=$(run_ok -c "$CTX_SEC" secret gen.alnum --alphanumeric)
assert_contains "secret alnum: alphanumeric" "alphanumeric" "$out"
val=$(run_ok -c "$CTX_SEC" get gen.alnum)
# Verify only alphanumeric chars
if echo "$val" | grep -q '^[a-zA-Z0-9]*$'; then
  green "  ✓ secret alnum: only alphanumeric chars"; ((PASS++))
else
  red "  ✗ secret alnum: unexpected chars in '$val'"; ((FAIL++))
fi

# Special characters
out=$(run_ok -c "$CTX_SEC" secret gen.special --special)
assert_contains "secret special: special label" "special" "$out"

# All printable characters
out=$(run_ok -c "$CTX_SEC" secret gen.all --all-chars)
assert_contains "secret all: all printable label" "all printable" "$out"

# Prefix
out=$(run_ok -c "$CTX_SEC" secret gen.prefix --prefix "sk_" --length 16)
assert_contains "secret prefix: prefix label" "sk_" "$out"
val=$(run_ok -c "$CTX_SEC" get gen.prefix)
assert_contains "secret prefix: value starts with sk_" "sk_" "$val"
# Total length = prefix (3) + generated (16) = 19
assert_eq "secret prefix: total length" "19" "${#val}"

# With expiry
out=$(run_ok -c "$CTX_SEC" secret gen.expiry --length 16 --expires 7d)
assert_contains "secret expiry: stored" "stored" "$out"
assert_contains "secret expiry: expires" "expires" "$out"

# Invalid length (0)
ec=0
out=$(run_all -c "$CTX_SEC" secret gen.bad --length 0) || ec=$?
assert_exit "secret: length 0 fails" "1" "$ec"

# Overwrite existing secret
out=$(run_ok -c "$CTX_SEC" secret gen.basic --length 16)
assert_contains "secret overwrite: stored" "stored" "$out"
val=$(run_ok -c "$CTX_SEC" get gen.basic)
assert_eq "secret overwrite: new length 16" "16" "${#val}"

# ── Standalone mode (no context, no key — password generator) ──

# Standalone: just prints the value, no "stored" message
val=$(run_ok secret --length 20)
assert_eq "secret standalone: length 20" "20" "${#val}"

# Standalone: with prefix
val=$(run_ok secret --prefix "pk_" --length 12)
assert_eq "secret standalone prefix: total length" "15" "${#val}"
assert_contains "secret standalone prefix: starts with pk_" "pk_" "$val"

# Standalone: special chars
val=$(run_ok secret --special --length 32)
assert_eq "secret standalone special: length 32" "32" "${#val}"

# Standalone: all chars
val=$(run_ok secret --all-chars --length 16)
assert_eq "secret standalone all: length 16" "16" "${#val}"

# Standalone: no key but with context — still standalone (key missing)
val=$(run_ok -c "$CTX_SEC" secret --length 10)
assert_eq "secret no-key: length 10" "10" "${#val}"

# A key without a context is an error: the value would be printed and never stored
ec=0
out=$(env -u ENVSEC_CONTEXT node "$CLI" secret my.key --length 10 2>&1) || ec=$?
assert_exit "secret no-ctx: fails" "1" "$ec"
assert_contains "secret no-ctx: asks for a context" "Missing required option --context" "$out"

# Store mode keeps the value off the terminal unless --show is passed
out=$(run_ok -c "$CTX_SEC" secret gen.hidden --length 24)
val=$(run_ok -c "$CTX_SEC" get -q gen.hidden)
assert_not_contains "secret: stored value is not printed" "$val" "$out"
out=$(run_ok -c "$CTX_SEC" secret gen.shown --length 24 --show)
val=$(run_ok -c "$CTX_SEC" get -q gen.shown)
assert_contains "secret --show: stored value is printed" "$val" "$out"

# Clean up
run_ok -c "$CTX_SEC" delete --all -y >/dev/null || true

# ─── 23b. RESCUE ──────────────────────────────────────────────────────────────
echo ""
echo "── 23b. RESCUE ──"

RESCUE_DIR="$TMPDIR_TEST/rescue"
mkdir -p "$RESCUE_DIR/e2e-rescue-app" "$RESCUE_DIR/e2e-rescue-app/node_modules/dep"
printf 'API_TOKEN=rescue_token_123\nPORT=3000\n' > "$RESCUE_DIR/e2e-rescue-app/.env"
printf 'PORT=4000\n' > "$RESCUE_DIR/e2e-rescue-app/.env.local"
printf 'DB_URL="postgres://prod"\n' > "$RESCUE_DIR/e2e-rescue-app/.env.production"
printf 'API_TOKEN=\n' > "$RESCUE_DIR/e2e-rescue-app/.env.example"
printf 'IGNORED=yes\n' > "$RESCUE_DIR/e2e-rescue-app/node_modules/dep/.env"
echo '{}' > "$RESCUE_DIR/e2e-rescue-app/package.json"

rescue_files_on_disk() {
  local listing=""
  for f in .env .env.local .env.production .env.example; do
    [[ -f "$RESCUE_DIR/e2e-rescue-app/$f" ]] && listing="$listing $f"
  done
  echo "${listing# }"
}

# Default: report only, changes nothing
out=$(run_ok rescue "$RESCUE_DIR")
assert_contains "rescue report: dev context" "e2e-rescue-app.dev" "$out"
assert_contains "rescue report: prod context" "e2e-rescue-app.prod" "$out"
assert_contains "rescue report: totals" "3 secrets in 3 files" "$out"
assert_not_contains "rescue report: skips templates" ".env.example" "$out"
assert_contains "rescue report: nothing changed" "Nothing changed" "$out"
assert_contains "rescue report: suggests --import" "--import" "$out"
out=$(run_ok -c "e2e-rescue-app.dev" list || true)
assert_contains "rescue report: nothing imported" "No secrets" "$out"

out=$(run_ok --json rescue "$RESCUE_DIR")
assert_contains "rescue --json: secrets" '"secrets":3' "$out"
assert_contains "rescue --json: changed" '"changed":false' "$out"

# --remove-plaintext before --import: nothing is in the keychain, nothing deleted
out=$(run_ok rescue "$RESCUE_DIR" --remove-plaintext --no-gitignore)
assert_contains "rescue remove before import: none removed" "0 plaintext files removed" "$out"
assert_contains "rescue remove before import: reason" "not in the keychain yet" "$out"
assert_eq "rescue remove before import: files intact" ".env .env.local .env.production .env.example" "$(rescue_files_on_disk)"

# --import keeps the plaintext files
out=$(run_ok rescue "$RESCUE_DIR" --import --no-gitignore)
assert_contains "rescue import: summary" "3 secrets secured" "$out"
assert_contains "rescue import: files kept" "3 plaintext files left in place" "$out"
out=$(run_ok -c "e2e-rescue-app.dev" get -q api.token)
assert_eq "rescue import: api.token" "rescue_token_123" "$out"
out=$(run_ok -c "e2e-rescue-app.dev" get -q port)
assert_eq "rescue import: .env.local overrides .env" "4000" "$out"
out=$(run_ok -c "e2e-rescue-app.prod" get -q db.url)
assert_eq "rescue import: quoted value" "postgres://prod" "$out"
assert_eq "rescue import: no file deleted" ".env .env.local .env.production .env.example" "$(rescue_files_on_disk)"

# --remove-plaintext after the import deletes only fully secured files
out=$(run_ok rescue "$RESCUE_DIR" --remove-plaintext --no-gitignore)
assert_contains "rescue remove: removed" "2 plaintext files removed" "$out"
assert_contains "rescue remove: kept reason" "overridden by .env.local" "$out"
assert_eq "rescue remove: right files deleted" ".env .env.example" "$(rescue_files_on_disk)"

# A value that differs from the keychain is a conflict unless --force
printf 'API_TOKEN=rotated_token_456\n' > "$RESCUE_DIR/e2e-rescue-app/.env"
out=$(run_ok rescue "$RESCUE_DIR" --import --no-gitignore)
assert_contains "rescue conflict: reported" "different value" "$out"
out=$(run_ok -c "e2e-rescue-app.dev" get -q api.token)
assert_eq "rescue conflict: value kept" "rescue_token_123" "$out"
run_ok rescue "$RESCUE_DIR" --import --force --no-gitignore >/dev/null
out=$(run_ok -c "e2e-rescue-app.dev" get -q api.token)
assert_eq "rescue --force: overwritten" "rotated_token_456" "$out"

run_ok -c "e2e-rescue-app.dev" delete --all -y >/dev/null || true
run_ok -c "e2e-rescue-app.prod" delete --all -y >/dev/null || true

# CRLF line endings and a UTF-8 BOM (Notepad, Windows PowerShell 5)
RESCUE_BOM_DIR="$TMPDIR_TEST/rescue-bom"
mkdir -p "$RESCUE_BOM_DIR/e2e-rescue-bom"
printf '\xEF\xBB\xBFAPI_TOKEN=bom_token_789\r\nPORT=5000\r\n' > "$RESCUE_BOM_DIR/e2e-rescue-bom/.env"
run_ok rescue "$RESCUE_BOM_DIR" --import --no-gitignore >/dev/null
out=$(run_ok -c "e2e-rescue-bom.dev" get -q api.token)
assert_eq "rescue bom/crlf: first key readable" "bom_token_789" "$out"
out=$(run_ok -c "e2e-rescue-bom.dev" get -q port)
assert_eq "rescue bom/crlf: no trailing CR" "5000" "$out"
run_ok -c "e2e-rescue-bom.dev" delete --all -y >/dev/null || true

# git integration: .gitignore, committed files, duplicates, invalid names
RESCUE_GIT_DIR="$TMPDIR_TEST/rescue-git"
mkdir -p "$RESCUE_GIT_DIR/e2e-rescue-git" "$RESCUE_GIT_DIR/e2e-rescue-dup"
git -C "$RESCUE_GIT_DIR/e2e-rescue-git" init -q
printf 'SHARED_KEY=shared-value-123456\nBAD__NAME=x\n' > "$RESCUE_GIT_DIR/e2e-rescue-git/.env"
printf 'DB_URL=postgres://committed\n' > "$RESCUE_GIT_DIR/e2e-rescue-git/.env.production"
git -C "$RESCUE_GIT_DIR/e2e-rescue-git" add .env.production
git -C "$RESCUE_GIT_DIR/e2e-rescue-git" -c user.name=e2e -c user.email=e2e@example.com commit -qm init
printf 'SHARED_KEY=shared-value-123456\n' > "$RESCUE_GIT_DIR/e2e-rescue-dup/.env"

out=$(run_ok rescue "$RESCUE_GIT_DIR")
assert_contains "rescue git: committed file flagged" "committed to git" "$out"
assert_contains "rescue git: duplicate value" "appears in more than one place" "$out"
assert_not_contains "rescue git: duplicate value never printed" "shared-value-123456" "$out"
assert_contains "rescue git: invalid name listed" "BAD__NAME" "$out"
if [[ ! -f "$RESCUE_GIT_DIR/e2e-rescue-git/.gitignore" ]]; then
  green "  ✓ rescue git: report leaves .gitignore alone"; ((PASS++))
else
  red "  ✗ rescue git: report created a .gitignore"; ((FAIL++))
fi

out=$(run_ok rescue "$RESCUE_GIT_DIR" --import)
assert_contains "rescue git: .gitignore updated" "added to" "$out"
gitignore=$(cat "$RESCUE_GIT_DIR/e2e-rescue-git/.gitignore" 2>/dev/null || true)
assert_contains "rescue git: .gitignore has .env" $'\n.env\n' "$gitignore"
assert_contains "rescue git: .gitignore has .env.production" ".env.production" "$gitignore"
run_ok rescue "$RESCUE_GIT_DIR" --import >/dev/null
count=$(grep -cx '.env' "$RESCUE_GIT_DIR/e2e-rescue-git/.gitignore" || true)
assert_eq "rescue git: no duplicate .gitignore lines" "1" "$count"

run_ok -c "e2e-rescue-git.dev" delete --all -y >/dev/null || true
run_ok -c "e2e-rescue-git.prod" delete --all -y >/dev/null || true
run_ok -c "e2e-rescue-dup.dev" delete --all -y >/dev/null || true

# Decoys and alerts use the isolated fixture: it logs deliveries to a file
# instead of alerting whoever runs the tests.
if [[ "$ENVSEC_E2E_ISOLATED" == "1" ]]; then
  lure="e2e-decoy.dev"
  export ENVSEC_E2E_ALERTS="$TMPDIR_TEST/alerts.jsonl"
  : > "$ENVSEC_E2E_ALERTS"
  alerts_sent() { cat "$ENVSEC_E2E_ALERTS"; }

  out=$(run_ok trap add "$lure")
  assert_contains "trap: armed" "is armed" "$out"
  run_ok -c e2e-real.dev add aws.access.key.id -v real-value >/dev/null
  assert_contains "trap: listed" "{\"context\":\"$lure\",\"count\":2}" "$(run_ok --json list)"
  assert_contains "trap: found by search" "$lure" "$(run_ok search 'e2e-*')"
  assert_contains "trap: completed" "$lure" "$(run_ok __complete contexts)"
  assert_contains "trap: keys completed" "aws.access.key.id" "$(run_ok __complete keys "$lure")"
  assert_contains "trap: cached like the others" "$lure" "$(cat "$TMPDIR_TEST/completions.cache")"
  run_ok -c "$lure" env --unset >/dev/null
  run_all doctor >/dev/null
  assert_eq "trap: browsing and doctor are silent" "" "$(alerts_sent)"
  assert_eq "trap: nothing logged yet" "[]" "$(run_ok --json alerts log)"
  ec=0
  run_ok trap list >/dev/null || ec=$?
  assert_exit "trap: no inventory command" "1" "$ec"

  # The same commands print the same text for a decoy and a real context.
  for probe in "get missing" "delete missing -y" "rename missing other" "add new.key -v x" "delete new.key -y" "run --save --name probe ls"; do
    # shellcheck disable=SC2086
    real=$(run_all -c e2e-real.dev $probe)
    # shellcheck disable=SC2086
    fake=$(run_all -c "$lure" $probe)
    assert_eq "trap: same answer to '$probe'" "${real//e2e-real.dev/CTX}" "${fake//$lure/CTX}"
  done
  run_ok cmd delete probe >/dev/null || true
  assert_eq "trap: probes did not touch the decoy values" "" "$(alerts_sent)"

  value=$(run_all -c "$lure" get -q aws.access.key.id)
  assert_eq "trap: synthetic value" "20" "${#value}"
  assert_contains "trap: window" '"channel":"desktop","context":"e2e-decoy.dev","detail":"window","kind":"read","operation":"get"' "$(alerts_sent)"
  assert_contains "trap: env reads the same value" "$value" "$(run_ok -c "$lure" env)"
  run_ok -c "$lure" run --inject 'test -n "$AWS_ACCESS_KEY_ID"'
  assert_exit "trap: injection works" "0" "$?"
  out=$(run_ok --json alerts log)
  assert_contains "alerts log: env" '"operation":"env"' "$out"
  assert_contains "alerts log: run" '"operation":"run"' "$out"
  assert_not_contains "alerts log: no values" "$value" "$out"
  assert_eq "trap: one window for reads close together" "1" "$(grep -c '"desktop"' "$ENVSEC_E2E_ALERTS")"

  run_ok -c "$lure" move aws.access.key.id --to e2e-moved.dev >/dev/null
  : > "$ENVSEC_E2E_ALERTS"
  run_ok -c e2e-moved.dev get aws.access.key.id >/dev/null
  assert_contains "trap: still a decoy after move" '"context":"e2e-moved.dev"' "$(alerts_sent)"

  ec=0
  out=$(run_all trap rm e2e-real.dev) || ec=$?
  assert_exit "trap rm: wrong name fails" "1" "$ec"
  assert_contains "trap rm: wrong name explained" "is not a decoy" "$out"
  assert_contains "trap rm: wrong name alerts" '"kind":"miss","operation":"trap rm"' "$(alerts_sent)"
  assert_eq "trap rm: real secret untouched" "real-value" "$(run_ok -c e2e-real.dev get -q aws.access.key.id)"
  assert_contains "trap rm: name asked when omitted" "removed" "$(printf '%s\n' "$lure" | run_all trap rm)"
  run_ok trap rm e2e-moved.dev >/dev/null
  assert_not_contains "trap rm: gone" "$lure" "$(run_ok --json list)"
  assert_contains "trap add: refuses a context in use" "already in use" "$(run_all trap add e2e-real.dev)"
  run_ok -c e2e-real.dev delete --all -y >/dev/null

  # Scrambling: off by default, so the reads above changed nothing.
  real_ctx="e2e-scramble.dev"
  run_ok -c "$real_ctx" add db.password -v "Sup3r-Secret!value" >/dev/null
  run_ok trap add "$lure" >/dev/null
  run_ok -c "$lure" get aws.access.key.id >/dev/null
  assert_eq "scramble: off by default" "Sup3r-Secret!value" "$(run_ok -c "$real_ctx" get -q db.password)"
  run_ok alerts scramble on >/dev/null
  assert_eq "scramble: waits for a decoy read" "Sup3r-Secret!value" "$(run_ok -c "$real_ctx" get -q db.password)"
  run_ok -c "$lure" get aws.access.key.id >/dev/null
  wrong=$(run_ok -c "$real_ctx" get -q db.password)
  assert_not_contains "scramble: real value withheld" "Sup3r-Secret!value" "$wrong"
  assert_eq "scramble: same wrong value every time" "$wrong" "$(run_ok -c "$real_ctx" get -q db.password)"
  assert_not_contains "scramble: env withheld too" "Sup3r-Secret!value" "$(run_ok -c "$real_ctx" env)"
  run_ok -c "$real_ctx" move db.password --to e2e-scramble.moved >/dev/null
  assert_contains "scramble: restore asks first" "Cancelled" "$(printf 'n\n' | run_all alerts restore)"
  printf 'y\n' | run_ok alerts restore >/dev/null
  assert_eq "scramble: restored, also after a move" "Sup3r-Secret!value" "$(run_ok -c e2e-scramble.moved get -q db.password)"
  run_ok alerts scramble off >/dev/null
  run_ok trap rm "$lure" >/dev/null
  run_ok -c e2e-scramble.moved delete --all -y >/dev/null

  ec=0
  out=$(printf '{"AWS_ACCESS_KEY_ID":"do-not-echo"}' | run_all trap add "$lure" --stdin) || ec=$?
  assert_exit "trap: malformed AWS input fails" "1" "$ec"
  assert_not_contains "trap: invalid JSON input redacted" "do-not-echo" "$out"
  synthetic_id=$(printf 'AKIA%016d' 1)
  printf '{"AWS_ACCESS_KEY_ID":"%s","AWS_SECRET_ACCESS_KEY":"%040d"}' "$synthetic_id" 0 | run_ok trap add "$lure" --stdin >/dev/null
  assert_eq "trap: imported pair" "$synthetic_id" "$(run_ok -c "$lure" get -q aws.access.key.id)"
  run_ok trap rm "$lure" >/dev/null

  assert_contains "alerts: defaults" '{"desktop":"window","webhook":null,"scramble":false,"scrambledSince":null,"readable":true}' "$(run_ok --json alerts)"
  : > "$ENVSEC_E2E_ALERTS"
  out=$(printf 'https://hooks.example.com/private-path\n' | run_all alerts webhook)
  assert_contains "alerts webhook: host shown" "hooks.example.com" "$out"
  assert_not_contains "alerts webhook: path hidden" "private-path" "$out"
  assert_not_contains "alerts: path hidden" "private-path" "$(run_ok alerts)"
  assert_contains "alerts webhook: http refused" "https" "$(printf 'http://example.com\n' | run_all alerts webhook)"
  run_ok alerts desktop off >/dev/null
  assert_contains "alerts: change announced" '"operation":"alerts desktop"' "$(alerts_sent)"
  assert_eq "alerts test: channels" '{"desktop":"off","systemLog":"sent","webhook":"sent"}' "$(run_ok --json alerts test)"
  : > "$ENVSEC_E2E_ALERTS"
  run_ok alerts webhook --remove >/dev/null
  assert_contains "alerts webhook: removal announced there first" '"channel":"webhook"' "$(alerts_sent)"
  unset ENVSEC_E2E_ALERTS
fi

# ─── 24. CLEANUP & VERIFY ────────────────────────────────────────────────────
echo ""
echo "── 24. CLEANUP ──"

for key in db.password api.token special.emoji special.utf8; do
  run_ok -c "$CTX" delete -y "$key" >/dev/null || true
done
for key in redis.host redis.port redis.password smtp.user smtp.pass smtp.host; do
  run_ok -c "$CTX2" delete -y "$key" >/dev/null || true
done

out=$(run_ok -c "$CTX" list || true)
assert_contains "cleanup: ctx1 empty" "No secrets" "$out"

out=$(run_ok -c "$CTX2" list || true)
assert_contains "cleanup: ctx2 empty" "No secrets" "$out"

# Check no envsec node processes are lingering (exclude biome/IDE processes)
ps_out=$(ps aux 2>/dev/null | grep "node.*dist/main.js" | grep -v grep || true)
if [[ -z "$ps_out" ]]; then
  green "  ✓ cleanup: no pending envsec processes"; ((PASS++))
else
  red "  ✗ cleanup: envsec processes still running"; red "    $ps_out"; ((FAIL++))
fi

# ─── RESULTS ──────────────────────────────────────────────────────────────────
echo ""
echo "═══════════════════════════════════════════════════════════════"
TOTAL=$((PASS + FAIL))
if [[ $FAIL -eq 0 ]]; then
  green "  RESULT: $PASS/$TOTAL tests passed ✓"
else
  red "  RESULT: $PASS/$TOTAL passed, $FAIL failed ✗"
fi
echo "═══════════════════════════════════════════════════════════════"
echo ""

exit "$FAIL"
