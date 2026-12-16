import { Context, Effect, Layer, Option } from "effect";

import type { ReadOperation } from "../domain/alert.js";
import { decodeValue, encodeValue } from "../domain/encoded-value.js";
import { scramble } from "../domain/scramble.js";
import { parse as parseSecretKey } from "../domain/secret-key.js";
import { randomTag, trapTag } from "../domain/trap.js";
import { InvalidKeyError, SecretNotFoundError } from "../errors.js";
import type { MetadataStoreError } from "../errors.js";
import { PlatformKeychainAccessLive } from "../implementations/platform-keychain-access.js";
import { SqliteMetadataStoreLive } from "../implementations/sqlite-metadata-store.js";
import { makeAlerts } from "./alerts.js";
import { DatabaseConfigDefault } from "./database-config.js";
import type { DatabaseConfig } from "./database-config.js";
import { KeychainAccess } from "./keychain-access.js";
import { MetadataStore } from "./metadata-store.js";
import { makeTraps } from "./traps.js";

const DOT = /\./gu;

interface ContextKey {
  readonly context: string;
  readonly key: string;
}

/**
 * Other (context, key) pairs stored under the same keychain item. The item
 * name joins context and key with dots (see SecretKey.parse), so every other
 * way of splitting `<context>.<key>` at a dot lands on the same item:
 * context "a" + key "b.c" and context "a.b" + key "c" both map to service
 * "envsec.a.b", account "c".
 */
const keychainAliases = (context: string, key: string): ContextKey[] => {
  const qualified = `${context}.${key}`;
  return [...qualified.matchAll(DOT)]
    .map(({ index }) => ({
      context: qualified.slice(0, index),
      key: qualified.slice(index + 1),
    }))
    .filter((alias) => alias.context !== context);
};

export class SecretStore extends Context.Service<SecretStore>()(
  "envsec/SecretStore",
  {
    make: Effect.gen(function* make() {
      const keychain = yield* KeychainAccess;
      const metadata = yield* MetadataStore;
      const alerts = makeAlerts(keychain, metadata.alerts);

      /**
       * Decoy values handed out or created by this process. Writing one back
       * keeps it a decoy, so copy, move and rename carry the trap along.
       */
      const decoyValues = new Set<string>();

      /**
       * Scrambled values handed out by this process, with the real ones.
       * Writing one back stores the real value: copy, move and rename must
       * not destroy a secret while scrambling is on.
       */
      const scrambledValues = new Map<string, string>();

      const tagFor = (context: string, key: string, value: string): string =>
        decoyValues.has(value) ? trapTag(context, key, value) : randomTag();

      /** Whether `raw`, the stored value of a secret, belongs to a decoy. */
      const isDecoy = Effect.fnUntraced(function* isDecoy(
        context: string,
        key: string,
        raw: string
      ) {
        if (!metadata.alerts) {
          return false;
        }
        // Never fail here: the secret itself was read fine.
        const tag = yield* metadata.alerts
          .tag(context, key)
          .pipe(Effect.orElseSucceed(() => null));
        return tag === trapTag(context, key, decodeValue(raw));
      });

      /** A secret that already exists under the same keychain item, if any. */
      const findKeychainAlias = Effect.fn("SecretStore.findKeychainAlias")(
        function* findKeychainAlias(context: string, key: string) {
          for (const alias of keychainAliases(context, key)) {
            const exists = yield* metadata.get(alias.context, alias.key).pipe(
              Effect.as(true),
              Effect.catchTag("SecretNotFoundError", () =>
                Effect.succeed(false)
              )
            );
            if (exists) {
              return Option.some(alias);
            }
          }
          return Option.none<ContextKey>();
        }
      );

      const set = Effect.fn("SecretStore.set")(function* set(
        context: string,
        key: string,
        given: string,
        expiresAt?: string | null
      ) {
        const value = scrambledValues.get(given) ?? given;
        yield* Effect.logDebug(`Storing secret ${context}/${key}`);
        const parsed = yield* parseSecretKey(key, context);
        // Writing would silently overwrite the other secret's value.
        const alias = yield* findKeychainAlias(context, key);
        if (Option.isSome(alias)) {
          return yield* new InvalidKeyError({
            key,
            message: `Key "${key}" in context "${context}" would share its keychain item with "${alias.value.key}" in context "${alias.value.context}". Use a different key or context name.`,
          });
        }
        // When overwriting, keep the previous value so a failed metadata write
        // can restore it instead of deleting the user's existing secret.
        const exists = yield* metadata.get(context, key).pipe(
          Effect.as(true),
          Effect.catchTag("SecretNotFoundError", () => Effect.succeed(false))
        );
        const previous = exists
          ? yield* keychain.get(parsed.service, parsed.account).pipe(
              Effect.map(Option.some),
              Effect.catchTag("SecretNotFoundError", () =>
                Effect.succeed(Option.none<string>())
              )
            )
          : Option.none<string>();
        if (
          Option.isSome(previous) &&
          (yield* isDecoy(context, key, previous.value))
        ) {
          yield* alerts.report({
            context,
            key,
            kind: "change",
            operation: "overwrite",
          });
        }
        const tag = tagFor(context, key, value);
        yield* keychain.set(parsed.service, parsed.account, encodeValue(value));
        yield* metadata.upsert(context, key, expiresAt, tag).pipe(
          Effect.catch((metadataError) =>
            Option.match(previous, {
              onNone: () => keychain.remove(parsed.service, parsed.account),
              onSome: (raw) =>
                keychain.set(parsed.service, parsed.account, raw),
            }).pipe(Effect.ignore, Effect.andThen(Effect.fail(metadataError)))
          )
        );
      });

      const get = Effect.fn("SecretStore.get")(function* get(
        context: string,
        key: string,
        operation: ReadOperation = "core"
      ) {
        yield* Effect.logDebug(`Reading secret ${context}/${key}`);
        yield* metadata.get(context, key);
        const parsed = yield* parseSecretKey(key, context);
        const raw = yield* keychain.get(parsed.service, parsed.account).pipe(
          Effect.catchTag("SecretNotFoundError", () =>
            Effect.fail(
              new SecretNotFoundError({
                context,
                key,
                message: `Secret "${key}" has metadata in context "${context}" but is missing from the OS keychain. Run: envsec delete -c ${context} ${key}`,
              })
            )
          )
        );
        const value = decodeValue(raw);
        if (yield* isDecoy(context, key, raw)) {
          decoyValues.add(value);
          yield* alerts.report({ context, key, kind: "read", operation });
          return value;
        }
        const scrambling = yield* alerts.scrambling();
        if (scrambling) {
          const wrong = scramble(scrambling.seed, `${context}\n${key}`, value);
          scrambledValues.set(wrong, value);
          return wrong;
        }
        return value;
      });

      /**
       * Whether the keychain still holds a secret, without handing out its
       * value. Health checks use it: they touch every secret, decoys included,
       * and must not raise alerts.
       */
      const isStored = Effect.fn("SecretStore.isStored")(function* isStored(
        context: string,
        key: string
      ) {
        const parsed = yield* parseSecretKey(key, context);
        return yield* keychain.get(parsed.service, parsed.account).pipe(
          Effect.as(true),
          Effect.catchTag("SecretNotFoundError", () => Effect.succeed(false))
        );
      });

      const getMetadata = Effect.fn("SecretStore.getMetadata")(
        function* getMetadata(context: string, key: string) {
          return yield* metadata.get(context, key);
        }
      );

      const removeStored = Effect.fnUntraced(function* removeStored(
        context: string,
        key: string
      ) {
        const parsed = yield* parseSecretKey(key, context);
        // Secrets that collided before set() refused it share one item:
        // keep it for the alias that is still there.
        const alias = yield* findKeychainAlias(context, key);
        if (Option.isNone(alias)) {
          yield* keychain
            .remove(parsed.service, parsed.account)
            .pipe(Effect.catchTag("KeychainError", () => Effect.void));
        }
        yield* metadata.remove(context, key);
      });

      /** Like `isDecoy`, for a secret whose value was not read yet. */
      const isStoredDecoy = Effect.fnUntraced(function* isStoredDecoy(
        context: string,
        key: string
      ) {
        const parsed = yield* parseSecretKey(key, context);
        const raw = yield* keychain
          .get(parsed.service, parsed.account)
          .pipe(Effect.orElseSucceed(() => null));
        return raw !== null && (yield* isDecoy(context, key, raw));
      });

      const remove = Effect.fn("SecretStore.remove")(function* remove(
        context: string,
        key: string
      ) {
        if (yield* isStoredDecoy(context, key)) {
          yield* alerts.report({
            context,
            key,
            kind: "change",
            operation: "delete",
          });
        }
        yield* removeStored(context, key);
      });

      const search = Effect.fn("SecretStore.search")(function* search(
        context: string,
        pattern: string
      ) {
        return yield* metadata.search(context, pattern);
      });

      const list = Effect.fn("SecretStore.list")(function* list(
        context: string
      ) {
        return yield* metadata.list(context);
      });

      const searchContexts = Effect.fn("SecretStore.searchContexts")(
        function* searchContexts(pattern: string) {
          return yield* metadata.searchContexts(pattern);
        }
      );

      const listContexts = Effect.fn("SecretStore.listContexts")(
        function* listContexts() {
          return yield* metadata.listContexts();
        }
      );

      const saveCommand = Effect.fn("SecretStore.saveCommand")(
        function* saveCommand(name: string, command: string, context: string) {
          yield* metadata.saveCommand(name, command, context);
        }
      );

      const getCommand = Effect.fn("SecretStore.getCommand")(
        function* getCommand(name: string) {
          return yield* metadata.getCommand(name);
        }
      );

      const searchCommands = Effect.fn("SecretStore.searchCommands")(
        function* searchCommands(
          pattern: string,
          field: "name" | "command" | "all"
        ) {
          return yield* metadata.searchCommands(pattern, field);
        }
      );

      const listCommands = Effect.fn("SecretStore.listCommands")(
        function* listCommands() {
          return yield* metadata.listCommands();
        }
      );

      const removeCommand = Effect.fn("SecretStore.removeCommand")(
        function* removeCommand(name: string) {
          yield* metadata.removeCommand(name);
        }
      );

      const beginBatch = Effect.fn("SecretStore.beginBatch")(
        function* beginBatch() {
          yield* metadata.beginBatch();
        }
      );

      const endBatch = Effect.fn("SecretStore.endBatch")(function* endBatch() {
        yield* metadata.endBatch();
      });

      /** Run `effect` with metadata writes batched into a single persist.
       *  The batch is always closed, even if `effect` fails or is interrupted. */
      const withBatch = <A, E, R>(
        effect: Effect.Effect<A, E, R>
      ): Effect.Effect<A, E | MetadataStoreError, R> =>
        Effect.acquireUseRelease(
          metadata.beginBatch(),
          () => effect,
          () => metadata.endBatch()
        );

      const listExpiring = Effect.fn("SecretStore.listExpiring")(
        function* listExpiring(context: string, withinMs: number) {
          return yield* metadata.listExpiring(context, withinMs);
        }
      );

      const listAllExpiring = Effect.fn("SecretStore.listAllExpiring")(
        function* listAllExpiring(withinMs: number) {
          return yield* metadata.listAllExpiring(withinMs);
        }
      );

      const trackEnvFileExport = Effect.fn("SecretStore.trackEnvFileExport")(
        function* trackEnvFileExport(context: string, path: string) {
          yield* metadata.trackEnvFileExport(context, path);
        }
      );

      const listEnvFileExports = Effect.fn("SecretStore.listEnvFileExports")(
        function* listEnvFileExports() {
          return yield* metadata.listEnvFileExports();
        }
      );

      const removeEnvFileExport = Effect.fn("SecretStore.removeEnvFileExport")(
        function* removeEnvFileExport(path: string) {
          yield* metadata.removeEnvFileExport(path);
        }
      );

      const traps = makeTraps({
        alerts,
        isDecoy: isStoredDecoy,
        keychain,
        metadata,
        removeStored,
        store: (context, key, value) => {
          decoyValues.add(value);
          return set(context, key, value);
        },
        withBatch,
      });

      return {
        alerts,
        beginBatch,
        endBatch,
        get,
        getCommand,
        getMetadata,
        isStored,
        list,
        listAllExpiring,
        listCommands,
        listContexts,
        listEnvFileExports,
        listExpiring,
        remove,
        removeCommand,
        removeEnvFileExport,
        saveCommand,
        search,
        searchCommands,
        searchContexts,
        set,
        trackEnvFileExport,
        traps,
        withBatch,
      };
    }),
  }
) {
  static readonly layerNoDeps = Layer.effect(this, this.make);

  static readonly layer = (
    databaseConfig: Layer.Layer<DatabaseConfig> = DatabaseConfigDefault
  ) =>
    this.layerNoDeps.pipe(
      Layer.provide(
        Layer.merge(
          PlatformKeychainAccessLive,
          SqliteMetadataStoreLive.pipe(Layer.provide(databaseConfig))
        )
      )
    );

  static readonly Default = this.layer();

  static readonly set = (
    context: string,
    key: string,
    value: string,
    expiresAt?: string | null
  ) => this.use((store) => store.set(context, key, value, expiresAt));

  static readonly get = (
    context: string,
    key: string,
    operation?: ReadOperation
  ) => this.use((store) => store.get(context, key, operation));

  static readonly isStored = (context: string, key: string) =>
    this.use((store) => store.isStored(context, key));

  static readonly getMetadata = (context: string, key: string) =>
    this.use((store) => store.getMetadata(context, key));

  static readonly remove = (context: string, key: string) =>
    this.use((store) => store.remove(context, key));

  static readonly search = (context: string, pattern: string) =>
    this.use((store) => store.search(context, pattern));

  static readonly list = (context: string) =>
    this.use((store) => store.list(context));

  static readonly searchContexts = (pattern: string) =>
    this.use((store) => store.searchContexts(pattern));

  static readonly listContexts = () =>
    this.use((store) => store.listContexts());

  static readonly saveCommand = (
    name: string,
    command: string,
    context: string
  ) => this.use((store) => store.saveCommand(name, command, context));

  static readonly getCommand = (name: string) =>
    this.use((store) => store.getCommand(name));

  static readonly searchCommands = (
    pattern: string,
    field: "name" | "command" | "all"
  ) => this.use((store) => store.searchCommands(pattern, field));

  static readonly listCommands = () =>
    this.use((store) => store.listCommands());

  static readonly removeCommand = (name: string) =>
    this.use((store) => store.removeCommand(name));

  static readonly beginBatch = () => this.use((store) => store.beginBatch());

  static readonly endBatch = () => this.use((store) => store.endBatch());

  static readonly withBatch = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    this.use((store) => store.withBatch(effect));

  static readonly listExpiring = (context: string, withinMs: number) =>
    this.use((store) => store.listExpiring(context, withinMs));

  static readonly listAllExpiring = (withinMs: number) =>
    this.use((store) => store.listAllExpiring(withinMs));

  static readonly trackEnvFileExport = (context: string, path: string) =>
    this.use((store) => store.trackEnvFileExport(context, path));

  static readonly listEnvFileExports = () =>
    this.use((store) => store.listEnvFileExports());

  static readonly removeEnvFileExport = (path: string) =>
    this.use((store) => store.removeEnvFileExport(path));
}
