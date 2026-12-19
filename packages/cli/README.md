# envsec

Secure environment secrets management using native OS credential stores.

## Demo

<!-- https://github.com/user-attachments/assets/ce744e1f-7a6f-4571-8bdc-9dc63cf42ed8 -->

![Image](https://raw.githubusercontent.com/davidnussio/envsec/328e0773aad6a4c10f399f40f1a750904df334c3/assets/terminal-1.gif)

## Features

- Store secrets in your OS native credential store (not plain text files)
- Cross-platform: macOS, Linux, Windows
- Organize secrets by context (e.g. `myapp.dev`, `stripe-api.prod`, `work.staging`)
- Track secret metadata (key names, timestamps) via SQLite
- Search contexts and secrets with glob patterns
- Catch whoever reads what they should not with decoy contexts, and get alerted on your desktop or through a webhook
- Run commands with secret interpolation
- Save and rerun commands with `cmd` (search, list, run, delete)
- Export secrets to `.env` files (with generation tracking via `audit`)
- Export secrets as shell environment variables (`eval "$(envsec env)"`)
- Load secrets from `.env` or JSON files (with conflict detection)
- Rescue every plaintext `.env` file in a directory tree into the keychain (`envsec rescue ~/projects --import`)
- Share secrets encrypted with GPG for team members
- Use a kubeconfig and SSH keys only inside `envsec shell`, with no credential in clear on disk (experimental)

## Requirements

- Node.js >= 22.13

### macOS

No extra dependencies. Uses the built-in Keychain via the `security` CLI tool.

### Linux

Requires `libsecret-tools` (provides the `secret-tool` command), which talks to GNOME Keyring, KDE Wallet, or any Secret Service API provider via D-Bus.

```bash
# Debian / Ubuntu
sudo apt install libsecret-tools

# Fedora
sudo dnf install libsecret

# Arch
sudo pacman -S libsecret
```

A running D-Bus session and a keyring daemon (e.g. `gnome-keyring-daemon`) must be active. Most desktop environments handle this automatically.

### Windows

No extra dependencies. Uses the built-in Windows Credential Manager, calling the Win32 `CredWriteW` / `CredReadW` / `CredDeleteW` APIs from PowerShell (P/Invoke).

## Installation

### Homebrew (macOS / Linux)

```bash
brew tap davidnussio/homebrew-tap
brew install envsec
```

### npm

```bash
npm install -g envsec
```

### npx (no install)

```bash
npx envsec
```

### mise

```bash
mise use -g npm:envsec
```

## Usage

Most commands require a context specified with `--context` (or `-c`). A context is a free-form label for grouping secrets — e.g. `myapp.dev`, `stripe-api.prod`, `work.staging`.

### Custom database path

By default, metadata is stored at `~/.envsec/store.sqlite`. You can override this with `--db` or the `ENVSEC_DB` environment variable:

```bash
# Use a project-local database
envsec --db ./local-store.sqlite -c myapp.dev list

# Or via environment variable
export ENVSEC_DB=/shared/team/envsec.sqlite
envsec -c myapp.dev list
```

The `--db` flag takes precedence over `ENVSEC_DB`. Use cases include per-project databases, team-shared databases on network drives, and CI/CD with ephemeral storage.

### Add a secret

```bash
# Store a value inline
envsec -c myapp.dev add api.key --value "sk-abc123"

# Or use the short alias
envsec -c myapp.dev add api.key -v "sk-abc123"

# Omit --value for an interactive masked prompt
envsec -c myapp.dev add api.key

# Set an expiry duration with --expires (-e)
envsec -c myapp.dev add api.key -v "sk-abc123" --expires 30d

# Supported duration units: m (minutes), h (hours), d (days), w (weeks),
# mo (months, counted as 30 days), y (years, counted as 365 days)
# Combinable: 1y6mo, 2w3d, 1d12h
envsec -c myapp.dev add api.key -v "sk-abc123" -e 6mo
```

### Generate a secret

Generate a cryptographically secure random secret and store it in one step. When used without `--context` or without a key name, it works as a standalone password generator.

```bash
# Generate a 32-char alphanumeric secret (default)
envsec -c myapp.dev secret api.key

# Custom length
envsec -c myapp.dev secret api.key --length 64
envsec -c myapp.dev secret api.key -l 64

# Add a prefix (e.g. sk_, pk_, whsec_)
envsec -c myapp.dev secret api.key --prefix "sk_" --length 48

# Character set options:
# --alphanumeric (-a)  Only [a-zA-Z0-9] (default)
# --special (-s)       Alphanumeric + !@#$%^&*
# --all-chars (-A)    Printable ASCII except space and backslash (93 chars)
envsec -c myapp.dev secret db.password --special --length 64
envsec -c myapp.dev secret master.key --all-chars --length 128

# With expiry
envsec -c myapp.dev secret api.key --prefix "sk_" -l 48 --expires 90d

# Combine everything
envsec -c myapp.dev secret api.key --prefix "sk_" --length 64 --special --expires 1y

# Standalone password generator (no context, no key — just prints the value)
envsec secret --length 32
envsec secret --special --length 64
envsec secret --all-chars --length 128 --prefix "pk_"
```

With a key, the value is stored in the context and not printed: read it back with `envsec get`, or pass `--show` to print it once. A key without a context is an error. Without a key nothing is stored and the raw value goes to stdout, ready for `pbcopy`, `xclip` or a pipe.

### Get a secret

```bash
envsec -c myapp.dev get api.key

# Print only the raw value (no warnings or extra output)
envsec -c myapp.dev get api.key --quiet
envsec -c myapp.dev get api.key -q
```

### Delete a secret

```bash
envsec -c myapp.dev delete api.key

# or use the alias
envsec -c myapp.dev del api.key
```

### Rename a secret

Rename a secret key within the same context. The value and expiry metadata are preserved.

```bash
# Rename a key
envsec -c myapp.dev rename old.key new.key

# Overwrite target if it already exists
envsec -c myapp.dev rename old.key existing.key --force
```

### List all secrets in a context

```bash
envsec -c myapp.dev list
```

### List all contexts

```bash
# Without --context, lists all available contexts with secret counts
envsec list
```

### Search secrets

```bash
# Search secrets within a context
envsec -c myapp.dev search "api.*"

# Search contexts by pattern (without --context)
envsec search "myapp.*"
```

### Decoy contexts

`trap add` creates a decoy: a context with synthetic credentials that nobody has a reason to read. When somebody does, envsec alerts you and hands out the fake value as if nothing happened.

```bash
envsec trap add aws.prod-admin                 # Fake AWS key pair
envsec trap add github.private --template github
envsec trap add                                # Asks for the name, which keeps it out of the shell history
envsec trap rm aws.prod-admin                  # Exact name only
```

| Template        | Keys                                         |
| --------------- | -------------------------------------------- |
| `aws` (default) | `aws.access.key.id`, `aws.secret.access.key` |
| `github`        | `github.token`                               |
| `stripe`        | `stripe.secret.key`                          |
| `postgres`      | `database.url`                               |

**It looks like every other context.** A decoy shows up in `list`, `search`, shell completions and the TUI, and it can be changed, copied and deleted like the rest. No command tells you which contexts are decoys, so **write the names down**, for example in your password manager.

**What raises an alert.** Reading a value (`get`, `env`, `run`, `shell`, `share`, `copy`, the SDK, the TUI…), overwriting or deleting it, and `trap rm`, also when the name is not a decoy. Listing keys and `doctor` do not. A decoy that is copied, moved or renamed stays a decoy. Once a decoy has been read, the alerts name it: replace it with a new one.

**Choose an unused name** and keep it out of `ENVSEC_CONTEXT`, application configs and SDK context lists: your own reads raise the alert too.

**AWS canary.** To use an AWS canary pair you already have, pipe it as JSON. envsec only checks the format and cannot tell a real key from a canary, so never use real credentials. The provider alerts you when the pair is used, wherever it was stolen from.

```bash
envsec trap add aws.canary --stdin < canary.json   # {"AWS_ACCESS_KEY_ID": "…", "AWS_SECRET_ACCESS_KEY": "…"}
```

### Alerts

```bash
envsec alerts                      # Show the settings
envsec alerts desktop window       # window (default) | banner | off
envsec alerts webhook              # Asks for the URL without showing it
envsec alerts webhook --remove
envsec alerts scramble on          # Wrong values for real secrets once a decoy is read
envsec alerts restore              # Return the real values again
envsec alerts test                 # Try every channel
envsec alerts log                  # Last 500 alerts, newest first
```

| Channel | Default | Who can erase it |
| --- | --- | --- |
| Desktop | A window that stays until you close it. On Linux, a critical `notify-send` notification | Not a record |
| Webhook | Not set | Depends on the service. Prefer one that can only post |
| System log (macOS, Linux) | Always on | root |
| `envsec alerts log` | Always on | Any process running as you |

Accesses to the same decoy within a minute share one desktop alert and one webhook message. Both logs record each of them.

**Webhook.** envsec posts `{"text": "…"}`, the format of Slack incoming webhooks, over HTTPS. The message holds the computer name, time, operation, context and key. It never holds values, directories or process names. The read waits for the webhook, for 3 seconds at most. This is the only copy that malware on your computer cannot take back.

**Settings** are kept in the OS credential store. Every change is announced on the current channels before it applies. If the settings are missing or unreadable, the local alerts stay on.

**System log.** An entry that is here but not in `envsec alerts log` means somebody edited the log. macOS may keep these entries for little more than a day.

```bash
/usr/bin/log show --last 1d --predicate 'process == "logger" AND eventMessage BEGINSWITH "envsec"'   # macOS
journalctl -t envsec                                                                        # Linux
```

**Scramble real secrets.** With `envsec alerts scramble on`, reading a decoy also changes what envsec returns for every other secret in the same database: wrong values that look right. Nothing stored changes.

```bash
envsec alerts scramble on     # off by default
envsec alerts restore         # Return the real values again, after a confirmation
```

It applies to the CLI, the SDK and the TUI, so **your own apps get wrong values too** until you run `restore`. While it is on, do not import back a file written by `env-file`: it holds the wrong values. Copy, move and rename keep the real ones. Secrets read before the decoy, or directly from the OS credential store, are not protected.

**Limits.** Decoys detect reads, and block nothing unless scrambling is on. Only access through envsec raises a local alert: a program that reads the OS credential store directly, or copies files, does not. A program that has read a value that way can also check it against the database to learn whether it is a decoy. A process running as you can edit the credential store, the settings and `envsec alerts log`.

### Move secrets between contexts

Move secrets from one context to another. The source secrets are removed after moving.

```bash
# Move a single secret
envsec -c myapp.dev move api.token --to myapp.prod

# Move secrets matching a glob pattern
envsec -c myapp.dev move "redis.*" --to myapp.prod -y

# Move all secrets from one context to another
envsec -c myapp.dev move --all --to myapp.prod -y

# Overwrite existing secrets in the target context
envsec -c myapp.dev move "redis.*" --to myapp.prod --force -y
```

### Copy secrets between contexts

Copy secrets from one context to another. The source secrets remain intact.

```bash
# Copy a single secret
envsec -c myapp.dev copy api.token --to myapp.staging

# Copy secrets matching a glob pattern
envsec -c myapp.dev copy "redis.*" --to myapp.staging -y

# Copy all secrets from one context to another
envsec -c myapp.dev copy --all --to myapp.staging -y

# Overwrite existing secrets in the target context
envsec -c myapp.dev copy "redis.*" --to myapp.staging --force -y
```

### Run a command with secrets

```bash
# Placeholders {key} are resolved with secret values before execution
envsec -c myapp.dev run 'curl {api.url} -H "Authorization: Bearer {api.token}"'

# Any {dotted.key} in the command string is replaced with its value
envsec -c myapp.prod run 'psql {db.connection_string}'

# Inject ALL context secrets as environment variables (KEY.NAME → KEY_NAME)
envsec -c myapp.dev run --inject 'node server.js'
envsec -c myapp.dev run -i 'docker compose up'

# Combine --inject with placeholders
envsec -c myapp.dev run --inject 'curl {api.url} -H "Authorization: Bearer $API_TOKEN"'

# Save the command for later use with --save (-s) and --name (-n)
envsec -c myapp.dev run --save --name deploy 'kubectl apply -f - <<< {k8s.manifest}'

# If you use --save without --name, you'll be prompted interactively
envsec -c myapp.dev run --save 'psql {db.connection_string}'
```

If any placeholder references a secret that doesn't exist, the command won't execute and you'll see a clear error:

```
❌ Missing secrets in context "myapp.dev":
  - api.url
  - api.token

Add them with: envsec -c myapp.dev add <key>
```

### Saved commands

Saved commands live under the `cmd` subcommand, keeping them separate from secret operations.

```bash
# List all saved commands
envsec cmd list

# Run a saved command (uses the context it was saved with)
envsec cmd run deploy

# Run quietly (suppress informational output like "Resolved N secret(s)")
envsec cmd run deploy --quiet
envsec cmd run deploy -q

# Run in a different context than the one it was saved with
# (envsec warns, showing both; ENVSEC_CONTEXT is ignored by cmd run)
envsec -c myapp.prod cmd run deploy

# Inject all context secrets as env vars when running a saved command
envsec cmd run deploy --inject
envsec cmd run deploy -i

# Search saved commands (searches both names and command strings)
envsec cmd search psql

# Search only by name
envsec cmd search deploy -n

# Search only by command string
envsec cmd search kubectl -m

# Delete a saved command
envsec cmd delete deploy
```

### Generate a .env file

```bash
# Creates .env with all secrets from the context
envsec -c myapp.dev env-file

# Specify a custom output path
envsec -c myapp.dev env-file --output .env.local
```

Keys become variable names a shell accepts: uppercase, with dots and hyphens turned into underscores and a `_` in front of a leading digit (`api.token` → `API_TOKEN`, `api-key` → `API_KEY`, `1pw.token` → `_1PW_TOKEN`). If two keys of the context end up with the same name (`api-key` and `api.key`), the command fails and names them instead of exporting one of the two values.

That mapping does not round-trip (`API_KEY` is loaded back as `api.key`). For a copy that `load` reads back exactly, write JSON: the keys are kept as they are.

```bash
envsec -c myapp.dev env-file --format json          # writes secrets.json
envsec -c other.ctx load --input secrets.json       # same keys, same values
```

### Export secrets as environment variables

```bash
# Output export statements for eval (bash/zsh)
eval "$(envsec -c myapp.dev env)"

# Specify target shell syntax
envsec -c myapp.dev env --shell fish
envsec -c myapp.dev env --shell powershell

# Output unset commands to clean up exported variables
eval "$(envsec -c myapp.dev env --unset)"

# Combine shell and unset
envsec -c myapp.dev env --unset --shell fish
```

Supported shells: `bash` (default), `zsh`, `fish`, `powershell`. Keys are converted to `UPPER_SNAKE_CASE` as for `env-file` (e.g. `api.token` → `API_TOKEN`, `api-key` → `API_KEY`). Output goes to stdout so it can be piped to `eval` or sourced directly — no file is written to disk.

### Use a kubeconfig and SSH keys only inside the shell (experimental)

Store a kubeconfig or an SSH private key in a context. From then on it exists only inside `envsec shell`: never in clear on disk, and nowhere to be found from an ordinary terminal. Not available on Windows.

```bash
# Once: store them, and delete the originals when the stored copy is checked
envsec -c acme.prod file add ~/.kube/config --remove-plaintext
envsec -c acme.prod file add ~/.ssh/id_ed25519 --remove-plaintext

# Every day
envsec -c acme.prod shell
kubectl get pods      # works
git push              # works
exit                  # everything is gone
```

- `file add <path>` — Store a kubeconfig or an SSH private key. The type is detected from the content
  - `--name`, `-n` — Name to store it under (default: `kubeconfig`, or the file name of the key)
  - `--kube-context` — Store only this context of the kubeconfig
  - `--force`, `-f` — Replace a file with the same name
  - `--remove-plaintext` — Delete the original once the stored copy is checked. The `.pub` file of an SSH key stays
- `file list` — List the files of a context, or of every context. Supports `--json`
- `file export <name> --output <path>` — Write a file back to disk, in clear
- `file rm <name>` — Delete a stored file. `--yes` skips the confirmation
- `shell --no-files` — Open the shell without the files

Inside the shell:

- `KUBECONFIG` points to a generated kubeconfig with no credential in it. kubectl, helm and the other clients ask envsec at every command, and envsec answers only to programs started inside that shell.
- `SSH_AUTH_SOCK` points to an SSH agent that holds your keys and ends with the shell.

Without `--remove-plaintext` the original stays where it is, readable by every program you run. `file add` says so, and how to remove it.

This is a basic protection, not a vault:

- It keeps credentials away from scripts that sweep the disk (`~/.ssh`, `~/.kube/config`) and from whatever runs in an ordinary terminal.
- A program that knows envsec can still run `envsec -c acme.prod shell` or `file export` itself.
- Programs started inside the shell can use kubectl and SSH. While the shell is open, a program that finds the agent socket can sign with your keys.
- A kubeconfig keeps its own `exec` plugins (cloud providers) and proxy settings as they are.
- If the startup files of your shell set `KUBECONFIG` or `SSH_AUTH_SOCK`, as a fish configuration can, their value replaces the one of the session.

The design, and what was left out of it, is in [shell-files-spec.md](https://github.com/davidnussio/envsec/blob/main/shell-files-spec.md).

### Load secrets from a .env or JSON file

```bash
# Import secrets from .env into the context
envsec -c myapp.dev load

# Specify a custom input file
envsec -c myapp.dev load --input .env.local

# Overwrite existing secrets without warning
envsec -c myapp.dev load --force
```

Dotenv names are converted from `UPPER_SNAKE_CASE` to `dotted.lowercase` (e.g. `API_TOKEN` → `api.token`). If a key already exists, it is skipped with a warning unless `--force` (`-f`) is provided.

JSON works too: an object whose keys are the secret keys, used as written. Nested objects are flattened with dots. The payload of `share --json` is accepted as well. The format is detected from the content (`--format json` or `--format dotenv` to force it), and `--input -` reads from stdin, so other tools can pipe straight in.

```bash
# secrets.json: { "api.token": "abc123", "db": { "password": "s3cret" } }
envsec -c myapp.dev load --input secrets.json   # → api.token, db.password

# From another tool, without a file on disk
vault kv get -format=json -field=data secret/myapp | envsec -c myapp.dev load --input -
```

Every key is checked before anything is written: an invalid key stops the import with nothing stored.

### Rescue every .env file in a directory tree

Scan a directory recursively, find every plaintext `.env` file and move its secrets into the OS keychain. By default `rescue` only reports what it found and changes nothing: you review the report, then run it again with `--import` and, when you are ready, `--remove-plaintext`.

```bash
# Report what is there (changes nothing)
envsec rescue ~/projects

# Import the secrets into the keychain
envsec rescue ~/projects --import

# Delete the plaintext files whose secrets are verified in the keychain
envsec rescue ~/projects --remove-plaintext

# Or both in one go
envsec rescue ~/projects --import --remove-plaintext
```

- `--import`, `-i`: Import the secrets into the keychain (without it, `rescue` only reports)
- `--remove-plaintext`: Delete each `.env` file whose secrets are all verified in the keychain
- `--force`, `-f`: With `--import`, overwrite secrets already in the keychain with a different value
- `--no-gitignore`: Do not add the `.env` files to `.gitignore`
- `--depth`: Maximum directory depth to scan (default: `8`)

How it works:

- **Finds** `.env`, `.env.local`, `.env.<mode>` and `.env.<mode>.local` files. Templates (`.env.example`, `.env.sample`, `.env.template`…) and directories such as `node_modules`, `.git`, `dist` and `vendor` are skipped, and so are files generated by `envsec env-file`.
- **Groups by project**: the nearest directory with a `.git`, `package.json`, `pyproject.toml`, `go.mod`, `Cargo.toml`… is the project.
- **Proposes contexts** as `<project>.<mode>`: `.env` and `.env.local` go to `<project>.dev`, `.env.production` to `<project>.prod`, `.env.staging` to `<project>.staging`. Files of the same mode are layered like Vite and Next.js do (`.env` < `.env.local` < `.env.<mode>` < `.env.<mode>.local`).
- **Detects duplicates**: the same value used in more than one place (e.g. one API key copied into five projects) is reported by name, never by value. Files committed to git are flagged too: their secrets are in the history and should be rotated.
- **Imports** with the same key mapping as `load` (`API_TOKEN` → `api.token`). Secrets already in the keychain with the same value count as secured, so running `rescue` again is safe; a different value is reported as a conflict and kept unless you pass `--force`.
- **Updates `.gitignore`** at the root of each git repository (with `--import` or `--remove-plaintext`) so the files cannot be committed later.
- **Deletes only with `--remove-plaintext`**, and only files whose every value is in the keychain exactly as written, checked by reading it back. A file is kept (with the reason printed) when a value is not imported yet, a variable name cannot be stored, or a value is overridden by another file.

```text
✔ 143 secrets secured · 26 plaintext files removed
```

### Share secrets (GPG encrypted)

```bash
# Encrypt all secrets from a context for a team member
envsec -c myapp.dev share --encrypt-to alice@example.com

# Save encrypted output to a file
envsec -c myapp.dev share --encrypt-to alice@example.com -o secrets.enc

# Use JSON format inside the encrypted payload
envsec -c myapp.dev --json share --encrypt-to alice@example.com -o secrets.enc
```

The recipient can decrypt with `gpg --decrypt secrets.enc`. Import the payload (either format) by piping it to `load`: `gpg --decrypt secrets.enc | envsec -c myapp.dev load --input -`. By default the encrypted payload uses `.env` format (`KEY="value"`); with `--json` it uses a structured JSON object. Requires GPG to be installed and the recipient's public key to be in your keyring.

### Audit secrets for expiry

```bash
# Check for expired or expiring secrets in a context (default window: 30 days)
envsec -c myapp.dev audit

# Specify a custom window
envsec -c myapp.dev audit --within 7d

# Show only already-expired secrets
envsec -c myapp.dev audit --within 0d

# Audit across all contexts (omit --context)
envsec audit

# JSON output
envsec -c myapp.dev audit --json
```

Secrets with an `--expires` duration set via `envsec add` are tracked in metadata. The `audit` command scans for secrets that are already expired or will expire within the specified window. The `get` and `list` commands also display expiry warnings inline.

The `audit` command also tracks generated `.env` files. Every time `env-file` is used, the output path, context, and timestamp are recorded. The audit output includes a second section listing these files. If a tracked `.env` file no longer exists on disk, audit automatically removes it from the metadata and reports the cleanup.

### Diagnose your setup

```bash
# Run all health checks
envsec doctor

# JSON output for scripting
envsec --json doctor
```

The `doctor` command verifies your envsec installation is working correctly. It checks:

- Platform support and Node.js version
- Credential store availability (macOS Keychain, Linux secret-tool, Windows PowerShell)
- Keychain read/write access
- Database path, permissions, and schema integrity
- Orphaned secrets (metadata without keychain entry)
- Expired secrets
- Environment variables (`ENVSEC_DB`, `ENVSEC_CONTEXT`)
- Current shell

### Shell completions

envsec supports dynamic tab completion for bash, zsh, and fish. Completions are context-aware: they suggest your actual context names, secret keys, and saved command names in real time by querying the metadata database.

```bash
# Bash (add to ~/.bashrc)
eval "$(envsec --completions bash)"

# Zsh: save the script in a directory on your fpath
mkdir -p ~/.zfunc
envsec --completions zsh > ~/.zfunc/_envsec
# then add this to ~/.zshrc, before compinit runs:
#   fpath=(~/.zfunc $fpath)
#   autoload -Uz compinit && compinit

# Fish (add to ~/.config/fish/config.fish)
envsec --completions fish | source
```

Homebrew installs the completion scripts for all three shells automatically.

What gets completed dynamically:

- `--context` / `-c` — lists all your contexts
- Secret key arguments (`get`, `add`, `delete`, `rename`, `secret`) and the key/pattern argument of `move` and `copy` — lists keys for the current context
- `move` / `copy` `--to` — lists contexts
- `cmd run` / `cmd delete` — lists saved command names
- `file export` / `file rm` — lists the files stored in the current context
- Subcommands, flags, and static choices (shells, etc.) are also completed

## How it works

Secrets are stored in the native OS credential store. The backend is selected automatically based on the platform:

| OS | Backend | Tool / API |
| --- | --- | --- |
| macOS | Keychain | `security` CLI |
| Linux | Secret Service API (D-Bus) | `secret-tool` (libsecret) |
| Windows | Credential Manager | PowerShell P/Invoke (advapi32 `CredWriteW` / `CredReadW` / `CredDeleteW`) |

Metadata (key names, timestamps) is kept in a SQLite database at `~/.envsec/store.sqlite` (configurable via `--db` or `ENVSEC_DB`). Keys are one or more dot-separated segments (e.g. `token`, `api.key`, `db.prod.password`), up to 256 characters. Each segment starts with a letter or digit and may contain letters, digits, hyphens and underscores. The last segment becomes the credential store's account; the context and any earlier segments form the service.

## Security

envsec is built around a simple principle: your secrets belong in your OS, not in dotfiles. Every design decision starts from that foundation.

### How envsec protects your secrets

**OS-native encryption, zero custom crypto.** Secret values are stored directly in macOS Keychain, GNOME Keyring / KDE Wallet, or Windows Credential Manager. envsec never invents its own encryption — it delegates to the battle-tested credential stores your operating system already provides, protected by your user session and (on macOS) the login keychain.

**Full Unicode support.** Secret values can contain any Unicode characters, including emoji and accented letters. Values are base64-encoded before being stored in the OS credential store, avoiding platform-specific encoding quirks (e.g. macOS `security` CLI hex-encoding non-ASCII output). Legacy plaintext secrets are read transparently for backward compatibility.

**Secrets don't touch disk as plaintext.** Values go straight from your terminal into the OS credential store. envsec never writes them to config files, logs, or intermediate storage; the only exception is `env-file`, which writes a `.env` file because you asked for one.

**No secrets in terminal output.** The `list` and `search` commands display key names only — values are never printed. This keeps secrets out of scrollback buffers, screen recordings, and shoulder-surfing range.

**Safe command execution.** The `run` command passes secrets as environment variables of the child process: each `{key}` placeholder becomes a reference to such a variable, never the literal value. Secret values therefore stay out of the command string and your shell history. If any referenced secret is missing, the command is blocked entirely — no partial execution with incomplete credentials.

**Input validation and injection prevention.** Context names are validated against a strict allowlist (alphanumeric, dots, hyphens, underscores) with path traversal and prototype pollution checks. All SQLite queries use prepared statements with bind parameters, preventing SQL injection. PowerShell arguments on Windows are escaped to guard against command injection.

**Restrictive file permissions.** The metadata directory (`~/.envsec/`) is created with `0700` permissions and the SQLite database with `0600`, limiting access to the owning user.

### Known limitations and areas for improvement

We believe in being upfront about what envsec does not yet cover. These are real trade-offs, not bugs — and understanding them helps you make informed decisions.

**Metadata is visible.** The SQLite database at `~/.envsec/store.sqlite` stores key names, context names, and timestamps — never secret values, but enough to reveal _what_ secrets exist. Saved command templates (with `{key}` placeholders) are also stored there. If metadata confidentiality matters to you, ensure your home directory is on an encrypted volume.

**`env-file` exports are plaintext.** The `env-file` command writes secret values to a `.env` file on disk. This is inherently sensitive — treat the output file accordingly and never commit it to version control. Consider it a convenience bridge, not a storage mechanism.

**Shell execution carries inherent risk.** The `run` command passes your command template through `/bin/sh` (or `cmd.exe` on Windows). If the template itself comes from untrusted input, shell injection is possible. Only run command templates you wrote or trust.

**No cross-context access control.** Any process running as your OS user can read all secrets across all contexts. envsec relies on OS-level user isolation — it does not add its own authorization layer between contexts.

**Linux headless environments.** On Linux, envsec depends on an active D-Bus session and a keyring daemon (e.g. `gnome-keyring-daemon`). In containers or headless servers without a graphical session, the keyring may be unavailable or may store secrets with weaker protection.

**Values briefly appear in the process list on macOS and Windows.** Storing a secret runs `security` (macOS) or `powershell.exe` (Windows) with the base64-encoded value as a command-line argument, so it is visible in `ps` or Task Manager for as long as that write runs. On Linux the value goes to `secret-tool` on stdin instead. Separately, a `{key}` placeholder used as a program argument (e.g. `curl {api.url}`) is expanded by the shell into that program's arguments, which `ps` shows.

**Child processes inherit secrets.** Secrets injected by `run`, `cmd run` and `shell` are environment variables, so every process the child starts inherits them too.

**Expiry is advisory.** `get`, `list` and `audit` warn about expired secrets, but envsec still returns and uses them. Rotate a secret yourself when it expires.

**`share` trusts any matching key.** GPG is called with `--trust-model always`, so `share` encrypts to whatever key in your keyring matches `--encrypt-to` without checking its trust level. Verify the recipient's fingerprint before sharing.

**Encryption depends on your OS.** envsec adds no additional at-rest encryption beyond what the native credential store provides. On systems without full-disk encryption, an attacker with physical access could potentially extract secrets from the keychain. We recommend enabling full-disk encryption (FileVault, LUKS, BitLocker) for the strongest protection.

## Programmatic Usage

Need to load secrets from code instead of the CLI? Check out [`@envsec/sdk`](https://www.npmjs.com/package/@envsec/sdk) — a Node.js / Bun SDK that reads secrets directly from the OS credential store.

```typescript
import { loadSecrets } from "@envsec/sdk";

const secrets = await loadSecrets({ context: "myapp.dev", inject: true });
// process.env.API_KEY is now set
```

## Development

### Build

From the monorepo root:

```bash
pnpm build
```

Or build only the CLI package:

```bash
pnpm --filter envsec build
```

### Test the local build

#### Option 1 — Global link

Link the CLI globally so the `envsec` command points to your local build:

```bash
cd packages/cli
pnpm link --global
```

Now `envsec` runs your local `dist/main.js` from anywhere. After each code change, rebuild with `pnpm build` and the alias picks it up automatically.

To unlink:

```bash
pnpm unlink --global envsec
```

#### Option 2 — Shell alias (no link required)

Add a shell alias that runs the TypeScript source directly via `tsx` (useful for rapid iteration without rebuilding):

```bash
# Add to your ~/.bashrc or ~/.zshrc
alias envsec='npx tsx $(pwd)/packages/cli/src/main.ts'
```

Or if you prefer running the compiled output:

```bash
alias envsec='node $(pwd)/packages/cli/dist/main.js'
```

#### Option 3 — Run directly

```bash
node packages/cli/dist/main.js --help
```

### Run e2e tests

The default suite uses temporary SQLite and file-backed credential fixtures, so it does not access your native credential store:

```bash
pnpm --filter envsec test
```

To exercise the real macOS or Linux credential-store adapter, build first and opt in explicitly:

```bash
ENVSEC_E2E_CLI="$PWD/packages/cli/dist/main.js" \
  ENVSEC_E2E_ISOLATED=0 \
  pnpm --filter envsec test
```

Native E2E tests use dedicated `test.e2e*` contexts and remove them afterward.

## Contributing

See the [GitHub repository](https://github.com/davidnussio/envsec) for development setup, architecture details, and contribution guidelines.

## License

MIT
