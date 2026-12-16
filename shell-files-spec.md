# `envsec shell` with files — Implementation Spec

Status: an experimental version is on this branch (next section). The rest is the full design. Replaces the approach of `credential-command-spec.md`.

Lines marked _observed_ were checked with throwaway prototypes and fake credentials, on macOS 27.3 with kubectl 1.37.4 and OpenSSH 10.6, unless stated otherwise.

## Trying it

The trial version exists to decide whether the idea is worth finishing. It is on this branch only and is not released.

```bash
cd packages/cli && pnpm run build && pnpm run build:bin
alias envsec-try="$PWD/release/envsec"      # the installed envsec stays as it is

envsec-try -c acme.ci file add ~/.kube/config --kube-context <one context>
envsec-try -c acme.ci file add ~/.ssh/id_ed25519
envsec-try -c acme.ci shell
```

**Nothing is ever deleted**: the originals stay where they are, so ordinary terminals keep working. This also means that SSH can still find the original key. To see that the shell really uses its own, run `ssh-add -l`, or move the original away for a while.

### What differs from the design below

| Design | Trial version |
| --- | --- |
| `files` table in the database | Encrypted files in `~/.envsec/store.sqlite.files/`: the database is not touched |
| Refusals in `envsec alerts log` | Shown to the program that asked, and counted when the shell closes |
| Scrambling checked at every request | Checked when the shell starts |
| `--remove-plaintext`, completions, `doctor`, `list` | Not there. Use `file list` |
| File keys written through stdin on macOS | Passed to `security` as an argument, like every envsec secret today |

Linux has code but was not tried. Windows is refused.

### What to find out

1. Is it natural to open a shell for this, or is it always in the way? Editors and other terminals are left out.
2. Which programs are refused and should not be? The message shows the command to allow them.
3. Is 0.2 s more for each kubectl command noticeable?
4. Does the Git, SSH or cloud setup need something the shell does not have?

### Removing it

`file export <name> --output <path>` writes a file back, `file rm <name>` deletes it with its key. After that, an empty `~/.envsec/store.sqlite.files/` is all that is left.

---

## Overview

```bash
# once
envsec -c acme.ci file add ~/.kube/config
envsec -c acme.ci file add ~/.ssh/id_ed25519

# every day
envsec -c acme.ci shell
kubectl get pods      # works
git push              # works
cat $KUBECONFIG       # readable, but there is no secret in it
exit                  # everything is gone
```

Inside the shell kubectl and SSH simply work. There is nothing to configure, and the user's own `~/.kube/config` and `~/.ssh/config` are never edited.

**Core rule: no credential is ever written to a file in clear, not even a temporary one.** Programs get it from the running `envsec shell`, which checks who is asking. A crash therefore leaves no secret behind.

| Type | What the shell sees | Where the secret is |
| --- | --- | --- |
| `kube` | A generated kubeconfig that asks envsec | Memory of `envsec shell` |
| `ssh` | `SSH_AUTH_SOCK` of an agent made for this shell | Memory of that agent, cannot be read |

### What it protects against

- Malware or scripts that sweep known paths (`~/.ssh`, `~/.kube/config`): nothing is there once the originals are removed.
- Backups, dotfile repos and leftovers of temporary files.
- Programs that ask for the kube credential without being kubectl: refused and logged.
- Use of the kube credential from outside the shell, or after it is closed.

### What it does not protect against

The README must say this in these terms:

- **A program running as you that knows how envsec works.** It can call `envsec` itself, or run the real kubectl inside the shell against its own server and receive the token.
- **Environment variables.** Ordinary secrets of the context are still exported, and every program started from the shell can read them.
- **SSH keys can be used, not read.** Any program running as you that finds the agent socket can sign with the key while the shell is open (_observed_ from outside the shell).

### Out of scope

- **Docker**: next step. `credHelpers` in a session-only `DOCKER_CONFIG` fits the same design. The protocol notes in `credential-command-spec.md` stay valid.
- **npm**: no good answer yet. npm has no credential helper, a variable is visible to every `postinstall` script, and a guarded file was fooled by a script that calls itself `npm` (_observed_).
- **Any other file** (see "Rejected: guarded files").
- **Windows**: `file add` and a shell with files fail with a clear message. `envsec shell` without files is unchanged.

---

## CLI Interface

```bash
envsec -c <context> file add <path> [--name <name>] [--type kube|ssh] [--kube-context <name>] [--force] [--remove-plaintext]
envsec -c <context> file list
envsec -c <context> file allow <name> <program>
envsec -c <context> file export <name> --output <path>
envsec -c <context> file rm <name> [--yes]

envsec -c <context> shell [--no-files]
```

| Option | Default | Description |
| --- | --- | --- |
| `--name` | `kubeconfig`, or the SSH file name | Letters, digits, `-` and `_`, starting with a letter or digit |
| `--type` | detected from the content | `ssh`: a PEM private key. `kube`: kubectl can read it and it has users |
| `--kube-context` | all | Import only this kubeconfig context, with its cluster and user |
| `--force` | off | Replace a file with the same name |
| `--remove-plaintext` | off | Delete the original after checking the stored copy |

- A context holds at most one `kube` file and any number of `ssh` files.
- `file list` shows name, type, allowed programs and date, and supports `--json`. It never shows content.
- `file export` is the way back. It writes with mode 0600 and refuses to overwrite.
- `file allow` adds a program for a `kube` file. Default: `kubectl`, `helm`, `k9s`. It makes no sense for `ssh` and fails there.

### `file add`

1. Read and check the file.
   - **kube**: run `kubectl config view --raw --flatten -o json` on it. This avoids a YAML parser and inlines certificate files. Fail if a user relies on `tokenFile` or on username and password.
   - **ssh**: `ssh-keygen -y` must accept it. Write `<path>.pub` if it is missing.
2. Encrypt, store, read back and compare.
3. Print what was stored. The original is still on disk, so say so and how to remove it.

`--remove-plaintext` deletes only after step 2 succeeded, and only the private part:

- **ssh**: keeps the `.pub` file. _Observed_: with `IdentitiesOnly yes` in the SSH config, login through the agent works with the `.pub` in place and fails without it.
- **kube**: refused together with `--kube-context`, because the rest of the file would be lost.

It also warns that the key then works **only** inside `envsec shell`, so `git push` from an ordinary terminal or an editor stops working.

---

## Storage

A kubeconfig can exceed what the credential stores accept (2,560 bytes on Windows, about 4 KB per line for `security -i` on macOS). So the content is encrypted in the metadata database, and only its key is in the OS credential store.

```sql
CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  env TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,          -- 'kube' | 'ssh'
  allow TEXT NOT NULL,         -- JSON array of program names or paths
  content BLOB NOT NULL,       -- version byte, 12-byte IV, ciphertext, 16-byte tag
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(env, name)
)
```

- AES-256-GCM with `node:crypto`. New random key and IV at every write. Context, name and type are authenticated as additional data, so rows cannot be swapped.
- The key is in the credential store under service `envsec-file.<context>`, account `<name>`. This prefix cannot collide with `envsec.<context>` secrets.
- A separate table, not rows in `secrets`: `env`, `run`, `env-file`, `share`, the SDK and the TUI read every row of `secrets`, and would export the file as a variable.

### Effect on existing commands

| Command | Behavior |
| --- | --- |
| `list -c ctx` | Files in a section of their own. `--json` is unchanged: use `file list --json` |
| `list` | Also shows contexts that only have files |
| `delete --all` | Keeps files and says so, pointing to `file rm` |
| `copy`, `move`, `rename`, `share`, `env`, `env-file`, `run`, SDK, TUI | Ignore files |
| `doctor` | Reports files whose key is missing from the credential store |

---

## The session

### Start

1. Decrypt the files of the context. If one fails, stop before starting the shell.
2. Create `envsec-XXXXXX` (mode 0700) in `$XDG_RUNTIME_DIR` or the system temporary directory. Socket paths are limited to 104 bytes on macOS: fall back to `/tmp` when the path is too long (_observed_: 70 in the default location).
3. Open the request socket and write the generated kubeconfig.
4. Start the shell with `KUBECONFIG` and `SSH_AUTH_SOCK` set. They win over a secret with the same name, with a warning.
5. Load the SSH keys in the agent.

The banner adds one line: `2 files: kubeconfig, id_ed25519`.

_Observed_: the interactive fish setup of the development machine leaves these variables alone. If a user's startup files replace them, the session silently does not apply, so the README mentions it.

### End

On exit, on SIGHUP and on SIGTERM: stop answering, remove the directory. After a SIGKILL, the directory stays but holds no secret. The next `envsec shell` removes directories whose envsec process is gone.

### kubectl

The generated file holds clusters, contexts and `current-context` as imported. In each user, `token`, `client-certificate-data` and `client-key-data` are replaced by:

```json
{
  "exec": {
    "apiVersion": "client.authentication.k8s.io/v1",
    "command": "/opt/homebrew/bin/envsec",
    "args": ["__credential", "kube", "<socket>", "<user>"],
    "interactiveMode": "Never"
  }
}
```

- Users that already have an `exec` section (cloud providers) are left as they are.
- `command` and the first `args` repeat how the running envsec was started (`process.execPath`, plus the script when run by Node), so `PATH` is not involved.
- The file is an ordinary writable one. _Observed_: `use-context`, `set-context --namespace` and `set-credentials` work. Changes last until the shell closes.
- _Observed_: `kubectl config view --raw` shows no secret.

### A request, step by step

```
kubectl ─▶ envsec __credential ──socket──▶ envsec shell
                   ▲                            │ creates a pipe for this request only
                   └───────── pipe ◀────────────┘ checks the reader, then writes
```

1. The helper sends the user name over the socket and gets the path of a new named pipe (random name, mode 0600).
2. The helper opens the pipe and waits.
3. The session opens the other end, without blocking and for 3 seconds at most, and removes the path at once.
4. It finds which processes hold the pipe, by inode. A process cannot lie about this.
5. It answers only if **all** of this is true:
   - exactly one process holds the pipe
   - its parent is an allowed program
   - the shell is among its ancestors
6. Otherwise it writes nothing, logs the refusal, and the helper exits 1 with `envsec: refused, only kubectl, helm and k9s inside this shell can use this credential`. kubectl shows that line.

The answer is an `ExecCredential` in the API version requested through `KUBERNETES_EXEC_INFO`. Certificate and key are decoded to PEM.

Why a pipe and not just the socket: Node and Bun do not tell who is at the other end of a Unix socket.

| Lookup | macOS | Linux |
| --- | --- | --- |
| Who holds the pipe | `/usr/sbin/lsof -n -P -w -u <uid> -Fpi` | `/proc/<pid>/fd` (_observed_ in a container) |
| Executable of a process | `/usr/sbin/lsof -a -p <pid> -d txt -Fn` | `/proc/<pid>/exe` |
| Ancestors | `/bin/ps -axo pid=,ppid=` | `/proc/<pid>/stat` |

System tools are called by absolute path. The process name is never used: _observed_, `exec -a kubectl cat` would pass.

**Allowed programs** are resolved when the shell starts: every match on `PATH`, with symlinks resolved. Version manager shims resolve to the manager and not to the program, so the log entry of a refusal contains the real path, ready for `file allow`.

**Speed.** _Observed_, Apple Silicon, about 700 processes: one kubectl request takes 0.2 s in all. 228 of 228 requests succeeded with 1, 5, 20 and 50 kubectl at the same time.

`__credential` is handled in `main.ts` before the CLI is loaded, like `__complete`, because it runs at every kubectl command.

### SSH

The shell is started **by** the agent: `ssh-agent -a <dir>/agent.sock <shell> <args>`.

- _Observed_: the process envsec starts becomes the shell, so exit codes and signals work as today.
- _Observed_: the agent stops by itself within 10 seconds after the shell is killed with SIGKILL. Keys cannot outlive the shell.
- Keys are loaded with `ssh-add -` from stdin, never from a file (_observed_).
- A key with a passphrase keeps it: `ssh-add` asks on the terminal when the shell starts. To be checked with a real terminal.
- _Observed_: a real login to a local `sshd` works with no private key on disk.

The agent replaces the user's own one inside the shell, so keys that are only in that agent are not available there.

---

## Alerts

A refusal is recorded with a new alert kind, `blocked`, and shows in `envsec alerts log` and in the system log:

```
A credential was refused: acme.ci/kubeconfig (shell file)
```

- **No desktop window and no webhook by default.** A refusal is not proof of an attack: a program missing from the allowed list causes one too.
- `processes` holds the chain of the process that asked, names only, and not envsec's own as for decoys.
- It does not start scrambling. Only reading a decoy does.
- An older envsec cannot decode the new kind in `alerts log`. Make the decoding skip unknown events in the same release.

**Scrambling on**: wrong values would produce broken files, so files are withheld. kube requests are refused, SSH keys are not loaded, and the session checks the state at every request. One line on stderr points to `envsec alerts restore`.

---

## Rejected: guarded files

The first idea was that the file itself is the trap: a named pipe that answers kubectl and stays empty for `cat`. It worked, but:

- **Parallel use breaks it.** _Observed_: with 5 kubectl at the same time 4 of 25 runs got no credentials, and 20 at the same time hung. Two readers can open the same pipe before it is replaced.
- **Programs hang** if envsec dies, or when they write to the file (_observed_ with `kubectl config set-context`).
- kubectl and SSH do not need it: a file without secrets is better than a guarded one.

It may still be useful for tools that only read a file, one at a time. That would be a separate, opt-in type.

---

## Implementation Location

```
packages/core/src/
  domain/file-secret.ts            ← new: names, types, encrypt/decrypt (pure)
  services/file-store.ts           ← new: add, get, list, allow, remove
  services/metadata-store.ts       ← files table access
  domain/alert.ts                  ← `blocked` kind, tolerant log decoding
  implementations/sqlite-*.ts
  implementations/mac-os-keychain-access.ts   ← write through stdin (below)
packages/cli/src/
  main.ts                          ← `__credential` fast path
  cli/file.ts                      ← new: the commands
  cli/shell.ts                     ← start and end of the session
  session/kubeconfig.ts            ← new: split the kubeconfig, ExecCredential (pure)
  session/broker.ts                ← new: socket, pipes, decision
  session/processes.ts             ← new: macOS and Linux lookups
  session/ssh-agent.ts             ← new
  completions/{bash,zsh,fish}.ts
```

**Prerequisite, macOS.** `MacOsKeychainAccess.set` passes the value to `security` as an argument, visible in the process list for an instant. For a file this would be its encryption key. Write the command to the stdin of `security -i` instead. _Observed_: lines over about 4 KB are split and the rest runs as a separate command, so longer values must keep using the current path, with a warning. File keys are always short enough. Still to check: that a failed write is reported by the exit code.

---

## Tests

Unit:

- encryption: round trip, changed byte, row moved to another context or name
- kubeconfig split: token, certificates, several users, existing `exec` untouched, no secret left in the output
- decision: no reader, two readers, wrong parent, outside the shell, process gone during the check
- parsing of `lsof`, `ps` and `/proc` output from fixtures

End to end, with a fake `kubectl` script in the allowed list and the isolated keychain, on macOS and Linux:

- the helper answers inside the shell; it refuses from bash directly, from outside, and after exit
- 20 requests at the same time all succeed
- no credential in the session directory, at any moment
- the directory is gone after `exit` and after SIGTERM, and a stale one is cleaned at the next start
- `ssh-add -l` lists the key inside, and the agent is gone afterwards
- `env`, `run`, `env-file` and `share` do not contain files
- `--remove-plaintext` keeps the original when the check fails

Manual before release: interactive bash, zsh and fish with Ctrl-C and a closed terminal window; a key with a passphrase; a real cluster; `git push`; k9s.

---

## Delivery

1. **Base**: macOS stdin write, `files` table, `file add|list|export|rm`.
2. **SSH in the shell**: small, useful at once.
3. **kubectl in the shell**: broker, `__credential`, `file allow`, alerts.
4. Later: Docker.

Done when, after `file add --remove-plaintext` for a kubeconfig and an SSH key, `kubectl get pods` and `git push` work inside the shell and nowhere else, and no credential is in clear under the home or temporary directory.

---

## Open decisions

- [ ] **1. Original files**: keep them unless `--remove-plaintext` is given, or ask? Leaning toward keeping them and saying clearly that they are still exposed. Removing an SSH key stops it working outside the shell.
- [ ] **2. `run` and `cmd run`**: should they get the files too? Very handy for CI-like commands. Leaning toward yes, but after the shell works.
- [ ] **3. Refusals on the desktop**: log only, or follow the `alerts desktop` setting? Leaning toward log only until we know how many false ones there are.
