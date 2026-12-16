# envsec

## 1.3.0

### Minor Changes

- 6daa351: Add decoy contexts and alerts. `envsec trap add` creates a context with synthetic credentials that looks like any other, and reading it alerts you. `envsec alerts` configures the desktop window, an optional webhook and shows the alert log, also from the TUI. With `envsec alerts scramble on`, reading a decoy makes envsec return wrong values for the real secrets until `envsec alerts restore`.

### Patch Changes

- Updated dependencies [6daa351]
  - @envsec/core@1.3.0
  - @envsec/tui@1.3.0

## 1.2.0

### Minor Changes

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

### Patch Changes

- 1feb7d2: Fixes for `doctor`, shell completions, durations and colour:

  - `envsec doctor` no longer hangs on Linux: the keychain probe writes its value to `secret-tool store`, closes stdin, reads it back and clears it. The Windows check looks for PowerShell's `Add-Type` (P/Invoke) instead of `cmdkey`.
  - zsh: `envsec -c ctx get <Tab>` completes the keys of `ctx` again; `--context=ctx` and `--db=path` are understood.
  - bash: `cmd run <Tab>` and `cmd delete <Tab>` complete saved commands, `--context=ctx` works, and completion is registered on macOS's bash 3.2 (without `-o nosort`).
  - fish: `cmd delete <Tab>` no longer mixes secret keys into saved command names.
  - Completions use the database given with `--db`, the completion cache is refreshed after `envsec tui`, and the scripts no longer register an `esec` command.
  - `--expires` and `--within` reject durations above 1000y instead of crashing with `RangeError: Invalid time value`.
  - `FORCE_COLOR=0` and `FORCE_COLOR=false` turn colour off instead of on, and warnings and errors on stderr are coloured only when stderr is a terminal.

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
  - @envsec/tui@1.1.3

## 1.1.2

Released as 1.1.2: `envsec@1.1.0` and `1.1.1` cannot be published, because those version numbers were used by an earlier, unrelated package with the same name and npm never allows reusing them. All `@envsec/*` packages move to 1.1.2 as well so that versions stay aligned.

### Minor Changes

- 019028f: New `envsec rescue <dir>` command: scans a directory tree for plaintext `.env` files, groups them by project and proposes one `<project>.<mode>` context for each. By default it only reports what it found (secret counts, values reused across projects, files committed to git, names envsec cannot store) and changes nothing.

  - `--import` moves the secrets into the keychain and adds the files to `.gitignore`. Values already stored unchanged count as secured, so running it again is safe; a different value is reported as a conflict and kept unless `--force`.
  - `--remove-plaintext` deletes a file only when every value in it is read back from the keychain unchanged, and explains why any other file is kept.

- d7e1616: Standalone executables built with `bun build --compile` for macOS (arm64, x64), Linux (x64, arm64, glibc and musl) and Windows (x64). They embed their own runtime, so neither Node.js nor `node_modules` is needed. Every GitHub release ships them as archives with a `SHA256SUMS` file, and the Homebrew formula now installs them instead of the npm package (no more `depends_on "node"`).
- d7e1616: Requires Node.js >= 22.13 (was >= 22) for npm, npx and mise installs: the metadata store now uses the built-in `node:sqlite`, which runs without a flag from that version. `envsec doctor` checks it, and reports the Bun version when running under Bun.

### Patch Changes

- 019028f: `load` uses the same dotenv parser as `rescue`. It handles `export`, inline comments, matching quotes and escapes, so it reads back exactly what `env-file` writes: multi-line and quoted values are no longer corrupted.
- c002d2c: Faster startup and a smaller install. The CLI depends on `@effect/platform-node-shared` directly instead of `@effect/platform-node`, which also loaded undici and redis on every start: the npm install goes from 78 MB / 17 packages to 60 MB / 9 packages, and startup on Node 24 from about 241 ms to 149 ms.
- Shell completions for `rescue`.
- Updated dependencies [d7e1616]
  - @envsec/core@1.1.2
  - @envsec/tui@1.1.2

## 1.0.2

First stable release of the CLI. `envsec@1.0.0` and `1.0.1` cannot be published: those version numbers were used by an earlier, unrelated package with the same name, and npm never allows reusing them. All `@envsec/*` packages move to 1.0.2 as well so that versions stay aligned.

### Patch Changes

- Fix the install-time crash reported in #11 (`ERR_MODULE_NOT_FOUND: effect/dist/ByteSize.js`): `@effect/platform-node` depends on `@effect/platform-node-shared` through a `^` range, so npm could install a newer one requiring a newer `effect` than the exactly pinned one. `@effect/platform-node-shared` is now pinned to the same version as `effect` (4.0.0), so the CLI always installs a single, consistent Effect.
- Updated dependencies
  - @envsec/core@1.0.2
  - @envsec/tui@1.0.2

## 1.0.0

### Minor Changes

- d00dda5: `cmd run` now takes the target context from the global `--context` / `-c` flag; the dedicated `--override-context` / `-o` option is removed. A saved command still runs in the context it was saved with by default. `-c` used to be silently ignored by `cmd run` and now overrides that context, with a warning that shows both (silenced by `--quiet`). `ENVSEC_CONTEXT` is ignored by `cmd run`, so a command saved for one context never silently runs against another (for example inside `envsec shell`).

  Migration: `envsec cmd run deploy -o myapp.prod` → `envsec -c myapp.prod cmd run deploy`.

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

- 99b433a: Fix a crash when a command started by `run`, `cmd run` or `shell` is killed by a signal, e.g. stopping `envsec run "npm run dev"` with Ctrl-C. envsec used to print a schema validation dump (`exitCode: Expected number, actual null`). It now exits with 128 + the signal number, like a shell: 130 and no message for Ctrl-C, or 143 with a short message for SIGTERM. `shell` also used to exit with 0 in that case.
- af62672: Migrate the core, SDK, CLI, and TUI runtimes to Effect 4.0 RC, including the unstable Effect CLI APIs and updated service, layer, schema, and runtime patterns. Add isolated end-to-end credential fixtures for safe local testing.
- Updated dependencies [f2e746c]
- Updated dependencies [f2e746c]
- Updated dependencies [99b433a]
- Updated dependencies [af62672]
  - @envsec/core@1.0.0
  - @envsec/tui@1.0.0
