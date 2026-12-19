# `envsec shell` with files — Spec

Status: experimental and not released. Everything below is implemented. Replaces the approach of `credential-command-spec.md`.

Lines marked _observed_ were checked with fake credentials on macOS 27.3 with kubectl 1.37.4 and OpenSSH 10.6, unless stated otherwise.

## Goal

A basic protection and an easy way to use credentials from the command line. Not a vault.

1. A script that sweeps the disk for credentials, such as the install script of a compromised dependency, finds no kubeconfig with secrets and no private key.
2. kubectl and SSH work only in a shell opened on purpose. In an ordinary terminal nothing is configured, so a person, a script or an agent working there cannot reach a cluster or a machine just because the files happen to be in place.

Everything that does not serve these two points was left out (see "Rejected").

## Overview

```bash
# once
envsec -c acme.prod file add ~/.kube/config --remove-plaintext
envsec -c acme.prod file add ~/.ssh/id_ed25519 --remove-plaintext

# every day
envsec -c acme.prod shell
kubectl get pods      # works
git push              # works
cat $KUBECONFIG       # readable, but there is no secret in it
exit                  # everything is gone
```

Inside the shell kubectl and SSH simply work. There is nothing to configure, and the user's own `~/.kube/config` and `~/.ssh/config` are never edited.

**Core rule: no credential stored by envsec is ever written to a file in clear, not even a temporary one.** Programs get it from the running `envsec shell`. A crash therefore leaves no secret behind.

| Type | What the shell sees | Where the secret is |
| --- | --- | --- |
| `kube` | A generated kubeconfig that asks envsec | Memory of `envsec shell` |
| `ssh` | `SSH_AUTH_SOCK` of an agent made for this shell | Memory of that agent, cannot be read |

### What it protects against

- Malware or scripts that sweep known paths (`~/.ssh`, `~/.kube/config`): nothing is there once the originals are removed.
- Backups, dotfile repos and leftovers of temporary files.
- Use from an ordinary terminal, or after the shell is closed. Finding the kubeconfig of a session is not enough: it holds no secret, and envsec answers only to programs started inside the shell.

### What it does not protect against

The README must say this in these terms:

- **A program that knows envsec.** It can run `envsec -c <context> shell` or `file export` itself. Opening the shell is a deliberate step, not a lock.
- **Programs started inside the shell.** They can use kubectl and SSH, and read the environment, like any ordinary secret of the context.
- **SSH keys can be used, not read.** Any program running as you that finds the agent socket can sign with the key while the shell is open (_observed_ from outside the shell).
- **A client keeps what it received.** Closing the shell stops new requests, not a kubectl that is already running.

### Out of scope

- **Docker, Git over HTTPS, cloud CLIs**: later, with the same pattern (a configuration without secrets, a helper, the socket of the session). The protocol notes in `credential-command-spec.md` stay valid.
- **npm**: no good answer yet. npm has no credential helper, and a variable is visible to every `postinstall` script.
- **Any other file** (see "Rejected").
- **Windows**: `file add` and a shell with files fail with a clear message. `envsec shell` without files is unchanged.

---

## CLI Interface

```bash
envsec -c <context> file add <path> [--name <name>] [--kube-context <name>] [--force] [--remove-plaintext]
envsec -c <context> file list
envsec -c <context> file export <name> --output <path>
envsec -c <context> file rm <name> [--yes]

envsec -c <context> shell [--no-files]
```

| Option | Default | Description |
| --- | --- | --- |
| `--name` | `kubeconfig`, or the SSH file name | Letters, digits, `-` and `_`, starting with a letter or digit |
| `--kube-context` | all | Import only this kubeconfig context, with its cluster and user |
| `--force` | off | Replace a file with the same name |
| `--remove-plaintext` | off | Delete the original after checking the stored copy |

- The type is detected from the content: a PEM private key is `ssh`, anything else must be a kubeconfig.
- A context holds at most one `kube` file and any number of `ssh` files.
- `file list` shows name, type and date, and supports `--json`. Without a context it lists every context that has files. It never shows content.
- `file export` is the way back. It writes with mode 0600 and refuses to overwrite.

### `file add`

1. Read and check the file.
   - **kube**: run `kubectl config view --raw --flatten -o json` on it. This avoids a YAML parser and inlines certificate files. Fail if a user relies on `tokenFile`, on username and password or on an `auth-provider`.
   - **ssh**: `ssh-keygen -y` must accept it. A passphrase is asked once and stored with the key, so the shell does not ask again.
2. Encrypt, store, read back and compare.
3. Print what was stored. Without `--remove-plaintext` the original is still on disk: say so.

`--remove-plaintext` deletes only after step 2 succeeded, and only the private part:

- **ssh**: keeps the `.pub` file and writes it if it is missing. _Observed_: with `IdentitiesOnly yes` in the SSH config, login through the agent works with the `.pub` in place and fails without it. The key is also removed from the agent that is already running, or it would stay usable until logout.
- **kube**: refused together with `--kube-context`, because the rest of the file would be lost. The message shows how to delete that context from the file by hand.

It also says that the credential then works **only** inside `envsec shell`: `git push` from an ordinary terminal or an editor stops working.

---

## Storage

A kubeconfig can exceed what the credential stores accept (2,560 bytes on Windows, about 4 KB per line for `security -i` on macOS). So the content is encrypted in a file, and only its key is in the OS credential store.

- One file for each credential: `<database>.files/<context>/<name>.enc`, mode 0600, next to the database and not inside it. `env`, `run`, `env-file`, `share`, the SDK and the TUI read every row of `secrets` and would export a file as a variable.
- AES-256-GCM with `node:crypto`. New random key and IV at every write. Context, name, id and type are authenticated as additional data, so a file cannot pass for another one.
- The key is in the credential store under service `envsec-file.<context>`, account `<name>-<id>`. This prefix cannot collide with `envsec.<context>` secrets.
- Replacing a file writes the new key first, checks it, then removes the old one.

`copy`, `move`, `rename`, `delete`, `share`, `env`, `env-file`, `run`, the SDK and the TUI ignore files.

---

## The session

### Start

1. Decrypt the files of the context. If one fails, stop before starting the shell. While secrets are scrambled (a decoy was read) files are withheld, with one line that points to `envsec alerts restore`.
2. Create `envsec-<pid>-XXXXXX` (mode 0700) in the temporary directory. Socket paths are limited to 104 bytes on macOS: fall back to `/tmp` when the path is too long.
3. Open the request socket and write the generated kubeconfig.
4. Start the SSH agent and load the keys.
5. Start the shell with `KUBECONFIG`, `SSH_AUTH_SOCK` and `ENVSEC_SESSION_TOKEN` set. They win over a secret with the same name.

The banner adds one line: `2 files: kubeconfig, id_ed25519`.

_Observed_: the interactive fish setup of the development machine leaves these variables alone. If a user's startup files replace them, the session silently does not apply, so the README mentions it.

### End

On exit and SIGTERM, stop answering and remove the directory. The directory holds no credential stored by envsec, but the generated kubeconfig carries what the user's own plugins and proxies had in it. When envsec dies without cleaning up, as after a SIGKILL, the next session with files removes the stale directory.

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
- _Observed_: `kubectl config view --raw` shows no credential.

### A request, step by step

```
kubectl ─▶ envsec __credential ──socket──▶ envsec shell
```

1. kubectl runs the helper with its own environment (_observed_).
2. The helper sends the user name and the value of `ENVSEC_SESSION_TOKEN` over the socket.
3. The session answers with the credential if the token is the one it gave to its shell.
4. Otherwise it answers with a refusal, counts it, and the helper exits 1 with `envsec: this credential only works inside the envsec shell it belongs to`. kubectl shows that line. The count is printed when the shell closes.

The token is 32 random bytes, new for every shell. It is only in the environment of the shell and never in a file, so finding the kubeconfig or the socket of a session is not enough to ask. It tells nothing about which program asks: every program started inside the shell has it.

The answer is an `ExecCredential` in the API version requested through `KUBERNETES_EXEC_INFO`. Certificate and key are decoded to PEM.

**Speed.** _Observed_, Apple Silicon, Node 26: one request takes 30 ms, 26 of them to start Node. 20 requests at the same time all succeed.

`__credential` is handled in `main.ts` before the CLI is loaded, like `__complete`, because it runs at every kubectl command.

### SSH

An agent is started for the session, next to the shell: `ssh-agent -a <dir>/agent /bin/cat`, where envsec holds the input of `cat`.

- The agent ends when its command does, and `cat` ends when envsec does. _Observed_ on macOS and on Debian 12: the agent is gone about 10 seconds after envsec exits, also when envsec is killed with SIGKILL. Keys cannot outlive the session.
- The shell is not started through the agent. _Observed_ on Debian 12: `ssh-agent` is setgid there, and a shell started through it loses `TMPDIR`, `LD_LIBRARY_PATH` and the other variables the loader drops for such programs.
- Keys are loaded with `ssh-add -` from stdin, never from a file, before the shell starts. A passphrase reaches `ssh-add` through a pipe that is read once.
- _Observed_: a real login to a local `sshd` works with no private key on disk.

The agent replaces the user's own one inside the shell, so keys that are only in that agent are not available there.

---

## Rejected

### Checking which program asks

The first version answered only to kubectl, helm and k9s (`file allow` for more), started under the shell. It then grew a native verifier of the socket peer, a `--kube-launch direct` policy and Touch ID approval. All of it was removed:

- **It did not serve the goal.** A script that sweeps files never asks, and a program that knows envsec can call it. The check identified the parent of the process that connects, not the process itself.
- **It cost a native program.** Without one, finding who asks took about 155 ms for each kubectl command on macOS (two `lsof` calls and `ps`). The C verifier took 2.5 ms, but put four prebuilt binaries in the npm package and one more runner in the release.
- **`direct` broke ordinary use.** It refused every script file and `$(kubectl …)` on Bash 5.3, and still let through code loaded with `source`.
- **Touch ID protected the delivery, not the key**, which stays readable in the credential store.
- **Every legitimate program missing from the list** was a refusal to explain.

The code and the measurements are on the branch `archive/kube-broker-poc`. If a confirmation by the user is wanted one day, the simple place is the opening of a shell with files, once, and not every request.

### Guarded files

The first idea was that the file itself is the trap: a named pipe that answers kubectl and stays empty for `cat`. It worked, but:

- **Parallel use breaks it.** _Observed_: with 5 kubectl at the same time 4 of 25 runs got no credentials, and 20 at the same time hung.
- **Programs hang** if envsec dies, or when they write to the file (_observed_ with `kubectl config set-context`).
- kubectl and SSH do not need it: a file without secrets is better than a guarded one.

### A `files` table, alerts and `doctor`

The earlier design stored files in a table of the database, recorded refusals as alerts, checked scrambling at every request and added a `doctor` check. A folder next to the database does the job without touching the released commands, and a count when the shell closes is enough for refusals.

---

## Tests

Unit: encryption (round trip, changed byte, file moved to another context or name), kubeconfig split (token, certificates, several users, existing `exec` untouched, no secret left), the answer to a request (right token, wrong token, unknown user), the `ExecCredential` version.

With a fake `kubectl` and an isolated keychain, on macOS and Linux:

- the helper answers inside the shell, and refuses without the token, from outside and after exit
- 20 requests at the same time all succeed
- no credential and no token in the session directory
- the directory is gone after `exit` and after SIGTERM
- `ssh-add -l` lists the keys inside, a key with a passphrase signs, and the agent is gone afterwards
- `--remove-plaintext` deletes the original only after a successful add, refuses `--kube-context`, writes a missing `.pub` and names the key files a kubeconfig points to
- bash and fish complete the `file` commands and the stored names
- `env` does not contain files

Manual before release: interactive bash, zsh and fish with Ctrl-C and a closed terminal window; a real cluster; `git push`; k9s.

---

## Delivery

1. **Base**: `file add|list|export|rm`, the session, kubectl and SSH in the shell. Done.
2. **Removing the originals**: `--remove-plaintext`, completions for `file`, README. Done.
3. **Trial**, then a release marked experimental.
4. **Later, if needed**: files in `run` and `cmd run`; Docker and Git over HTTPS.
