#!/usr/bin/env pwsh
#
# envsec — End-to-End Integration Test (Windows / PowerShell)
#
# Mirrors test/e2e-test.sh for Windows CI.
# Uses contexts "test.e2e" / "test.e2e-second" to avoid interfering with real data.
# Cleans up everything at the end and verifies no orphan secrets remain.
#
param()

$ErrorActionPreference = "Continue"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if ($env:ENVSEC_E2E_CLI) {
    $CLI = $env:ENVSEC_E2E_CLI
    if (-not $env:ENVSEC_E2E_ISOLATED) { $env:ENVSEC_E2E_ISOLATED = "0" }
} else {
    $CLI = Join-Path $ScriptDir "e2e-main.mjs"
    $env:ENVSEC_E2E_ISOLATED = "1"
}
$CTX = "test.e2e"
$CTX2 = "test.e2e-second"
$script:PASS = 0
$script:FAIL = 0

# ─── Helpers ──────────────────────────────────────────────────────────────────

function Green($msg)  { Write-Host "  ✓ $msg" -ForegroundColor Green }
function Red($msg)    { Write-Host "  ✗ $msg" -ForegroundColor Red }

function Assert-Eq {
    param([string]$Name, [string]$Expected, [string]$Actual)
    if ($Expected -eq $Actual) {
        Green $Name; $script:PASS++
    } else {
        Red $Name; Red "    expected: '$Expected'"; Red "    actual:   '$Actual'"; $script:FAIL++
    }
}

function Assert-Contains {
    param([string]$Name, [string]$Needle, [string]$Haystack)
    if ($Haystack.Contains($Needle)) {
        Green $Name; $script:PASS++
    } else {
        Red $Name; Red "    expected to contain: '$Needle'"; Red "    got: '$Haystack'"; $script:FAIL++
    }
}

function Assert-NotContains {
    param([string]$Name, [string]$Needle, [string]$Haystack)
    if (-not $Haystack.Contains($Needle)) {
        Green $Name; $script:PASS++
    } else {
        Red $Name; Red "    should NOT contain: '$Needle'"; $script:FAIL++
    }
}

function Assert-ExitCode {
    param([string]$Name, [int]$Expected, [int]$Actual)
    if ($Expected -eq $Actual) {
        Green $Name; $script:PASS++
    } else {
        Red $Name; Red "    expected exit: $Expected, got: $Actual"; $script:FAIL++
    }
}

function Assert-NonZeroExit {
    param([string]$Name, [int]$Actual)
    if ($Actual -ne 0) {
        Green $Name; $script:PASS++
    } else {
        Red $Name; Red "    expected non-zero exit, got: $Actual"; $script:FAIL++
    }
}

function Run-Ok {
    param([string[]]$CmdArgs)
    $stderrFile = [System.IO.Path]::GetTempFileName()
    try {
        $out = & node $CLI @CmdArgs 2>$stderrFile
        return ($out -join "`n")
    } finally {
        Remove-Item $stderrFile -Force -ErrorAction SilentlyContinue
    }
}

function Run-All {
    param([string[]]$CmdArgs)
    $stderrFile = [System.IO.Path]::GetTempFileName()
    try {
        $stdout = & node $CLI @CmdArgs 2>$stderrFile
        $stderr = Get-Content $stderrFile -Raw -ErrorAction SilentlyContinue
        $combined = @()
        if ($stdout) { $combined += $stdout }
        if ($stderr) { $combined += $stderr }
        return ($combined -join "`n")
    } finally {
        Remove-Item $stderrFile -Force -ErrorAction SilentlyContinue
    }
}

function Cleanup-Secrets {
    foreach ($key in @("db.password", "api.token", "special.chars", "special.emoji", "special.utf8", "special.amp", "stale.secret")) {
        & node $CLI -c $CTX delete -y $key 2>$null | Out-Null
    }
    foreach ($key in @("redis.host", "redis.port", "redis.password", "smtp.user", "smtp.pass")) {
        & node $CLI -c $CTX2 delete -y $key 2>$null | Out-Null
    }
    & node $CLI -c "test.e2e-all" delete --all -y 2>$null | Out-Null
    & node $CLI -c "test.e2e-expiry" delete --all -y 2>$null | Out-Null
    & node $CLI -c "test.e2e-rename" delete --all -y 2>$null | Out-Null
    & node $CLI -c "test.e2e-move-src" delete --all -y 2>$null | Out-Null
    & node $CLI -c "test.e2e-move-dst" delete --all -y 2>$null | Out-Null
    & node $CLI -c "test.e2e-copy-src" delete --all -y 2>$null | Out-Null
    & node $CLI -c "test.e2e-copy-dst" delete --all -y 2>$null | Out-Null
    & node $CLI -c "test.e2e-secret" delete --all -y 2>$null | Out-Null
    foreach ($ctx in @("e2e-rescue-app.dev", "e2e-rescue-app.prod", "e2e-rescue-bom.dev", "e2e-rescue-git.dev", "e2e-rescue-git.prod", "e2e-rescue-dup.dev")) {
        & node $CLI -c $ctx delete --all -y 2>$null | Out-Null
    }
    & node $CLI cmd delete "test-echo" 2>$null | Out-Null
    & node $CLI cmd delete "test-multi" 2>$null | Out-Null
}

$TmpDir = Join-Path ([System.IO.Path]::GetTempPath()) "envsec-e2e-$([System.Guid]::NewGuid().ToString('N').Substring(0,8))"
New-Item -ItemType Directory -Path $TmpDir -Force | Out-Null
$PrimaryDb = Join-Path $TmpDir "store.sqlite"
$env:ENVSEC_DB = $PrimaryDb
$env:ENVSEC_E2E_KEYCHAIN = Join-Path $TmpDir "keychain.json"

Cleanup-Secrets

try {

Write-Host ""
Write-Host "═══════════════════════════════════════════════════════════════"
Write-Host "  envsec — End-to-End Integration Test (Windows)"
Write-Host "═══════════════════════════════════════════════════════════════"

# ─── 1. ADD & GET ────────────────────────────────────────────────────────────
Write-Host ""
Write-Host "── 1. ADD & GET ──"

$out = Run-Ok @("-c", $CTX, "add", "db.password", "-v", "supersecret123")
Assert-Contains "add: conferma" "stored" $out

$out = Run-Ok @("-c", $CTX, "get", "db.password")
Assert-Eq "get: valore corretto" "supersecret123" $out.Trim()

Run-Ok @("-c", $CTX, "add", "api.token", "-v", "tok_abc_999") | Out-Null
$out = Run-Ok @("-c", $CTX, "get", "api.token")
Assert-Eq "get: secondo segreto" "tok_abc_999" $out.Trim()

# Overwrite
Run-Ok @("-c", $CTX, "add", "db.password", "-v", "newpassword") | Out-Null
$out = Run-Ok @("-c", $CTX, "get", "db.password")
Assert-Eq "add: sovrascrittura" "newpassword" $out.Trim()

# Special characters — now handled via P/Invoke (no cmdkey escaping issues)
$SpecialValue = 'p@ss w0rd!#$%'
Run-Ok @("-c", $CTX, "add", "special.chars", "-v", $SpecialValue) | Out-Null
$out = Run-Ok @("-c", $CTX, "get", "special.chars")
Assert-Eq "get: caratteri speciali" $SpecialValue $out.Trim()

# Non-ASCII / emoji (values are base64-encoded internally, works on all OS)
Run-Ok @("-c", $CTX, "add", "special.emoji", "-v", "hello ⭐ world 🚀") | Out-Null
$out = Run-Ok @("-c", $CTX, "get", "special.emoji")
Assert-Eq "get: emoji value decoded" "hello ⭐ world 🚀" $out.Trim()

Run-Ok @("-c", $CTX, "add", "special.utf8", "-v", "café résumé naïve") | Out-Null
$out = Run-Ok @("-c", $CTX, "get", "special.utf8")
Assert-Eq "get: accented chars" "café résumé naïve" $out.Trim()

# ─── 1b. GET --quiet ──────────────────────────────────────────────────────────
Write-Host ""
Write-Host "── 1b. GET --quiet ──"

$out = Run-Ok @("-c", $CTX, "get", "-q", "db.password")
Assert-Eq "get -q: only value" "newpassword" $out.Trim()

$out = Run-Ok @("-c", $CTX, "get", "--quiet", "api.token")
Assert-Eq "get --quiet: only value" "tok_abc_999" $out.Trim()

# ─── 2. LIST ─────────────────────────────────────────────────────────────────
Write-Host ""
Write-Host "── 2. LIST ──"

$out = Run-Ok @("-c", $CTX, "list")
Assert-Contains "list: db.password" "db.password" $out
Assert-Contains "list: api.token" "api.token" $out
Assert-Contains "list: special.chars" "special.chars" $out
Assert-Contains "list: summary count" "5 secrets in $CTX" $out

$out = Run-Ok @("list")
Assert-Contains "list contesti: test.e2e" "test.e2e" $out

$out = Run-Ok @("-c", $CTX, "--json", "list")
Assert-Contains "list --json: array" "[" $out
Assert-Contains "list --json: chiave" "db.password" $out

# ─── 3. SEARCH ───────────────────────────────────────────────────────────────
Write-Host ""
Write-Host "── 3. SEARCH ──"

$out = Run-Ok @("-c", $CTX, "search", "db*")
Assert-Contains "search: db.password" "db.password" $out
Assert-NotContains "search: no api.token" "api.token" $out

$out = Run-Ok @("-c", $CTX, "search", "*token*")
Assert-Contains "search wildcard: api.token" "api.token" $out

$out = Run-Ok @("search", "test*")
Assert-Contains "search contesti: test.e2e" "test.e2e" $out

# ─── 4. ENV-FILE ─────────────────────────────────────────────────────────────
Write-Host ""
Write-Host "── 4. ENV-FILE ──"

$EnvOut = Join-Path $TmpDir "test.env"
$out = Run-Ok @("-c", $CTX, "env-file", "-o", $EnvOut)
Assert-Contains "env-file: scritto" "Written" $out

$envContent = Get-Content $EnvOut -Raw
Assert-Contains "env-file: DB_PASSWORD" 'DB_PASSWORD="newpassword"' $envContent
Assert-Contains "env-file: API_TOKEN" 'API_TOKEN="tok_abc_999"' $envContent
Assert-Contains "env-file: quotato" '"' $envContent

# ─── 4b. ENV (export to stdout) ──────────────────────────────────────────────
Write-Host ""
Write-Host "── 4b. ENV ──"

$out = Run-Ok @("-c", $CTX, "env")
Assert-Contains "env: bash export db.password" "export DB_PASSWORD=" $out
Assert-Contains "env: bash export api.token" "export API_TOKEN=" $out
Assert-Contains "env: bash value" "newpassword" $out

$out = Run-Ok @("-c", $CTX, "env", "--shell", "bash")
Assert-Contains "env --shell bash: export" "export DB_PASSWORD=" $out

$out = Run-Ok @("-c", $CTX, "env", "--shell", "fish")
Assert-Contains "env --shell fish: set -gx" "set -gx DB_PASSWORD" $out

$out = Run-Ok @("-c", $CTX, "env", "--shell", "powershell")
Assert-Contains "env --shell powershell: `$env:" '$env:DB_PASSWORD' $out

$out = Run-Ok @("-c", $CTX, "env", "--unset")
Assert-Contains "env --unset bash: unset" "unset DB_PASSWORD" $out
Assert-Contains "env --unset bash: unset api" "unset API_TOKEN" $out

$out = Run-Ok @("-c", $CTX, "env", "--unset", "--shell", "fish")
Assert-Contains "env --unset fish: set -e" "set -e DB_PASSWORD" $out

$out = Run-Ok @("-c", $CTX, "env", "--unset", "--shell", "powershell")
Assert-Contains "env --unset powershell: Remove-Item" "Remove-Item" $out

# Empty context
$out = Run-All @("-c", "nonexistent.ctx.e2e", "env")
Assert-Contains "env: empty context message" "No secrets" $out

# ─── 5. LOAD ─────────────────────────────────────────────────────────────────
Write-Host ""
Write-Host "── 5. LOAD ──"

$LoadEnv = Join-Path $TmpDir "load-test.env"
@"
# Comment — should be ignored
REDIS_HOST=localhost
REDIS_PORT=6379
REDIS_PASSWORD=r3d1s_s3cr3t

SMTP_USER=mailer@example.com
SMTP_PASS="quoted value with spaces"
"@ | Set-Content -Path $LoadEnv -Encoding UTF8

$out = Run-Ok @("-c", $CTX2, "load", "-i", $LoadEnv)
Assert-Contains "load: done" "Done" $out
Assert-Contains "load: added" "added" $out

$out = Run-Ok @("-c", $CTX2, "get", "redis.host")
Assert-Eq "load: redis.host" "localhost" $out.Trim()

$out = Run-Ok @("-c", $CTX2, "get", "redis.port")
Assert-Eq "load: redis.port" "6379" $out.Trim()

$out = Run-Ok @("-c", $CTX2, "get", "redis.password")
Assert-Eq "load: redis.password" "r3d1s_s3cr3t" $out.Trim()

$out = Run-Ok @("-c", $CTX2, "get", "smtp.user")
Assert-Eq "load: smtp.user" "mailer@example.com" $out.Trim()

$out = Run-Ok @("-c", $CTX2, "get", "smtp.pass")
Assert-Eq "load: smtp.pass (quoted)" "quoted value with spaces" $out.Trim()

# Without --force: should skip duplicates
$out = Run-Ok @("-c", $CTX2, "load", "-i", $LoadEnv)
Assert-Contains "load no-force: skip" "skipped" $out

# With --force: should overwrite
$out = Run-Ok @("-c", $CTX2, "load", "-i", $LoadEnv, "-f")
Assert-Contains "load --force: overwritten" "overwritten" $out

# ─── 6. DELETE ────────────────────────────────────────────────────────────────
Write-Host ""
Write-Host "── 6. DELETE ──"

$out = Run-Ok @("-c", $CTX, "delete", "-y", "special.chars")
Assert-Contains "delete: confirmed" "removed" $out

# Verify secret no longer exists
& node $CLI -c $CTX get special.chars 2>$null | Out-Null
Assert-NonZeroExit "delete: get fails after delete" $LASTEXITCODE

# Other secrets still intact
$out = Run-Ok @("-c", $CTX, "get", "db.password")
Assert-Eq "delete: others intact" "newpassword" $out.Trim()

# ─── 6b. DELETE --all ──────────────────────────────────────────────────────────
Write-Host ""
Write-Host "── 6b. DELETE --all ──"

$CTX_ALL = "test.e2e-all"
Run-Ok @("-c", $CTX_ALL, "add", "one.key", "-v", "v1") | Out-Null
Run-Ok @("-c", $CTX_ALL, "add", "two.key", "-v", "v2") | Out-Null
Run-Ok @("-c", $CTX_ALL, "add", "three.key", "-v", "v3") | Out-Null

$out = Run-Ok @("-c", $CTX_ALL, "list")
Assert-Contains "delete --all: seeded one.key" "one.key" $out
Assert-Contains "delete --all: seeded two.key" "two.key" $out
Assert-Contains "delete --all: seeded three.key" "three.key" $out

$out = Run-Ok @("-c", $CTX_ALL, "delete", "--all", "-y")
Assert-Contains "delete --all: removed count" "Removed 3" $out

$out = Run-Ok @("-c", $CTX_ALL, "list")
Assert-Contains "delete --all: context empty" "No secrets" $out

$out = Run-Ok @("-c", $CTX_ALL, "delete", "--all", "-y")
Assert-Contains "delete --all: empty context" "No secrets" $out

# ─── 7. RUN ──────────────────────────────────────────────────────────────────
Write-Host ""
Write-Host "── 7. RUN ──"

$out = Run-Ok @("-c", $CTX, "run", "echo hello-no-secrets")
Assert-Contains "run: no secrets" "hello-no-secrets" $out

$out = Run-Ok @("-c", $CTX, "run", "echo {db.password}")
Assert-Contains "run: interpolation" "newpassword" $out

# cmd.exe metacharacters inside a placeholder value must stay literal
Run-Ok @("-c", $CTX, "add", "special.amp", "-v", "a&echo INJECTED|more") | Out-Null
$out = Run-Ok @("-c", $CTX, "run", "echo {special.amp}")
Assert-Contains "run: & | in value not interpreted" "a&echo INJECTED|more" $out
$out = Run-Ok @("-c", $CTX, "run", "echo plain!")
Assert-Contains "run: ! kept without placeholders" "plain!" $out

# Missing secret
$out = Run-All @("-c", $CTX, "run", "echo {nonexistent.key}")
$ec = $LASTEXITCODE
Assert-NonZeroExit "run: missing secret fails" $ec
Assert-Contains "run: missing message" "Missing" $out

# --inject: all context secrets available as env vars
$out = Run-Ok @("-c", $CTX, "run", "--inject", "echo %DB_PASSWORD%")
Assert-Contains "run --inject: db.password as env" "newpassword" $out

$out = Run-Ok @("-c", $CTX, "run", "-i", "echo %API_TOKEN%")
Assert-Contains "run -i: api.token as env" "tok_abc_999" $out

# --inject combined with placeholder interpolation
$out = Run-Ok @("-c", $CTX, "run", "--inject", "echo {db.password} %API_TOKEN%")
Assert-Contains "run --inject+placeholder: interpolated" "newpassword" $out
Assert-Contains "run --inject+placeholder: env var" "tok_abc_999" $out

# without --inject: env vars should NOT be set (cmd.exe leaves %VAR% as-is when undefined)
$out = Run-Ok @("-c", $CTX, "run", "echo %DB_PASSWORD%")
Assert-NotContains "run: no inject means no env" "newpassword" $out

# ─── 8. CMD ──────────────────────────────────────────────────────────────────
Write-Host ""
Write-Host "── 8. CMD ──"

$out = Run-Ok @("-c", $CTX, "run", "-s", "-n", "test-echo", "echo {db.password}")
Assert-Contains "cmd save: executed" "newpassword" $out

$out = Run-Ok @("cmd", "list")
Assert-Contains "cmd list: test-echo" "test-echo" $out

$out = Run-Ok @("cmd", "run", "test-echo")
Assert-Contains "cmd run: executed" "newpassword" $out

# cmd run --quiet: suppress informational output
$out = Run-Ok @("cmd", "run", "-q", "test-echo")
Assert-Contains "cmd run -q: executed" "newpassword" $out
Assert-NotContains "cmd run -q: no resolved msg" "Resolved" $out

$out = Run-Ok @("cmd", "run", "--quiet", "test-echo")
Assert-Contains "cmd run --quiet: executed" "newpassword" $out
Assert-NotContains "cmd run --quiet: no resolved msg" "Resolved" $out

# cmd run --inject: all context secrets as env vars
$out = Run-Ok @("-c", $CTX, "run", "-s", "-n", "test-multi", "echo {db.password} %API_TOKEN%")
Assert-Contains "cmd save multi: executed" "newpassword" $out

$out = Run-Ok @("cmd", "run", "--inject", "test-multi")
Assert-Contains "cmd run --inject: placeholder" "newpassword" $out
Assert-Contains "cmd run --inject: env var" "tok_abc_999" $out

& node $CLI cmd delete "test-multi" 2>$null | Out-Null

$out = Run-Ok @("cmd", "search", "test*")
Assert-Contains "cmd search: test-echo" "test-echo" $out

$out = Run-Ok @("cmd", "delete", "test-echo")
Assert-Contains "cmd delete: confirmed" "removed" $out

& node $CLI cmd run test-echo 2>$null | Out-Null
Assert-NonZeroExit "cmd delete: run fails after" $LASTEXITCODE

# ─── 9. ENVSEC_CONTEXT env var ───────────────────────────────────────────────
Write-Host ""
Write-Host "── 9. ENVSEC_CONTEXT ──"

$env:ENVSEC_CONTEXT = $CTX
$out = Run-Ok @("get", "db.password")
Assert-Eq "env var: get without -c" "newpassword" $out.Trim()

$out = Run-Ok @("list")
Assert-Contains "env var: list without -c" "db.password" $out
$env:ENVSEC_CONTEXT = $null

# ─── 10. ERROR HANDLING ──────────────────────────────────────────────────────
Write-Host ""
Write-Host "── 10. ERRORS ──"

& node $CLI get db.password 2>$null | Out-Null
Assert-NonZeroExit "error: missing context" $LASTEXITCODE

Run-Ok @("-c", $CTX, "add", "singlepart", "-v", "test-single") | Out-Null
$out = Run-Ok @("-c", $CTX, "get", "singlepart")
Assert-Eq "add: single-part key works" "test-single" $out.Trim()
Run-Ok @("-c", $CTX, "delete", "-y", "singlepart") | Out-Null

& node $CLI -c $CTX add "a..b" -v test 2>$null | Out-Null
Assert-NonZeroExit "error: key with empty parts" $LASTEXITCODE

& node $CLI -c "../../etc" get db.password 2>$null | Out-Null
Assert-NonZeroExit "error: path traversal context" $LASTEXITCODE

& node $CLI -c $CTX load -i "C:\nonexistent\file.env" 2>$null | Out-Null
Assert-NonZeroExit "error: load missing file" $LASTEXITCODE

# ─── 11. JSON OUTPUT ─────────────────────────────────────────────────────────
Write-Host ""
Write-Host "── 11. JSON ──"

$out = Run-Ok @("-c", $CTX, "--json", "get", "db.password")
Assert-Contains "json get: context field" '"context"' $out
Assert-Contains "json get: key field" '"key"' $out
Assert-Contains "json get: value field" '"value"' $out

$out = Run-Ok @("--json", "list")
Assert-Contains "json list: is array" "[" $out

# ─── 12. CUSTOM DATABASE PATH ────────────────────────────────────────────────
Write-Host ""
Write-Host "── 12. CUSTOM DB PATH ──"

$CustomDb = Join-Path $TmpDir "custom-store.sqlite"

$out = Run-Ok @("--db", $CustomDb, "-c", $CTX, "add", "db.custom", "-v", "custom-value")
Assert-Contains "db flag: add" "stored" $out

$out = Run-Ok @("--db", $CustomDb, "-c", $CTX, "get", "db.custom")
Assert-Eq "db flag: get" "custom-value" $out.Trim()

$out = Run-Ok @("--db", $CustomDb, "-c", $CTX, "list")
Assert-Contains "db flag: list shows custom secret" "db.custom" $out
Assert-NotContains "db flag: list no default secrets" "api.token" $out

$CustomDb2 = Join-Path $TmpDir "custom-store2.sqlite"
$env:ENVSEC_DB = $CustomDb2
$out = Run-Ok @("-c", $CTX, "add", "db.envvar", "-v", "envvar-value")
Assert-Contains "ENVSEC_DB: add" "stored" $out

$out = Run-Ok @("-c", $CTX, "get", "db.envvar")
Assert-Eq "ENVSEC_DB: get" "envvar-value" $out.Trim()

# --db flag takes precedence over ENVSEC_DB
$out = Run-Ok @("--db", $CustomDb, "-c", $CTX, "get", "db.custom")
Assert-Eq "db flag precedence over ENVSEC_DB" "custom-value" $out.Trim()
$env:ENVSEC_DB = $PrimaryDb

if (Test-Path $CustomDb) {
    Green "db flag: file created"; $script:PASS++
} else {
    Red "db flag: file not created at $CustomDb"; $script:FAIL++
}

# Clean up custom DB secrets
Run-Ok @("--db", $CustomDb, "-c", $CTX, "delete", "-y", "db.custom") | Out-Null
$env:ENVSEC_DB = $CustomDb2
Run-Ok @("-c", $CTX, "delete", "-y", "db.envvar") | Out-Null
$env:ENVSEC_DB = $PrimaryDb

# ─── 13. SECRET EXPIRY & AUDIT ───────────────────────────────────────────────
Write-Host ""
Write-Host "── 13. SECRET EXPIRY & AUDIT ──"

$CTX_EXP = "test.e2e-expiry"

$out = Run-Ok @("-c", $CTX_EXP, "add", "exp.short", "-v", "shortlived", "--expires", "1m")
Assert-Contains "add --expires: stored" "stored" $out
Assert-Contains "add --expires: expiry note" "expires:" $out

$out = Run-Ok @("-c", $CTX_EXP, "add", "exp.long", "-v", "longlived", "--expires", "1y")
Assert-Contains "add --expires long: stored" "stored" $out

Run-Ok @("-c", $CTX_EXP, "add", "exp.none", "-v", "noexpiry") | Out-Null

$out = Run-Ok @("-c", $CTX_EXP, "list")
Assert-Contains "list expiry: exp.short" "exp.short" $out
Assert-Contains "list expiry: expires marker" "expires" $out

$out = Run-Ok @("-c", $CTX_EXP, "--json", "get", "exp.short")
Assert-Contains "get json: expires_at field" '"expires_at"' $out

$out = Run-Ok @("-c", $CTX_EXP, "--json", "get", "exp.none")
Assert-Contains "get json: null expires_at" "null" $out

$out = Run-Ok @("-c", $CTX_EXP, "audit", "--within", "30d")
Assert-Contains "audit 30d: finds short" "exp.short" $out
Assert-NotContains "audit 30d: no long" "exp.long" $out

$out = Run-Ok @("-c", $CTX_EXP, "audit", "--within", "2y")
Assert-Contains "audit 2y: finds short" "exp.short" $out
Assert-Contains "audit 2y: finds long" "exp.long" $out

$out = Run-Ok @("audit", "--within", "2y")
Assert-Contains "audit all: finds expiry context" $CTX_EXP $out

$out = Run-Ok @("-c", $CTX_EXP, "--json", "audit", "--within", "2y")
Assert-Contains "audit json: is array" "[" $out
Assert-Contains "audit json: has key" '"key"' $out
Assert-Contains "audit json: has expired field" '"expired"' $out

$out = Run-Ok @("-c", $CTX_EXP, "audit", "--within", "0m")
Assert-Contains "audit 0m: nothing expired" "No secrets" $out

# Invalid duration
& node $CLI -c $CTX_EXP add exp.bad -v "x" --expires "abc" 2>$null | Out-Null
Assert-NonZeroExit "add: invalid duration fails" $LASTEXITCODE

# Update expiry on existing secret
$out = Run-Ok @("-c", $CTX_EXP, "add", "exp.short", "-v", "updated", "--expires", "7d")
Assert-Contains "add update expiry: stored" "stored" $out

Run-Ok @("-c", $CTX_EXP, "delete", "--all", "-y") | Out-Null

# ─── 14. ENV FILE EXPORT TRACKING ────────────────────────────────────────────
Write-Host ""
Write-Host "── 14. ENV FILE EXPORT TRACKING ──"

# Generate an env file — should be tracked
$EnvTrackOut = Join-Path $TmpDir "first-tracked.env"
Run-Ok @("-c", $CTX, "env-file", "-o", $EnvTrackOut) | Out-Null

# Audit should show the generated env file
$out = Run-Ok @("-c", $CTX, "audit", "--within", "30d")
Assert-Contains "audit env-file: shows path" $EnvTrackOut $out
Assert-Contains "audit env-file: section header" "Generated .env files" $out

# Generate a second env file with different path
$EnvTrackOut2 = Join-Path $TmpDir "second-tracked.env"
Run-Ok @("-c", $CTX, "env-file", "-o", $EnvTrackOut2) | Out-Null

# Audit without context should show all env files
$out = Run-Ok @("audit", "--within", "30d")
Assert-Contains "audit all env-files: first path" $EnvTrackOut $out
Assert-Contains "audit all env-files: second path" $EnvTrackOut2 $out

# Audit JSON should include env_files array
$out = Run-Ok @("-c", $CTX, "--json", "audit", "--within", "30d")
Assert-Contains "audit json: has env_files" '"env_files"' $out
Assert-Contains "audit json: has secrets key" '"secrets"' $out
# In JSON output, backslashes are escaped as \\, so we must match the escaped form
$EnvTrackOutJson = $EnvTrackOut.Replace('\', '\\')
Assert-Contains "audit json: env file path" $EnvTrackOutJson $out

# Delete a tracked env file and verify audit prunes it
Remove-Item $EnvTrackOut -Force -ErrorAction SilentlyContinue
$out = Run-Ok @("-c", $CTX, "audit", "--within", "30d")
Assert-Contains "audit prune: stale removed msg" "stale" $out
Assert-NotContains "audit prune: removed file gone" $EnvTrackOut $out
Assert-Contains "audit prune: existing file still shown" $EnvTrackOut2 $out

# Second audit should not show stale message (already cleaned)
$out = Run-Ok @("-c", $CTX, "audit", "--within", "30d")
Assert-NotContains "audit prune: no stale on second run" "stale" $out

# ─── 15. SHARE (GPG ENCRYPTION) ───────────────────────────────────────────────
Write-Host ""
Write-Host "── 15. SHARE ──"

# GPG tests are skipped on Windows CI.
# The GPG binary on GitHub Actions windows-latest is Git for Windows' MSYS2 build.
# MSYS2 automatically converts GNUPGHOME from Windows paths to Unix-style paths,
# but does it incorrectly (e.g. C:\Users\... becomes /d/a/.../C:\Users\...).
# Since share.ts uses execSync which inherits env vars, there's no way to prevent
# the MSYS2 path mangling. GPG share functionality is fully tested on macOS/Linux CI.
Write-Host "  ⚠ Skipping GPG share tests on Windows (MSYS2 path conversion issues)" -ForegroundColor Yellow

# ─── 16. STALE METADATA (get/delete orphaned secrets) ─────────────────────────
Write-Host ""
Write-Host "── 16. STALE METADATA ──"

$CTX_STALE = "test.e2e"

# Add a secret normally
Run-Ok @("-c", $CTX_STALE, "add", "stale.secret", "-v", "will-be-orphaned") | Out-Null

# Verify it works
$out = Run-Ok @("-c", $CTX_STALE, "get", "stale.secret")
Assert-Eq "stale: get before removal" "will-be-orphaned" $out.Trim()

# Delete directly from the credential store (bypass envsec), leaving metadata orphaned.
if ($env:ENVSEC_E2E_ISOLATED -eq "1") {
    & node $CLI "__e2e_delete_keychain" "envsec.${CTX_STALE}.stale" "secret" | Out-Null
} else {
    & cmd /c "cmdkey /delete:`"envsec:envsec.${CTX_STALE}.stale/secret`"" 2>$null | Out-Null
}

# get should fail with a helpful message suggesting delete
$out = Run-All @("-c", $CTX_STALE, "get", "stale.secret")
$ec = $LASTEXITCODE
Assert-ExitCode "stale: get exits with error" 1 $ec
Assert-Contains "stale: get mentions missing from keychain" "missing from the OS keychain" $out
Assert-Contains "stale: get suggests delete command" "envsec delete" $out

# get --quiet should also show the suggestion
$out = Run-All @("-c", $CTX_STALE, "get", "-q", "stale.secret")
$ec = $LASTEXITCODE
Assert-ExitCode "stale: get -q exits with error" 1 $ec
Assert-Contains "stale: get -q suggests delete" "envsec delete" $out

# list should still show the key (metadata exists)
$out = Run-Ok @("-c", $CTX_STALE, "list")
Assert-Contains "stale: list still shows key" "stale.secret" $out

# delete should succeed and clean up the orphaned metadata
$out = Run-Ok @("-c", $CTX_STALE, "delete", "-y", "stale.secret")
Assert-Contains "stale: delete succeeds" "removed" $out

# After delete, list should no longer show the key
$out = Run-Ok @("-c", $CTX_STALE, "list")
Assert-NotContains "stale: list after cleanup" "stale.secret" $out

# get should now fail with standard not found (no metadata either)
& node $CLI -c $CTX_STALE get stale.secret 2>$null | Out-Null
Assert-NonZeroExit "stale: get after cleanup fails" $LASTEXITCODE

# ─── 17. RENAME ───────────────────────────────────────────────────────────────
Write-Host ""
Write-Host "── 17. RENAME ──"

$CTX_REN = "test.e2e-rename"

# Seed secrets
Run-Ok @("-c", $CTX_REN, "add", "old.key", "-v", "rename-value") | Out-Null
Run-Ok @("-c", $CTX_REN, "add", "existing.key", "-v", "existing-value") | Out-Null

# Basic rename
$out = Run-Ok @("-c", $CTX_REN, "rename", "old.key", "new.key")
Assert-Contains "rename: success" "Renamed" $out
Assert-Contains "rename: shows old key" "old.key" $out
Assert-Contains "rename: shows new key" "new.key" $out

# Verify value moved
$out = Run-Ok @("-c", $CTX_REN, "get", "new.key")
Assert-Eq "rename: value preserved" "rename-value" $out.Trim()

# Old key should be gone
& node $CLI -c $CTX_REN get old.key 2>$null | Out-Null
Assert-NonZeroExit "rename: old key gone" $LASTEXITCODE

# Rename to existing key without --force should fail
$out = Run-All @("-c", $CTX_REN, "rename", "new.key", "existing.key")
$ec = $LASTEXITCODE
Assert-ExitCode "rename: conflict fails" 1 $ec
Assert-Contains "rename: conflict message" "already exists" $out

# Rename to existing key with --force should succeed
$out = Run-Ok @("-c", $CTX_REN, "rename", "new.key", "existing.key", "-f")
Assert-Contains "rename: force success" "Renamed" $out

$out = Run-Ok @("-c", $CTX_REN, "get", "existing.key")
Assert-Eq "rename: force value" "rename-value" $out.Trim()

# Rename same key should fail
$out = Run-All @("-c", $CTX_REN, "rename", "existing.key", "existing.key")
$ec = $LASTEXITCODE
Assert-NonZeroExit "rename: same key fails" $ec

# JSON output
Run-Ok @("-c", $CTX_REN, "add", "json.test", "-v", "json-val") | Out-Null
$out = Run-Ok @("-c", $CTX_REN, "--json", "rename", "json.test", "json.renamed")
Assert-Contains "rename json: action" '"rename"' $out
Assert-Contains "rename json: from" '"json.test"' $out
Assert-Contains "rename json: to" '"json.renamed"' $out

# Clean up
Run-Ok @("-c", $CTX_REN, "delete", "--all", "-y") | Out-Null

# ─── 18. MOVE ─────────────────────────────────────────────────────────────────
Write-Host ""
Write-Host "── 18. MOVE ──"

$CTX_MSRC = "test.e2e-move-src"
$CTX_MDST = "test.e2e-move-dst"

# Seed source context
Run-Ok @("-c", $CTX_MSRC, "add", "redis.host", "-v", "localhost") | Out-Null
Run-Ok @("-c", $CTX_MSRC, "add", "redis.port", "-v", "6379") | Out-Null
Run-Ok @("-c", $CTX_MSRC, "add", "redis.password", "-v", "r3d1s") | Out-Null
Run-Ok @("-c", $CTX_MSRC, "add", "api.token", "-v", "tok_move") | Out-Null

# Move single key
$out = Run-Ok @("-c", $CTX_MSRC, "move", "api.token", "--to", $CTX_MDST)
Assert-Contains "move single: success" "Moved" $out
Assert-Contains "move single: count" "1 secret" $out

# Verify moved
$out = Run-Ok @("-c", $CTX_MDST, "get", "api.token")
Assert-Eq "move single: value in target" "tok_move" $out.Trim()

# Source should not have it
& node $CLI -c $CTX_MSRC get api.token 2>$null | Out-Null
Assert-NonZeroExit "move single: gone from source" $LASTEXITCODE

# Move with glob pattern (redis.*)
$out = Run-Ok @("-c", $CTX_MSRC, "move", "redis.*", "--to", $CTX_MDST, "-y")
Assert-Contains "move glob: success" "Moved" $out
Assert-Contains "move glob: count" "3 secrets" $out

# Verify all redis keys moved
$out = Run-Ok @("-c", $CTX_MDST, "get", "redis.host")
Assert-Eq "move glob: redis.host" "localhost" $out.Trim()
$out = Run-Ok @("-c", $CTX_MDST, "get", "redis.port")
Assert-Eq "move glob: redis.port" "6379" $out.Trim()
$out = Run-Ok @("-c", $CTX_MDST, "get", "redis.password")
Assert-Eq "move glob: redis.password" "r3d1s" $out.Trim()

# Source should be empty
$out = Run-Ok @("-c", $CTX_MSRC, "list")
Assert-Contains "move glob: source empty" "No secrets" $out

# Move with --all
Run-Ok @("-c", $CTX_MSRC, "add", "new.one", "-v", "v1") | Out-Null
Run-Ok @("-c", $CTX_MSRC, "add", "new.two", "-v", "v2") | Out-Null

# Clean target first to avoid conflicts
Run-Ok @("-c", $CTX_MDST, "delete", "--all", "-y") | Out-Null

$out = Run-Ok @("-c", $CTX_MSRC, "move", "--all", "--to", $CTX_MDST, "-y")
Assert-Contains "move all: success" "Moved" $out
Assert-Contains "move all: count" "2 secrets" $out

# Conflict detection
Run-Ok @("-c", $CTX_MSRC, "add", "conflict.key", "-v", "src-val") | Out-Null
Run-Ok @("-c", $CTX_MDST, "add", "conflict.key", "-v", "dst-val") | Out-Null

$out = Run-All @("-c", $CTX_MSRC, "move", "conflict.key", "--to", $CTX_MDST)
$ec = $LASTEXITCODE
Assert-NonZeroExit "move conflict: fails" $ec
Assert-Contains "move conflict: message" "already has" $out

# Move with --force overwrites
$out = Run-Ok @("-c", $CTX_MSRC, "move", "conflict.key", "--to", $CTX_MDST, "-f")
Assert-Contains "move force: success" "Moved" $out

$out = Run-Ok @("-c", $CTX_MDST, "get", "conflict.key")
Assert-Eq "move force: value overwritten" "src-val" $out.Trim()

# Same context should fail
Run-Ok @("-c", $CTX_MSRC, "add", "same.ctx", "-v", "val") | Out-Null
$out = Run-All @("-c", $CTX_MSRC, "move", "same.ctx", "--to", $CTX_MSRC)
$ec = $LASTEXITCODE
Assert-NonZeroExit "move same ctx: fails" $ec

# JSON output
Run-Ok @("-c", $CTX_MSRC, "add", "json.move", "-v", "jval") | Out-Null
& node $CLI -c $CTX_MDST delete -y json.move 2>$null | Out-Null
$out = Run-Ok @("-c", $CTX_MSRC, "--json", "move", "json.move", "--to", $CTX_MDST)
Assert-Contains "move json: action" '"move"' $out
Assert-Contains "move json: from" $CTX_MSRC $out
Assert-Contains "move json: to" $CTX_MDST $out

# Clean up
Run-Ok @("-c", $CTX_MSRC, "delete", "--all", "-y") | Out-Null
Run-Ok @("-c", $CTX_MDST, "delete", "--all", "-y") | Out-Null

# ─── 19. COPY ─────────────────────────────────────────────────────────────────
Write-Host ""
Write-Host "── 19. COPY ──"

$CTX_CSRC = "test.e2e-copy-src"
$CTX_CDST = "test.e2e-copy-dst"

# Seed source context
Run-Ok @("-c", $CTX_CSRC, "add", "redis.host", "-v", "localhost") | Out-Null
Run-Ok @("-c", $CTX_CSRC, "add", "redis.port", "-v", "6379") | Out-Null
Run-Ok @("-c", $CTX_CSRC, "add", "redis.password", "-v", "r3d1s") | Out-Null
Run-Ok @("-c", $CTX_CSRC, "add", "api.token", "-v", "tok_copy") | Out-Null

# Copy single key
$out = Run-Ok @("-c", $CTX_CSRC, "copy", "api.token", "--to", $CTX_CDST)
Assert-Contains "copy single: success" "Copied" $out
Assert-Contains "copy single: count" "1 secret" $out

# Verify copied
$out = Run-Ok @("-c", $CTX_CDST, "get", "api.token")
Assert-Eq "copy single: value in target" "tok_copy" $out.Trim()

# Source should still have it (unlike move)
$out = Run-Ok @("-c", $CTX_CSRC, "get", "api.token")
Assert-Eq "copy single: source intact" "tok_copy" $out.Trim()

# Copy with glob pattern (redis.*)
$out = Run-Ok @("-c", $CTX_CSRC, "copy", "redis.*", "--to", $CTX_CDST, "-y")
Assert-Contains "copy glob: success" "Copied" $out
Assert-Contains "copy glob: count" "3 secrets" $out

# Verify all redis keys copied
$out = Run-Ok @("-c", $CTX_CDST, "get", "redis.host")
Assert-Eq "copy glob: redis.host" "localhost" $out.Trim()
$out = Run-Ok @("-c", $CTX_CDST, "get", "redis.password")
Assert-Eq "copy glob: redis.password" "r3d1s" $out.Trim()

# Source still has everything
$out = Run-Ok @("-c", $CTX_CSRC, "list")
Assert-Contains "copy glob: source has redis.host" "redis.host" $out
Assert-Contains "copy glob: source has api.token" "api.token" $out

# Copy with --all
Run-Ok @("-c", $CTX_CDST, "delete", "--all", "-y") | Out-Null
$out = Run-Ok @("-c", $CTX_CSRC, "copy", "--all", "--to", $CTX_CDST, "-y")
Assert-Contains "copy all: success" "Copied" $out
Assert-Contains "copy all: count" "4 secrets" $out

# Conflict detection
$out = Run-All @("-c", $CTX_CSRC, "copy", "api.token", "--to", $CTX_CDST)
$ec = $LASTEXITCODE
Assert-NonZeroExit "copy conflict: fails" $ec
Assert-Contains "copy conflict: message" "already has" $out

# Copy with --force overwrites
Run-Ok @("-c", $CTX_CSRC, "add", "api.token", "-v", "updated-tok") | Out-Null
$out = Run-Ok @("-c", $CTX_CSRC, "copy", "api.token", "--to", $CTX_CDST, "-f")
Assert-Contains "copy force: success" "Copied" $out

$out = Run-Ok @("-c", $CTX_CDST, "get", "api.token")
Assert-Eq "copy force: value overwritten" "updated-tok" $out.Trim()

# Same context should fail
$out = Run-All @("-c", $CTX_CSRC, "copy", "api.token", "--to", $CTX_CSRC)
$ec = $LASTEXITCODE
Assert-NonZeroExit "copy same ctx: fails" $ec

# JSON output
& node $CLI -c $CTX_CDST delete -y json.copy 2>$null | Out-Null
Run-Ok @("-c", $CTX_CSRC, "add", "json.copy", "-v", "jval") | Out-Null
$out = Run-Ok @("-c", $CTX_CSRC, "--json", "copy", "json.copy", "--to", $CTX_CDST)
Assert-Contains "copy json: action" '"copy"' $out
Assert-Contains "copy json: from" $CTX_CSRC $out
Assert-Contains "copy json: to" $CTX_CDST $out

# Clean up
Run-Ok @("-c", $CTX_CSRC, "delete", "--all", "-y") | Out-Null
Run-Ok @("-c", $CTX_CDST, "delete", "--all", "-y") | Out-Null

# ─── 20. DOCTOR ───────────────────────────────────────────────────────────────
Write-Host ""
Write-Host "── 20. DOCTOR ──"

if ($env:ENVSEC_E2E_ISOLATED -eq "1") {
    Write-Host "  ⚠ Skipping doctor tests with the isolated credential-store fixture" -ForegroundColor Yellow
} else {
    # Basic doctor run should succeed
    $out = Run-Ok @("doctor")
    $ec = $LASTEXITCODE
    Assert-ExitCode "doctor: exit 0" 0 $ec
    Assert-Contains "doctor: shows version" "Version" $out
    Assert-Contains "doctor: shows platform" "Platform" $out
    Assert-Contains "doctor: shows node" "Node.js" $out
    Assert-Contains "doctor: shows credential store" "Credential store" $out
    Assert-Contains "doctor: shows database" "Database" $out
    Assert-Contains "doctor: shows integrity" "integrity" $out
    Assert-Contains "doctor: shows orphaned" "Orphaned" $out
    Assert-Contains "doctor: shows expired" "Expired" $out
    Assert-Contains "doctor: all passed" "passed" $out

    # JSON output
    $out = Run-Ok @("--json", "doctor")
    Assert-Contains "doctor json: is array" "[" $out
    Assert-Contains "doctor json: has name" '"name"' $out
    Assert-Contains "doctor json: has ok" '"ok"' $out

    # Doctor with custom --db
    $DoctorDb = Join-Path $TmpDir "doctor-test.sqlite"
    $out = Run-Ok @("--db", $DoctorDb, "doctor")
    Assert-Contains "doctor --db: shows database" "Database" $out
}

# ─── 21. SECRET (generate & store) ────────────────────────────────────────────
Write-Host ""
Write-Host "── 21. SECRET ──"

$CTX_SEC = "test.e2e-secret"

# Basic secret generation (default: alphanumeric, 32 chars)
$out = Run-Ok @("-c", $CTX_SEC, "secret", "gen.basic")
Assert-Contains "secret: Generated" "Generated" $out
Assert-Contains "secret: stored" "stored" $out
Assert-Contains "secret: alphanumeric label" "alphanumeric" $out

# Verify the secret was stored and is retrievable
$val = (Run-Ok @("-c", $CTX_SEC, "get", "gen.basic")).Trim()
Assert-Eq "secret: default length 32" "32" "$($val.Length)"

# Custom length
$out = Run-Ok @("-c", $CTX_SEC, "secret", "gen.long", "--length", "64")
Assert-Contains "secret long: Generated 64" "64" $out
$val = (Run-Ok @("-c", $CTX_SEC, "get", "gen.long")).Trim()
Assert-Eq "secret: custom length 64" "64" "$($val.Length)"

# Short length
Run-Ok @("-c", $CTX_SEC, "secret", "gen.short", "-l", "8") | Out-Null
$val = (Run-Ok @("-c", $CTX_SEC, "get", "gen.short")).Trim()
Assert-Eq "secret: short length 8" "8" "$($val.Length)"

# Alphanumeric only (explicit flag)
$out = Run-Ok @("-c", $CTX_SEC, "secret", "gen.alnum", "--alphanumeric")
Assert-Contains "secret alnum: alphanumeric" "alphanumeric" $out
$val = (Run-Ok @("-c", $CTX_SEC, "get", "gen.alnum")).Trim()
if ($val -match '^[a-zA-Z0-9]+$') {
    Green "secret alnum: only alphanumeric chars"; $script:PASS++
} else {
    Red "secret alnum: unexpected chars in '$val'"; $script:FAIL++
}

# Special characters
$out = Run-Ok @("-c", $CTX_SEC, "secret", "gen.special", "--special")
Assert-Contains "secret special: special label" "special" $out

# All printable characters
$out = Run-Ok @("-c", $CTX_SEC, "secret", "gen.all", "--all-chars")
Assert-Contains "secret all: all printable label" "all printable" $out

# Prefix
$out = Run-Ok @("-c", $CTX_SEC, "secret", "gen.prefix", "--prefix", "sk_", "--length", "16")
Assert-Contains "secret prefix: prefix label" "sk_" $out
$val = (Run-Ok @("-c", $CTX_SEC, "get", "gen.prefix")).Trim()
Assert-Contains "secret prefix: value starts with sk_" "sk_" $val
# Total length = prefix (3) + generated (16) = 19
Assert-Eq "secret prefix: total length" "19" "$($val.Length)"

# With expiry
$out = Run-Ok @("-c", $CTX_SEC, "secret", "gen.expiry", "--length", "16", "--expires", "7d")
Assert-Contains "secret expiry: stored" "stored" $out
Assert-Contains "secret expiry: expires" "expires" $out

# Invalid length (0)
& node $CLI -c $CTX_SEC secret gen.bad --length 0 2>$null | Out-Null
Assert-NonZeroExit "secret: length 0 fails" $LASTEXITCODE

# Overwrite existing secret
$out = Run-Ok @("-c", $CTX_SEC, "secret", "gen.basic", "--length", "16")
Assert-Contains "secret overwrite: stored" "stored" $out
$val = (Run-Ok @("-c", $CTX_SEC, "get", "gen.basic")).Trim()
Assert-Eq "secret overwrite: new length 16" "16" "$($val.Length)"

# ── Standalone mode (no context, no key — password generator) ──

# Standalone: just prints the value, no "stored" message
$val = (Run-Ok @("secret", "--length", "20")).Trim()
Assert-Eq "secret standalone: length 20" "20" "$($val.Length)"

# Standalone: with prefix
$val = (Run-Ok @("secret", "--prefix", "pk_", "--length", "12")).Trim()
Assert-Eq "secret standalone prefix: total length" "15" "$($val.Length)"
Assert-Contains "secret standalone prefix: starts with pk_" "pk_" $val

# Standalone: special chars
$val = (Run-Ok @("secret", "--special", "--length", "32")).Trim()
Assert-Eq "secret standalone special: length 32" "32" "$($val.Length)"

# Standalone: all chars
$val = (Run-Ok @("secret", "--all-chars", "--length", "16")).Trim()
Assert-Eq "secret standalone all: length 16" "16" "$($val.Length)"

# Standalone: no key but with context — still standalone (key missing)
$val = (Run-Ok @("-c", $CTX_SEC, "secret", "--length", "10")).Trim()
Assert-Eq "secret no-key: length 10" "10" "$($val.Length)"

# A key without a context is an error: the value would be printed and never stored
& node $CLI secret my.key --length 10 2>$null | Out-Null
Assert-NonZeroExit "secret no-ctx: fails" $LASTEXITCODE

# Clean up
Run-Ok @("-c", $CTX_SEC, "delete", "--all", "-y") | Out-Null

# ─── 21b. RESCUE ──────────────────────────────────────────────────────────────
Write-Host ""
Write-Host "── 21b. RESCUE ──"

function Write-EnvFile {
    param([string]$Path, [string]$Content)
    # UTF-8 without BOM, LF line endings: what most editors write.
    [System.IO.File]::WriteAllText($Path, $Content, [System.Text.UTF8Encoding]::new($false))
}

$RescueDir = Join-Path $TmpDir "rescue"
$RescueApp = Join-Path $RescueDir "e2e-rescue-app"
New-Item -ItemType Directory -Path (Join-Path $RescueApp "node_modules\dep") -Force | Out-Null
Write-EnvFile (Join-Path $RescueApp ".env") "API_TOKEN=rescue_token_123`nPORT=3000`n"
Write-EnvFile (Join-Path $RescueApp ".env.local") "PORT=4000`n"
Write-EnvFile (Join-Path $RescueApp ".env.production") "DB_URL=`"postgres://prod`"`n"
Write-EnvFile (Join-Path $RescueApp ".env.example") "API_TOKEN=`n"
Write-EnvFile (Join-Path $RescueApp "node_modules\dep\.env") "IGNORED=yes`n"
Write-EnvFile (Join-Path $RescueApp "package.json") "{}`n"

function Get-RescueFiles {
    $names = @(".env", ".env.local", ".env.production", ".env.example") |
        Where-Object { Test-Path -LiteralPath (Join-Path $RescueApp $_) }
    return ($names -join " ")
}

# Default: report only, changes nothing
$out = Run-Ok @("rescue", $RescueDir)
Assert-Contains "rescue report: dev context" "e2e-rescue-app.dev" $out
Assert-Contains "rescue report: prod context" "e2e-rescue-app.prod" $out
Assert-Contains "rescue report: totals" "3 secrets in 3 files" $out
Assert-NotContains "rescue report: skips templates" ".env.example" $out
Assert-Contains "rescue report: nothing changed" "Nothing changed" $out
Assert-Contains "rescue report: suggests --import" "--import" $out
$out = Run-Ok @("-c", "e2e-rescue-app.dev", "list")
Assert-Contains "rescue report: nothing imported" "No secrets" $out

$out = Run-Ok @("--json", "rescue", $RescueDir)
Assert-Contains "rescue --json: secrets" '"secrets":3' $out
Assert-Contains "rescue --json: changed" '"changed":false' $out

# --remove-plaintext before --import: nothing is in the keychain, nothing deleted
$out = Run-Ok @("rescue", $RescueDir, "--remove-plaintext", "--no-gitignore")
Assert-Contains "rescue remove before import: none removed" "0 plaintext files removed" $out
Assert-Contains "rescue remove before import: reason" "not in the keychain yet" $out
Assert-Eq "rescue remove before import: files intact" ".env .env.local .env.production .env.example" (Get-RescueFiles)

# --import keeps the plaintext files
$out = Run-Ok @("rescue", $RescueDir, "--import", "--no-gitignore")
Assert-Contains "rescue import: summary" "3 secrets secured" $out
Assert-Contains "rescue import: files kept" "3 plaintext files left in place" $out
$out = Run-Ok @("-c", "e2e-rescue-app.dev", "get", "-q", "api.token")
Assert-Eq "rescue import: api.token" "rescue_token_123" $out.Trim()
$out = Run-Ok @("-c", "e2e-rescue-app.dev", "get", "-q", "port")
Assert-Eq "rescue import: .env.local overrides .env" "4000" $out.Trim()
$out = Run-Ok @("-c", "e2e-rescue-app.prod", "get", "-q", "db.url")
Assert-Eq "rescue import: quoted value" "postgres://prod" $out.Trim()
Assert-Eq "rescue import: no file deleted" ".env .env.local .env.production .env.example" (Get-RescueFiles)

# --remove-plaintext after the import deletes only fully secured files
$out = Run-Ok @("rescue", $RescueDir, "--remove-plaintext", "--no-gitignore")
Assert-Contains "rescue remove: removed" "2 plaintext files removed" $out
Assert-Contains "rescue remove: kept reason" "overridden by .env.local" $out
Assert-Eq "rescue remove: right files deleted" ".env .env.example" (Get-RescueFiles)

# A value that differs from the keychain is a conflict unless --force
Write-EnvFile (Join-Path $RescueApp ".env") "API_TOKEN=rotated_token_456`n"
$out = Run-Ok @("rescue", $RescueDir, "--import", "--no-gitignore")
Assert-Contains "rescue conflict: reported" "different value" $out
$out = Run-Ok @("-c", "e2e-rescue-app.dev", "get", "-q", "api.token")
Assert-Eq "rescue conflict: value kept" "rescue_token_123" $out.Trim()
Run-Ok @("rescue", $RescueDir, "--import", "--force", "--no-gitignore") | Out-Null
$out = Run-Ok @("-c", "e2e-rescue-app.dev", "get", "-q", "api.token")
Assert-Eq "rescue --force: overwritten" "rotated_token_456" $out.Trim()

# CRLF line endings and a UTF-8 BOM (Notepad, Windows PowerShell 5)
$RescueBomDir = Join-Path $TmpDir "rescue-bom"
$RescueBomApp = Join-Path $RescueBomDir "e2e-rescue-bom"
New-Item -ItemType Directory -Path $RescueBomApp -Force | Out-Null
[System.IO.File]::WriteAllText((Join-Path $RescueBomApp ".env"), "API_TOKEN=bom_token_789`r`nPORT=5000`r`n", [System.Text.UTF8Encoding]::new($true))
Run-Ok @("rescue", $RescueBomDir, "--import", "--no-gitignore") | Out-Null
$out = Run-Ok @("-c", "e2e-rescue-bom.dev", "get", "-q", "api.token")
Assert-Eq "rescue bom/crlf: first key readable" "bom_token_789" $out.Trim()
$out = Run-Ok @("-c", "e2e-rescue-bom.dev", "get", "-q", "port")
Assert-Eq "rescue bom/crlf: no trailing CR" "5000" $out.Trim()

# git integration: .gitignore, committed files, duplicates, invalid names
$RescueGitDir = Join-Path $TmpDir "rescue-git"
$RescueGitApp = Join-Path $RescueGitDir "e2e-rescue-git"
$RescueDupApp = Join-Path $RescueGitDir "e2e-rescue-dup"
New-Item -ItemType Directory -Path $RescueGitApp -Force | Out-Null
New-Item -ItemType Directory -Path $RescueDupApp -Force | Out-Null
git -C $RescueGitApp init -q 2>$null | Out-Null
Write-EnvFile (Join-Path $RescueGitApp ".env") "SHARED_KEY=shared-value-123456`nBAD__NAME=x`n"
Write-EnvFile (Join-Path $RescueGitApp ".env.production") "DB_URL=postgres://committed`n"
git -C $RescueGitApp add .env.production 2>$null | Out-Null
git -C $RescueGitApp -c user.name=e2e -c user.email=e2e@example.com commit -qm init 2>$null | Out-Null
Write-EnvFile (Join-Path $RescueDupApp ".env") "SHARED_KEY=shared-value-123456`n"
$RescueGitignore = Join-Path $RescueGitApp ".gitignore"

$out = Run-Ok @("rescue", $RescueGitDir)
Assert-Contains "rescue git: committed file flagged" "committed to git" $out
Assert-Contains "rescue git: duplicate value" "appears in more than one place" $out
Assert-NotContains "rescue git: duplicate value never printed" "shared-value-123456" $out
Assert-Contains "rescue git: invalid name listed" "BAD__NAME" $out
Assert-Eq "rescue git: report leaves .gitignore alone" "False" "$(Test-Path -LiteralPath $RescueGitignore)"

$out = Run-Ok @("rescue", $RescueGitDir, "--import")
Assert-Contains "rescue git: .gitignore updated" "added to" $out
$lines = @(Get-Content -LiteralPath $RescueGitignore -ErrorAction SilentlyContinue)
Assert-Eq "rescue git: .gitignore has .env" "1" "$(@($lines | Where-Object { $_ -eq '.env' }).Count)"
Assert-Eq "rescue git: .gitignore has .env.production" "1" "$(@($lines | Where-Object { $_ -eq '.env.production' }).Count)"
Run-Ok @("rescue", $RescueGitDir, "--import") | Out-Null
$lines = @(Get-Content -LiteralPath $RescueGitignore -ErrorAction SilentlyContinue)
Assert-Eq "rescue git: no duplicate .gitignore lines" "1" "$(@($lines | Where-Object { $_ -eq '.env' }).Count)"

foreach ($ctx in @("e2e-rescue-app.dev", "e2e-rescue-app.prod", "e2e-rescue-bom.dev", "e2e-rescue-git.dev", "e2e-rescue-git.prod", "e2e-rescue-dup.dev")) {
    Run-Ok @("-c", $ctx, "delete", "--all", "-y") | Out-Null
}

if ($env:ENVSEC_E2E_ISOLATED -eq "1") {
    $lure = "e2e-decoy.dev"
    Assert-Contains "trap: armed" "hidden" (Run-Ok @("trap","add",$lure,"--template","aws"))
    Assert-NotContains "trap: hidden" $lure (Run-Ok @("--json","list"))
    Assert-NotContains "trap: hidden in search" $lure (Run-Ok @("search","e2e-*"))
    Assert-NotContains "list: no alternate inventory" "--all" (Run-Ok @("list","--help"))
    Assert-NotContains "search: no alternate inventory" "--all" (Run-Ok @("search","--help"))
    Assert-Contains "trap: admin listing" $lure (Run-Ok @("trap","list"))
    Assert-NotContains "trap: completion" $lure (Run-Ok @("__complete","contexts"))
    Assert-NotContains "trap: no false positives" '"kind":"read"' (Run-Ok @("--json","trap","log"))
    $value = Run-Ok @("-c",$lure,"get","-q","aws.access.key.id")
    Assert-Contains "trap: synthetic value" "AKIA" $value
    Assert-Contains "trap: test event" "Test event recorded" (Run-Ok @("trap","test"))
    $events = Run-Ok @("--json","trap","log")
    Assert-Contains "trap: logged get" '"operation":"get"' $events
    Assert-NotContains "trap: no value in log" $value $events
    Assert-Contains "trap: remove" "Removed decoy" (Run-Ok @("trap","remove",$lure))
    Assert-Eq "trap: retired" "[]" (Run-Ok @("--json","-c",$lure,"list"))
}

# ─── 22. CLEANUP & VERIFY ────────────────────────────────────────────────────
Write-Host ""
Write-Host "── 22. CLEANUP ──"

foreach ($key in @("db.password", "api.token", "special.emoji", "special.utf8")) {
    Run-Ok @("-c", $CTX, "delete", "-y", $key) | Out-Null
}
foreach ($key in @("redis.host", "redis.port", "redis.password", "smtp.user", "smtp.pass")) {
    Run-Ok @("-c", $CTX2, "delete", "-y", $key) | Out-Null
}

$out = Run-Ok @("-c", $CTX, "list")
Assert-Contains "cleanup: ctx1 empty" "No secrets" $out

$out = Run-Ok @("-c", $CTX2, "list")
Assert-Contains "cleanup: ctx2 empty" "No secrets" $out

# ─── RESULTS ──────────────────────────────────────────────────────────────────
Write-Host ""
Write-Host "═══════════════════════════════════════════════════════════════"
$Total = $script:PASS + $script:FAIL
if ($script:FAIL -eq 0) {
    Write-Host "  RESULT: $($script:PASS)/$Total tests passed ✓" -ForegroundColor Green
} else {
    Write-Host "  RESULT: $($script:PASS)/$Total passed, $($script:FAIL) failed ✗" -ForegroundColor Red
}
Write-Host "═══════════════════════════════════════════════════════════════"
Write-Host ""

} finally {
    Cleanup-Secrets
    Remove-Item -Recurse -Force $TmpDir -ErrorAction SilentlyContinue
}

exit $script:FAIL
