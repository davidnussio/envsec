# @envsec/tui

## 1.3.0

### Minor Changes

- 6daa351: Add decoy contexts and alerts. `envsec trap add` creates a context with synthetic credentials that looks like any other, and reading it alerts you. `envsec alerts` configures the desktop window, an optional webhook and shows the alert log, also from the TUI. With `envsec alerts scramble on`, reading a decoy makes envsec return wrong values for the real secrets until `envsec alerts restore`.

### Patch Changes

- Updated dependencies [6daa351]
  - @envsec/core@1.3.0

## 1.2.0

### Patch Changes

- 1feb7d2: Fixes for `doctor`, shell completions, durations and colour:

  - `envsec doctor` no longer hangs on Linux: the keychain probe writes its value to `secret-tool store`, closes stdin, reads it back and clears it. The Windows check looks for PowerShell's `Add-Type` (P/Invoke) instead of `cmdkey`.
  - zsh: `envsec -c ctx get <Tab>` completes the keys of `ctx` again; `--context=ctx` and `--db=path` are understood.
  - bash: `cmd run <Tab>` and `cmd delete <Tab>` complete saved commands, `--context=ctx` works, and completion is registered on macOS's bash 3.2 (without `-o nosort`).
  - fish: `cmd delete <Tab>` no longer mixes secret keys into saved command names.
  - Completions use the database given with `--db`, the completion cache is refreshed after `envsec tui`, and the scripts no longer register an `esec` command.
  - `--expires` and `--within` reject durations above 1000y instead of crashing with `RangeError: Invalid time value`.
  - `FORCE_COLOR=0` and `FORCE_COLOR=false` turn colour off instead of on, and warnings and errors on stderr are coloured only when stderr is a terminal.

- be3c8c3: `envsec load` imports JSON and reads from stdin:

  - `load --input secrets.json` imports an object like `{ "api.token": "abc", "db": { "password": "x" } }`. Keys are used as written, nested objects are flattened with dots (`db.password`), numbers and booleans are stored as text. The payload of `share --json` is accepted too.
  - `load --input -` reads from stdin, so `gpg --decrypt secrets.enc | envsec -c myapp.dev load --input -` works. The format is detected from the content; `--format dotenv|json` forces it.
  - `load` checks every key before writing: an invalid name stops the import with nothing stored, and the error names the variable and its line.

  Fixes:

  - `copy --to` and `move --to` validate the target context. An invalid name used to be stored and could not be passed to `-c` again.
  - `delete <key>` fails when the key does not exist instead of reporting a removal.
  - `run --save` refreshes the completion cache, so `cmd run <Tab>` lists the new command right away.
  - `secret <key>` without a context fails instead of printing a value that was never stored.

  Changes:

  - `secret <key>` no longer prints the generated value when it stores it. Pass `--show` to print it, or read it with `envsec get`.
  - `load` always writes the import as one batch. `--batch` is still accepted and does nothing.

  Environment variable names:

  - Keys now always export under a name a shell accepts: besides dots, hyphens become underscores and a leading digit gets a `_` prefix (`api-key` → `API_KEY`, `1pw.token` → `_1PW_TOKEN`). `eval "$(envsec env)"` used to fail on such keys. The same names are used by `env`, `env-file`, `shell`, `run --inject`, `share`, the TUI export and the SDK's `injectEnv`. A `.env` written by `env-file` that held `API-KEY=…` now holds `API_KEY=…`.
  - When two keys of a context map to the same name (`api-key` and `api.key`, or `api_key` and `api.key`), the CLI commands above and the TUI export fail and name the keys. One value used to replace the other silently.
  - `env-file --format json` writes `{ "key": "value" }` with the keys as stored (default output `secrets.json`), so `load` reads it back exactly.
  - `@envsec/core` exports `toEnvName` and `findEnvNameCollisions`.

- 045c637: Security fixes:

  - The standalone binaries (Homebrew, GitHub releases) no longer read `.env` and `bunfig.toml` from the current directory. A `.env` leaked plaintext values into `run` children even without `--inject`, and a `bunfig.toml` `preload` ran arbitrary code inside envsec, e.g. when running it in a freshly cloned repository.
  - `add`, `load`, `copy`, `move`, `rename` and `rescue` refuse a key that would share a keychain item with a secret in another context (context `a` + key `b.c` and context `a.b` + key `c`), instead of silently overwriting it. Deleting one of two secrets that already collide no longer destroys the other's value.
  - On Windows, `run` and `cmd run` keep `& | < >` inside `{key}` placeholder values literal instead of letting `cmd.exe` run them as extra commands.
  - `env-file`, `share -o` and the TUI export create files readable only by you (0600) instead of with the default umask, and tighten an existing file they overwrite.
  - `envsec env` no longer doubles backslashes in values for bash and zsh, and escapes PowerShell's typographic single quotes.
  - A custom `--db` / `ENVSEC_DB` no longer changes the permissions of an existing parent directory (such as the current directory or a shared folder) to 0700.

- Updated dependencies [1feb7d2]
- Updated dependencies [be3c8c3]
- Updated dependencies [045c637]
  - @envsec/core@1.2.0

## 1.1.2

Released as 1.1.2 to stay aligned with `envsec` 1.1.2 (`envsec@1.1.0` / `1.1.1` cannot be published on npm). Nothing was published as 1.1.0.

### Minor Changes

- d7e1616: Requires Node.js >= 22.13 (was >= 22), like the other `@envsec/*` packages. No code changes.
- Updated dependencies [d7e1616]
  - @envsec/core@1.1.2

## 1.0.2

### Patch Changes

- No code changes. Version aligned with `envsec` 1.0.2, the first stable CLI release (`envsec@1.0.0` / `1.0.1` cannot be published on npm).

## 1.0.0

### Patch Changes

- f2e746c: Upgrade to Effect 4.0.0 stable. The CLI now imports from `effect/cli` and uses the renamed `Flag`/`Argument` constructors (`String`, `Boolean`, `Int`, `Literals`).
- f2e746c: Fix issues found while reviewing the Effect 4 code:

  - Batched operations (move, copy, rename, delete --all, load, TUI import) always persist their metadata, even when a step fails
  - A failed update restores the previous secret value instead of deleting it
  - Errors are printed to stderr (stdout stays clean for `eval` and pipes), and `run` / `cmd run` exit with the child's exit code
  - Prompts fail instead of hanging when stdin is closed; `printf value | envsec add key` works without a trailing newline
  - `--db=<path>`, `--completions=<shell>` and `--debug` now work
  - Every command has a description in `--help`; `del` is an alias of `delete`
  - SDK: `set(..., { expires: "30d" })` stores a real expiry; `EnvsecClient.create` validates contexts and fails early
  - Linux/Windows keychain errors are no longer reported as "secret not found"; helper processes are killed on interruption
  - TUI: the terminal is always restored, errors are no longer hidden by success messages, export never writes empty values

- af62672: Migrate the core, SDK, CLI, and TUI runtimes to Effect 4.0 RC, including the unstable Effect CLI APIs and updated service, layer, schema, and runtime patterns. Add isolated end-to-end credential fixtures for safe local testing.
- Updated dependencies [f2e746c]
- Updated dependencies [f2e746c]
- Updated dependencies [99b433a]
- Updated dependencies [af62672]
  - @envsec/core@1.0.0
