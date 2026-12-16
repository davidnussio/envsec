import { Effect, Schema } from "effect";

import { ContextName } from "../domain/context-name.js";
import { parse as parseSecretKey } from "../domain/secret-key.js";
import { decodeAwsCanary, generateTrap } from "../domain/trap.js";
import type { TrapTemplateName } from "../domain/trap.js";
import { InvalidKeyError, MetadataStoreError } from "../errors.js";
import type {
  KeychainError,
  SecretNotFoundError,
  UnsupportedPlatformError,
} from "../errors.js";
import type { Alerts } from "./alerts.js";
import type { KeychainAccess } from "./keychain-access.js";
import type { MetadataStore } from "./metadata-store.js";

type StoreError =
  | InvalidKeyError
  | KeychainError
  | MetadataStoreError
  | SecretNotFoundError
  | UnsupportedPlatformError;

interface TrapDependencies {
  readonly alerts: Alerts;
  /** Whether a stored secret is a decoy. Raises no alert. */
  readonly isDecoy: (
    context: string,
    key: string
  ) => Effect.Effect<boolean, InvalidKeyError>;
  readonly keychain: KeychainAccess["Service"];
  readonly metadata: MetadataStore["Service"];
  /** Delete a secret without raising an alert. */
  readonly removeStored: (
    context: string,
    key: string
  ) => Effect.Effect<void, StoreError>;
  /** Store a value as a decoy. */
  readonly store: (
    context: string,
    key: string,
    value: string
  ) => Effect.Effect<void, StoreError>;
  readonly withBatch: <A, E, R>(
    effect: Effect.Effect<A, E, R>
  ) => Effect.Effect<A, E | MetadataStoreError, R>;
}

const invalid = (key: string, message: string) =>
  new InvalidKeyError({ key, message });

/**
 * Decoy contexts. They are ordinary contexts with synthetic values, stored
 * exactly like the others. Nothing lists them: only the user knows the names.
 */
export const makeTraps = ({
  alerts,
  isDecoy,
  keychain,
  metadata,
  removeStored,
  store,
  withBatch,
}: TrapDependencies) => {
  /** Decoys never share a context with something the user relies on. */
  const requireUnused = Effect.fnUntraced(function* requireUnused(
    context: string,
    keys: readonly string[]
  ) {
    const secrets = yield* metadata.list(context);
    const commands = yield* metadata.listCommands();
    if (
      secrets.length > 0 ||
      commands.some((command) => command.context === context)
    ) {
      return yield* invalid(
        context,
        `Context "${context}" is already in use. Choose an unused name.`
      );
    }
    // Another database can hold a secret under the same keychain item.
    for (const key of keys) {
      const { account, service } = yield* parseSecretKey(key, context);
      const taken = yield* keychain.get(service, account).pipe(
        Effect.as(true),
        Effect.catchTag("SecretNotFoundError", () => Effect.succeed(false))
      );
      if (taken) {
        return yield* invalid(
          context,
          `The OS credential store already holds "${key}" for context "${context}", perhaps from another envsec database. Choose an unused name.`
        );
      }
    }
  });

  const add = Effect.fn("Traps.add")(function* add(
    name: string,
    template: TrapTemplateName,
    input?: string
  ) {
    const context = yield* Schema.decodeEffect(ContextName)(name);
    if (!metadata.alerts) {
      return yield* new MetadataStoreError({
        message: "This metadata store does not support decoy contexts",
        operation: "add decoy",
      });
    }
    if (input !== undefined && template !== "aws") {
      return yield* invalid(context, "--stdin requires the aws template");
    }
    const values = yield* Effect.try({
      catch: () =>
        invalid(
          context,
          "Expected an AWS canary JSON object with AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY"
        ),
      try: () =>
        input === undefined ? generateTrap(template) : decodeAwsCanary(input),
    });
    const entries = Object.entries(values);
    const keys = entries.map(([key]) => key);
    yield* requireUnused(context, keys);
    yield* withBatch(
      Effect.forEach(entries, ([key, value]) => store(context, key, value), {
        discard: true,
      })
    ).pipe(
      // Half a decoy would be reported as an ordinary context.
      Effect.tapError(() =>
        Effect.forEach(
          keys,
          (key) => removeStored(context, key).pipe(Effect.ignore),
          { discard: true }
        )
      ),
      Effect.uninterruptible
    );
    return { context, keys, template };
  });

  /** Retire the decoy with exactly this name. Any other name is an alert. */
  const remove = Effect.fn("Traps.remove")(function* remove(name: string) {
    const context = yield* Schema.decodeEffect(ContextName)(name);
    const secrets = yield* metadata.list(context);
    const decoys: string[] = [];
    for (const { key } of secrets) {
      if (yield* isDecoy(context, key)) {
        decoys.push(key);
      }
    }
    yield* alerts.report({
      context,
      kind: decoys.length > 0 ? "change" : "miss",
      operation: "trap rm",
    });
    if (decoys.length === 0) {
      return yield* invalid(context, `"${context}" is not a decoy`);
    }
    // Only the decoys: a real secret stored there later is not ours to delete.
    yield* withBatch(
      Effect.forEach(decoys, (key) => removeStored(context, key), {
        discard: true,
      })
    );
    return { context, removed: decoys.length };
  });

  return { add, remove };
};
