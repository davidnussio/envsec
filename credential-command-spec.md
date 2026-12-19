# `envsec credential` — Implementation Spec

Status: superseded by `shell-files-spec.md`, nothing implemented. The Docker and kubectl protocol notes are still valid. Protocol behavior marked _observed_ was checked on macOS with Docker CLI 29.9.2 and kubectl 1.37.4, using fake credentials.

## Overview

kubectl and Docker can ask an external program for credentials instead of reading them from their config files. `envsec credential` is that program: the secret stays in the OS credential store, and the config file only says how to ask for it.

```
kubectl ──exec──▶ envsec credential kube          ──▶ ExecCredential JSON on stdout
docker  ──exec──▶ docker-credential-envsec <action> ──▶ envsec credential docker <action>
```

**Protects against**: plaintext credentials in `~/.kube/config` and `~/.docker/config.json`, and so in backups, dotfile repos, and reach of malware that sweeps known paths.

**Does not protect against**: a program running as the same user that calls `envsec` (or kubectl, or docker) itself. The helpers have to answer without a prompt, so they answer anyone with the user's rights. The README must say this.

### Out of scope

- npm and pnpm (next step: pnpm `tokenHelper`, `envsec run` for npm)
- Finding and migrating existing plaintext automatically (`envsec rescue --tools`)
- Editing `~/.kube/config` or `~/.docker/config.json`: `setup` prints what to change, the user applies it
- Obtaining or refreshing short-lived tokens (OIDC, cloud providers)

---

## CLI Interface

```bash
envsec -c <context> credential kube
envsec -c <context> credential docker <get|store|erase|list>
envsec -c <context> credential setup kube --user <name>
envsec -c <context> credential setup docker [--dir <dir>] [--name <suffix>]
```

| Option | Command | Default | Description |
| --- | --- | --- | --- |
| `--user` | `setup kube` | required | kubeconfig user to switch to envsec |
| `--dir` | `setup docker` | `~/.local/bin` | Where to write the helper script |
| `--name` | `setup docker` | `envsec` | Helper suffix: the script is `docker-credential-<suffix>` |

### Rules shared by `kube` and `docker`

1. **The context must be explicit.** Use `explicitContext` (`packages/cli/src/cli/root.ts`), not `requireContext`. Otherwise `ENVSEC_CONTEXT`, which `envsec shell` sets, would silently change which cluster or registry credentials are used. Same reasoning as `cmd run`.
2. **The database is explicit too.** `setup` always writes `--db <absolute path>`, even for the default path. The flag wins over `ENVSEC_DB`, so a project-local database in the environment cannot hide the credentials. No change to `db-path.ts` is needed.
3. **stdout carries the protocol only.** Warnings and errors go to stderr. `--json` has no effect.
4. **Never prompt.** A missing value is an error, not a question.
5. **Never log or quote a credential**, including in parse errors of stdin or of stored values.
6. **Expired secrets are still served**, with a warning on stderr, as `envsec get` does: `--expires` is a reminder, not a revocation.

---

## kubectl

### Stored keys

One context per kubeconfig user, e.g. `kube.prod`. Key names match the kubeconfig fields, so they can be imported as they are.

| Key                       | Value                                  |
| ------------------------- | -------------------------------------- |
| `token`                   | Bearer token                           |
| `client-certificate-data` | PEM, or base64 of PEM as in kubeconfig |
| `client-key-data`         | PEM, or base64 of PEM as in kubeconfig |

A context needs `token`, or both certificate keys. If all three are there, all three are returned (_observed_: kubectl accepts the combination).

For the two PEM keys: a value starting with `-----BEGIN` is used as is. Anything else is base64-decoded and must then start with `-----BEGIN`, or the command fails.

### Output

```json
{
  "apiVersion": "client.authentication.k8s.io/v1",
  "kind": "ExecCredential",
  "status": { "token": "..." }
}
```

- `apiVersion` is copied from `KUBERNETES_EXEC_INFO`. _Observed_: answering `v1` to a `v1beta1` request is a hard error.
- Supported: `client.authentication.k8s.io/v1` and `v1beta1`. Without the variable (manual run) use `v1`. Anything else fails.
- `expirationTimestamp` is not set. The stored credential is static: asking again would return the same value.
- _Observed_: on a 401 kubectl runs the plugin a second time, so the command must be safe to repeat.

### Errors

Every failure exits 1 with one line on stderr. _Observed_: kubectl shows that line to the user and does not contact the server.

| Condition | Message |
| --- | --- |
| No `--context` | `Missing --context (-c): credential commands ignore ENVSEC_CONTEXT` |
| No usable key in the context | `No Kubernetes credentials in context "kube.prod": add "token", or "client-certificate-data" and "client-key-data"` |
| Only one of the two certificate keys | `Context "kube.prod" has "client-certificate-data" but not "client-key-data"` |
| Not PEM | `"client-key-data" in context "kube.prod" is not a PEM value` |
| Unknown API version | `Unsupported ExecCredential version "<version>"` |

### `setup kube`

Prints the commands below and changes nothing. Paths and names are filled in and shell-quoted.

```bash
# 1. Import (or: envsec -c kube.prod add token)
kubectl config view --raw -o json \
  | jq '.users[] | select(.name == "prod-admin") | .user
        | {token, "client-certificate-data", "client-key-data"}
        | with_entries(select(.value != null))' \
  | envsec -c kube.prod load -i -

# 2. Check that envsec can answer
envsec -c kube.prod credential kube > /dev/null && echo ok

# 3. Point kubectl at envsec
kubectl config set-credentials prod-admin \
  --exec-api-version=client.authentication.k8s.io/v1 \
  --exec-interactive-mode=Never \
  --exec-command=/opt/homebrew/bin/envsec \
  --exec-arg=--db --exec-arg=/Users/me/.envsec/store.sqlite \
  --exec-arg=-c --exec-arg=kube.prod \
  --exec-arg=credential --exec-arg=kube

# 4. Remove the plaintext, then test
kubectl config unset users.prod-admin.token
kubectl config unset users.prod-admin.client-certificate-data
kubectl config unset users.prod-admin.client-key-data
kubectl auth whoami
```

Step 4 is required. _Observed_: `set-credentials` adds `exec` but leaves the old `token` and certificate in the file. The test comes after the removal, because before it a success could come from the old credentials.

User names containing dots work too (_observed_ with `a.b`).

---

## Docker

### Helper script

Docker runs `docker-credential-<suffix> <action>` from `PATH` and cannot pass other arguments, so the context has to live in a small script:

```sh
#!/bin/sh
# Generated by envsec credential setup docker
exec '/opt/homebrew/bin/envsec' --db '/Users/me/.envsec/store.sqlite' -c 'docker' credential docker "$@"
```

`--name envsec-work` with `-c docker.work` gives a second helper, so two registries can use two contexts.

`setup docker` writes this file (mode 0755, it holds no secret) and then prints:

- the `config.json` entry: `{ "credHelpers": { "ghcr.io": "envsec" } }`
- the next steps: `docker logout ghcr.io` **before** editing the file, to clear the old entry, then `docker login ghcr.io`
- a warning if the directory is not on `PATH`

It refuses to overwrite a file that lacks the `Generated by envsec` line. It suggests `credHelpers` (per registry) and not `credsStore` (everything), so an existing `osxkeychain` or `desktop` store keeps working.

Docker Hub must be listed as `https://index.docker.io/v1/`. _Observed_: a `docker.io` entry is ignored.

### envsec path used by `setup`

Both setups write the first `envsec` found on `PATH`, absolute and **without resolving symlinks**: a resolved Homebrew or mise path contains the version and breaks on upgrade. If there is none (e.g. under `npx`), fail and ask for an installed envsec.

### Protocol

| Action | stdin | stdout | Exit |
| --- | --- | --- | --- |
| `get` | server URL | `{"ServerURL","Username","Secret"}` | 0 |
| `store` | `{"ServerURL","Username","Secret"}` | empty | 0 |
| `erase` | server URL | empty | 0, also when there is nothing to erase |
| `list` | ignored | `{"<server URL>":"<username>"}` | 0 |

**Not found** (`get` only) must print exactly this on stdout, and exit 1:

```
credentials not found in native keychain
```

_Observed_: with this text Docker goes on anonymously, so public images still work. Any other failure aborts the pull. That gives two rules:

- "Not found" means there is **no metadata** for that registry. A locked keychain, a database error, or metadata without its keychain value is a real error: stderr, exit 1. Reporting those as "not found" would turn them into a confusing anonymous pull.
- `SecretStore.get` uses `SecretNotFoundError` for both cases, so check `getMetadata` first.

_Observed_: `docker logout` calls `erase` twice for the same server, hence the idempotent `erase`.

### Storage

Server URLs contain `/` and `:`, which secret keys do not allow. Each registry is one secret:

- **Key**: `<slug>-<hash>`, e.g. `ghcr-io-` followed by 12 hex characters. The slug is the URL without scheme, lowercased, every other character run turned into `-`, trimmed, at most 48 characters, or `registry` if empty. The hash is the start of the SHA-256 of the server URL.
- **Value**: `{"v":1,"serverUrl":"ghcr.io","username":"me","secret":"..."}`

One value instead of separate username and secret keys keeps `store` atomic.

Server URLs are compared **exactly**, after trimming whitespace: no scheme, port or path normalization. Docker sends the same string it stored, and a loose match could hand a credential to the wrong host. `get` also checks that the stored `serverUrl` equals the requested one, so a hash collision is an error and not a wrong answer.

`list` skips secrets that are not in this format, with a warning on stderr that names the key only.

### Errors

| Condition | Behavior |
| --- | --- |
| Empty server URL | stderr `No server URL on stdin`, exit 1 |
| `store` with invalid JSON, or without `ServerURL` or `Username` | stderr, exit 1, nothing written, input not quoted |
| Stored value malformed or for another URL | stderr with the key name, exit 1 |

---

## Prerequisite: keep the secret out of `argv` on macOS

`MacOsKeychainAccess.set` runs `security add-generic-password … -w <value>`, so the value (base64-encoded, not encrypted) is briefly visible in the process list. `docker login` would go through this path.

Fix: run `security -i` and write the command to stdin.

- No quoting problem: values are stored as `envsec:b64:<base64>`, and context and key names are already restricted to safe characters.
- **Line length is limited.** _Observed_: a line of about 4,050 bytes works, one of about 4,100 is split and the rest is run as a separate command, whose error repeats the text. So the line must be measured **before** writing. The safe limit is 4,000 bytes.
- That leaves room for a secret of roughly 2,900 bytes: enough for tokens and an RSA 2048 key in kubeconfig form, not for an RSA 4096 key.
- Longer values: see open decision 1.

`security -i` must also report a failed write through its exit code. The lookup in the probe did (exit 44), the write still has to be checked.

## Size limit on Windows

Credential Manager accepts at most 2,560 bytes per credential. envsec stores base64 as UTF-16, which leaves **951 bytes** of secret (computed from the code, not tested). Client certificates and long tokens do not fit.

For now: detect it in `WindowsCredentialManagerAccess.set` before writing, and fail with the size and the limit. Splitting values over several credentials is a separate change.

---

## Implementation Location

```
packages/cli/src/
  cli/credential.ts         ← new: command wiring, stdin, stdout, exit codes
  credential/kube.ts        ← new: exec info parsing, PEM handling, ExecCredential (pure)
  credential/docker.ts      ← new: key derivation, payload encode/decode (pure)
  credential/setup.ts       ← new: script and instructions text, envsec lookup on PATH
  cli-runner.ts             ← register the command, refresh the cache after store/erase
  completions/{bash,zsh,fish}.ts
packages/core/src/implementations/
  mac-os-keychain-access.ts             ← write through stdin
  windows-credential-manager-access.ts  ← size check
```

- The pure modules take strings and return values or tagged errors, like `rescue/scan.ts` and `json-secrets.ts`.
- `cli-runner.ts`: only `credential docker store` and `erase` change secrets. Do not add `credential` to `MUTATING_COMMANDS`, or every `kubectl` call would rebuild the completion cache.
- The "not found" case prints on stdout and must exit 1 without `reportErrors` adding a second message. Export a small helper from `report-errors.ts` for "already reported" failures.
- Invalid arguments make `effect/cli` print help on stdout. That is acceptable: it exits 1, and only a broken script or kubeconfig can cause it.

### Performance

Every kubectl command pays for one envsec start. `envsec list` on an empty database takes about 0.15 s on an Apple Silicon Mac, without any keychain read. Target: under 300 ms for `credential kube` on macOS. Measure Windows separately, where each read starts PowerShell.

---

## Tests

Unit (`packages/cli/test/credential.test.mjs`):

- key derivation: Hub URL, `ghcr.io`, `localhost:5000`, uppercase host, very long URL, always a valid secret key
- `ghcr.io` and `https://ghcr.io` are two different entries
- payload round trip with Unicode; malformed payload errors do not contain the input
- PEM: raw, base64, neither
- exec info: `v1`, `v1beta1`, missing, unknown, invalid JSON
- script text with spaces and single quotes in the path

Unit (`packages/core/test`):

- macOS: the value is never in the arguments; over the limit nothing is written to `security -i`
- Windows: over the limit fails before PowerShell starts

End to end (`packages/cli/test/e2e-test.sh`, isolated keychain):

- `store` → `get` → `list` → `erase` → `get` gives the exact "not found" text and exit 1
- `erase` twice exits 0
- metadata without keychain value: exit 1 and **not** the "not found" text
- `ENVSEC_CONTEXT` alone is refused; `-c` wins over it
- import from a kubeconfig with `load`, then `credential kube` returns the same PEM
- stdout is valid JSON also with `--debug` and with an expired secret

Manual, before release: `kubectl auth whoami` on a real cluster; `docker login`, `pull` of a private image and `logout` on a real registry. The `store` call made by a real `docker login` was not covered by the probes.

---

## Delivery

Three independent changes, each with its changeset, README section and completions:

1. **Core**: macOS writes through stdin, Windows size check. Useful on its own.
2. **`credential kube`** with `setup kube`.
3. **`credential docker`** with `setup docker`.

Done when no credential is left in `~/.kube/config` or `~/.docker/config.json` after following the printed steps, and the manual checks above pass.

---

## Open decisions

- [ ] **1. macOS values over the stdin limit**: fall back to `argv` as today, or refuse? Leaning toward falling back with a warning on stderr. Refusing would break secrets that can be stored now.
- [ ] **2. Docker on Windows**: does the Docker CLI run a `docker-credential-envsec.cmd`? Not tested. Leaning toward shipping `setup docker` for macOS and Linux first.
- [ ] **3. Context names**: suggest `kube.<name>` and `docker` in the docs only, or enforce them? Leaning toward docs only.
