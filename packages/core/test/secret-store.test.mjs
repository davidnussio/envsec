import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { Effect, Layer } from "effect";

import {
  DatabaseConfigFrom,
  KeychainAccess,
  MetadataStore,
  MetadataStoreError,
  refreshCache,
  SecretNotFoundError,
  SecretStore,
  SqliteMetadataStoreLive,
  TrapAlerts,
} from "../dist/index.js";

const memoryKeychain = (entries = new Map()) =>
  Layer.succeed(KeychainAccess, {
    get: (service, account) => {
      const value = entries.get(`${service}/${account}`);
      return value === undefined
        ? Effect.fail(
            new SecretNotFoundError({
              context: service,
              key: account,
              message: "not found",
            })
          )
        : Effect.succeed(value);
    },
    remove: (service, account) =>
      Effect.sync(() => {
        entries.delete(`${service}/${account}`);
      }),
    set: (service, account, password) =>
      Effect.sync(() => {
        entries.set(`${service}/${account}`, password);
      }),
  });

const storeLayer = (databasePath, keychain = memoryKeychain()) =>
  SecretStore.layerNoDeps.pipe(
    Layer.provide(
      Layer.merge(
        keychain,
        SqliteMetadataStoreLive.pipe(
          Layer.provide(DatabaseConfigFrom(databasePath))
        )
      )
    )
  );

const withTempDb = async (run) => {
  const directory = mkdtempSync(path.join(tmpdir(), "envsec-store-"));
  try {
    await run(path.join(directory, "store.sqlite"));
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
};

test("withBatch persists metadata written before a failure", () =>
  withTempDb(async (databasePath) => {
    const keychain = memoryKeychain();
    const result = await Effect.runPromise(
      SecretStore.withBatch(
        SecretStore.set("batch.ctx", "first.key", "one").pipe(
          Effect.andThen(Effect.fail(new Error("boom")))
        )
      ).pipe(Effect.provide(storeLayer(databasePath, keychain)), Effect.flip)
    );
    assert.equal(result.message, "boom");

    const keys = await Effect.runPromise(
      SecretStore.list("batch.ctx").pipe(
        Effect.provide(storeLayer(databasePath, keychain))
      )
    );
    assert.deepEqual(
      keys.map((k) => k.key),
      ["first.key"]
    );
  }));

test("withBatch persists metadata on success", () =>
  withTempDb(async (databasePath) => {
    const keychain = memoryKeychain();
    await Effect.runPromise(
      SecretStore.withBatch(
        Effect.all([
          SecretStore.set("batch.ctx", "a.key", "1"),
          SecretStore.set("batch.ctx", "b.key", "2"),
        ])
      ).pipe(Effect.provide(storeLayer(databasePath, keychain)))
    );

    const keys = await Effect.runPromise(
      SecretStore.list("batch.ctx").pipe(
        Effect.provide(storeLayer(databasePath, keychain))
      )
    );
    assert.deepEqual(keys.map((k) => k.key).toSorted(), ["a.key", "b.key"]);
  }));

test("a failed metadata write restores the previous secret value", async () => {
  const entries = new Map([["envsec.app.db/password", "old-raw-value"]]);
  const failingMetadata = Layer.succeed(MetadataStore, {
    get: (env, key) =>
      env === "app" && key === "db.password"
        ? Effect.succeed({
            created_at: "",
            env,
            expires_at: null,
            key,
            updated_at: "",
          })
        : Effect.fail(
            new SecretNotFoundError({ context: env, key, message: "not found" })
          ),
    upsert: () =>
      Effect.fail(
        new MetadataStoreError({ message: "disk full", operation: "upsert" })
      ),
  });
  const layer = SecretStore.layerNoDeps.pipe(
    Layer.provide(Layer.merge(memoryKeychain(entries), failingMetadata))
  );

  const error = await Effect.runPromise(
    SecretStore.set("app", "db.password", "new").pipe(
      Effect.provide(layer),
      Effect.flip
    )
  );

  assert.equal(error._tag, "MetadataStoreError");
  assert.equal(entries.get("envsec.app.db/password"), "old-raw-value");
});

test("a failed metadata write removes a newly created secret", async () => {
  const entries = new Map();
  const failingMetadata = Layer.succeed(MetadataStore, {
    get: (env, key) =>
      Effect.fail(
        new SecretNotFoundError({ context: env, key, message: "not found" })
      ),
    upsert: () =>
      Effect.fail(
        new MetadataStoreError({ message: "disk full", operation: "upsert" })
      ),
  });
  const layer = SecretStore.layerNoDeps.pipe(
    Layer.provide(Layer.merge(memoryKeychain(entries), failingMetadata))
  );

  await Effect.runPromise(
    SecretStore.set("app", "db.password", "new").pipe(
      Effect.provide(layer),
      Effect.flip
    )
  );

  assert.equal(entries.has("envsec.app.db/password"), false);
});

test("refreshCache never fails the caller when the cache cannot be written", () =>
  withTempDb(async (databasePath) => {
    // A regular file where the cache directory should be makes mkdir throw.
    const blocker = `${databasePath}.blocker`;
    writeFileSync(blocker, "");
    await Effect.runPromise(
      refreshCache(path.join(blocker, "cache", "completions.json")).pipe(
        Effect.provide(storeLayer(databasePath))
      )
    );
  }));

test("rejects malformed metadata rows with a MetadataStoreError", () =>
  withTempDb(async (databasePath) => {
    // Initialise the schema, then corrupt a row behind the store's back.
    await Effect.runPromise(
      SecretStore.set("rows.ctx", "a.key", "1").pipe(
        Effect.provide(storeLayer(databasePath))
      )
    );
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(databasePath);
    db.exec("UPDATE secrets SET expires_at = X'00'");
    db.close();

    const error = await Effect.runPromise(
      SecretStore.list("rows.ctx").pipe(
        Effect.provide(storeLayer(databasePath)),
        Effect.flip
      )
    );
    assert.equal(error._tag, "MetadataStoreError");
  }));

test("refuses a key that would share a keychain item with another context", () =>
  withTempDb(async (databasePath) => {
    const entries = new Map();
    const layer = storeLayer(databasePath, memoryKeychain(entries));
    await Effect.runPromise(
      SecretStore.set("collide", "b.c", "first").pipe(Effect.provide(layer))
    );

    const error = await Effect.runPromise(
      SecretStore.set("collide.b", "c", "second").pipe(
        Effect.provide(layer),
        Effect.flip
      )
    );
    assert.equal(error._tag, "InvalidKeyError");
    assert.match(
      error.message,
      /share its keychain item with "b\.c" in context "collide"/u
    );

    const value = await Effect.runPromise(
      SecretStore.get("collide", "b.c").pipe(Effect.provide(layer))
    );
    assert.equal(value, "first");
    assert.equal(entries.size, 1);
  }));

test("removing one of two colliding secrets keeps the shared keychain item", () =>
  withTempDb(async (databasePath) => {
    const entries = new Map();
    const layer = storeLayer(databasePath, memoryKeychain(entries));
    // Simulate a collision created before set() refused it: two metadata
    // rows pointing at the same keychain item.
    await Effect.runPromise(
      Effect.gen(function* seedCollision() {
        yield* SecretStore.set("old", "x.y", "shared");
        const metadata = yield* MetadataStore;
        yield* metadata.upsert("old.x", "y", null);
      }).pipe(
        Effect.provide(
          Layer.merge(
            layer,
            SqliteMetadataStoreLive.pipe(
              Layer.provide(DatabaseConfigFrom(databasePath))
            )
          )
        )
      )
    );

    await Effect.runPromise(
      SecretStore.remove("old.x", "y").pipe(Effect.provide(layer))
    );
    assert.equal(entries.get("envsec.old.x/y"), "envsec:b64:c2hhcmVk");
    const value = await Effect.runPromise(
      SecretStore.get("old", "x.y").pipe(Effect.provide(layer))
    );
    assert.equal(value, "shared");

    await Effect.runPromise(
      SecretStore.remove("old", "x.y").pipe(Effect.provide(layer))
    );
    assert.equal(entries.size, 0);
  }));

const withTrapStore = (run) =>
  withTempDb(async (databasePath) => {
    const entries = new Map();
    const deliveries = [];
    const capture = (event, notify) => {
      deliveries.push({ event, notify });
      return Promise.resolve({ notification: notify, systemLog: false });
    };
    const program = Effect.gen(function* trapProgram() {
      const store = yield* SecretStore;
      return yield* run({
        databasePath,
        deliveries,
        entries,
        store,
        traps: store.traps,
      });
    });
    await Effect.runPromise(
      program.pipe(
        Effect.provide(storeLayer(databasePath, memoryKeychain(entries))),
        Effect.provideService(TrapAlerts, capture)
      )
    );
  });

test("traps isolate values, reserve names and never shadow a real credential", () =>
  withTrapStore(function* checkIsolation({ store, traps, entries }) {
    yield* store.set("real", "aws.access.key.id", "ordinary");
    yield* store.saveCommand("deploy", "echo ok", "saved");
    for (const name of ["real", "saved"]) {
      const error = yield* Effect.flip(traps.add(name, "aws", false));
      assert.equal(error._tag, "MetadataStoreError");
      assert.equal(entries.size, 1);
    }
    assert.equal(yield* store.get("real", "aws.access.key.id"), "ordinary");
    yield* traps.add("real.aws", "github", true);
    // The trap uses a separate keychain service even for a dotted alias.
    yield* store.set("real", "aws.github.token", "ordinary-token");
    const fake = yield* store.get("real.aws", "github.token");
    assert.ok(fake.startsWith("ghp_"));
    assert.equal(
      (yield* Effect.flip(store.set("real", "token", fake)))._tag,
      "InvalidKeyError"
    );
    assert.equal(
      (yield* Effect.flip(store.remove("real.aws", "github.token")))._tag,
      "InvalidKeyError"
    );
    yield* store.remove("real", "aws.github.token");
    assert.equal(entries.size, 2);
    yield* traps.remove("real.aws");
    assert.equal(entries.size, 1);
    assert.equal(
      (yield* Effect.flip(traps.remove("real")))._tag,
      "InvalidKeyError"
    );
    assert.equal(entries.size, 1);
  }));

test("metadata-only browsing excludes decoys from diagnostics and does not trigger a read", () =>
  withTrapStore(function* checkBrowsing({ store, traps, deliveries }) {
    yield* traps.add("app.prod", "stripe", false);
    yield* traps.add("db.prod", "postgres", true);
    assert.deepEqual(yield* store.listContexts(), []);
    assert.deepEqual(yield* store.searchContexts("*"), []);
    assert.deepEqual(yield* store.listContexts("cli"), [
      { context: "db.prod", count: 1 },
    ]);
    assert.deepEqual(yield* store.searchContexts("*.prod", "cli"), [
      { context: "db.prod", count: 1 },
    ]);
    assert.equal(
      (yield* store.getMetadata("app.prod", "stripe.secret.key")).key,
      "stripe.secret.key"
    );
    assert.equal(
      (yield* Effect.flip(store.get("app.prod", "wrong")))._tag,
      "SecretNotFoundError"
    );
    assert.equal(
      deliveries.some(({ event }) => event.kind === "read"),
      false
    );
    assert.ok(
      (yield* store.get("app.prod", "stripe.secret.key")).startsWith("sk_live_")
    );
    assert.ok(
      (yield* store.get("db.prod", "database.url")).includes(".invalid:")
    );
  }));

test("AWS canary import keeps values out of SQLite and records every read even when notifications fail", () =>
  withTrapStore(function* checkImport({
    databasePath,
    store,
    traps,
    deliveries,
  }) {
    const data = {
      AWS_ACCESS_KEY_ID: `AKIA${"A".repeat(16)}`,
      AWS_SECRET_ACCESS_KEY: "b".repeat(40),
    };
    const invalid = yield* Effect.flip(
      traps.add(
        "canary",
        "aws",
        false,
        JSON.stringify({ ...data, extra: "private-string" })
      )
    );
    assert.equal(invalid.message.includes("private-string"), false);
    yield* traps.add("canary", "aws", false, JSON.stringify(data));
    const first = yield* store.get("canary", "aws.access.key.id", "sdk.get");
    const second = yield* store.get(
      "canary",
      "aws.secret.access.key",
      "sdk.loadAll"
    );
    assert.equal(first, data.AWS_ACCESS_KEY_ID);
    assert.equal(second, data.AWS_SECRET_ACCESS_KEY);
    assert.deepEqual(
      deliveries
        .filter(({ event }) => event.kind === "read")
        .map(({ notify }) => notify),
      [true, false]
    );
    const again = yield* store
      .get("canary", "aws.secret.access.key", "tui.reveal")
      .pipe(
        Effect.provideService(TrapAlerts, () =>
          Promise.reject(new Error("offline"))
        )
      );
    assert.equal(again, second);
    yield* traps.remove("canary");
    const logged = yield* traps.log();
    assert.deepEqual(
      logged.map((event) => event.operation),
      ["trap remove", "tui.reveal", "sdk.loadAll", "sdk.get", "trap add"]
    );
    for (const value of Object.values(data)) {
      assert.equal(readFileSync(databasePath).includes(value), false);
      assert.equal(JSON.stringify(deliveries).includes(value), false);
    }
  }));
