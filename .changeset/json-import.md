---
"@envsec/core": minor
"@envsec/sdk": patch
"@envsec/tui": patch
"envsec": minor
---

`envsec load` imports JSON and reads from stdin:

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
