import {
  findEnvNameCollisions,
  InvalidKeyError,
  SecretStore,
  toEnvName,
} from "@envsec/core";
import { Effect } from "effect";

const KEYCHAIN_CONCURRENCY = 10;

export interface ContextSecrets {
  readonly entries: { readonly key: string; readonly value: string }[];
  /** Keys with metadata whose value is no longer in the keychain. */
  readonly skipped: string[];
}

/** Read every secret of a context, in key order. */
export const readContextSecrets = Effect.fn("readContextSecrets")(
  function* readContextSecrets(
    ctx: string,
    operation: "env" | "env-file" | "share" | "shell" | "run" | "cmd run"
  ) {
    const secrets = yield* SecretStore.list(ctx);
    const results = yield* Effect.forEach(
      secrets,
      (item) =>
        SecretStore.get(ctx, item.key, operation).pipe(
          Effect.map((value) => ({ key: item.key, value })),
          Effect.catchTag("SecretNotFoundError", () =>
            Effect.succeed({ key: item.key, value: null })
          )
        ),
      { concurrency: KEYCHAIN_CONCURRENCY }
    );

    const found: ContextSecrets = { entries: [], skipped: [] };
    for (const { key, value } of results) {
      if (value === null) {
        found.skipped.push(key);
      } else {
        found.entries.push({ key, value });
      }
    }
    return found;
  }
);

/**
 * Fail when two keys of a context would export under the same variable name
 * (e.g. `api-key` and `api.key` → `API_KEY`): one value would silently
 * replace the other.
 */
export const requireUniqueEnvNames = Effect.fn("requireUniqueEnvNames")(
  function* requireUniqueEnvNames(ctx: string, keys: readonly string[]) {
    const collisions = findEnvNameCollisions(keys);
    const [first] = collisions;
    if (first === undefined) {
      return;
    }
    const lines = collisions.map(
      ({ keys: sharing, name }) =>
        `  ${name}: ${sharing.map((key) => `"${key}"`).join(", ")}`
    );
    return yield* new InvalidKeyError({
      key: first.keys[0] ?? "",
      message: `Secrets in context "${ctx}" share an environment variable name:\n${lines.join("\n")}\nRename one of each with: envsec -c ${ctx} rename <old-key> <new-key>`,
    });
  }
);

export interface ContextEnv {
  readonly skipped: string[];
  readonly vars: { readonly name: string; readonly value: string }[];
}

/**
 * Read every secret of a context as environment variables, in key order
 * (see `toEnvName` for the name mapping, e.g. db.password → DB_PASSWORD).
 * Fails when two keys map to the same name.
 */
export const readContextEnv = Effect.fn("readContextEnv")(
  function* readContextEnv(
    ctx: string,
    operation: "env" | "shell" | "run" | "cmd run"
  ) {
    const { entries, skipped } = yield* readContextSecrets(ctx, operation);
    yield* requireUniqueEnvNames(ctx, [
      ...entries.map((entry) => entry.key),
      ...skipped,
    ]);
    const env: ContextEnv = {
      skipped,
      vars: entries.map(({ key, value }) => ({ name: toEnvName(key), value })),
    };
    return env;
  }
);

/** The secrets of a context as a record to merge into a child's environment. */
export const fetchContextSecrets = Effect.fn("fetchContextSecrets")(
  function* fetchContextSecrets(
    ctx: string,
    operation: "shell" | "run" | "cmd run"
  ) {
    const { vars } = yield* readContextEnv(ctx, operation);
    return Object.fromEntries(vars.map(({ name, value }) => [name, value]));
  }
);
