import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { crc32 } from "node:zlib";

import { Effect, Layer } from "effect";

import { scramble } from "../dist/domain/scramble.js";
import { generateTrap } from "../dist/domain/trap.js";
import {
  AlertChannels,
  DatabaseConfigFrom,
  KeychainAccess,
  KeychainError,
  SecretNotFoundError,
  SecretStore,
  SqliteMetadataStoreLive,
} from "../dist/index.js";

const entryKey = (service, account) => `${service}|${account}`;

const memoryKeychain = (entries) =>
  Layer.succeed(
    KeychainAccess,
    KeychainAccess.of({
      get: (service, account) =>
        entries.has(entryKey(service, account))
          ? Effect.succeed(entries.get(entryKey(service, account)))
          : Effect.fail(
              new SecretNotFoundError({
                context: service,
                key: account,
                message: "not found",
              })
            ),
      remove: (service, account) =>
        Effect.sync(() => {
          entries.delete(entryKey(service, account));
        }),
      set: (service, account, value) =>
        Effect.sync(() => {
          entries.set(entryKey(service, account), value);
        }),
    })
  );

/** Like a new envsec process: nothing is remembered between two calls. */
const makeSession = (databasePath, entries, sent) => (program) =>
  Effect.runPromise(
    Effect.gen(function* session() {
      return yield* program(yield* SecretStore);
    }).pipe(
      Effect.provide(
        SecretStore.layerNoDeps.pipe(
          Layer.provide(
            Layer.merge(
              memoryKeychain(entries),
              SqliteMetadataStoreLive.pipe(
                Layer.provide(DatabaseConfigFrom(databasePath))
              )
            )
          )
        )
      ),
      Effect.provideService(AlertChannels, {
        desktop: (event, mode) => {
          sent.push({ channel: "desktop", detail: mode, event });
          return Promise.resolve(true);
        },
        systemLog: (event) => {
          sent.push({ channel: "systemLog", event });
          return Promise.resolve(true);
        },
        webhook: (url, event) => {
          sent.push({ channel: "webhook", detail: url, event });
          return Promise.resolve(true);
        },
      })
    )
  );

const withTraps = async (run) => {
  const dir = mkdtempSync(path.join(tmpdir(), "envsec-traps-"));
  const databasePath = path.join(dir, "store.sqlite");
  const entries = new Map();
  const sent = [];
  try {
    await run({
      databasePath,
      entries,
      sent,
      session: makeSession(databasePath, entries, sent),
    });
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
};

const rows = (databasePath, sql) => {
  const db = new DatabaseSync(databasePath);
  try {
    return db.prepare(sql).all();
  } finally {
    db.close();
  }
};

const REAL = "app.prod";
const DECOY = "aws.prod-admin";
const ID = "aws.access.key.id";
const SECRET = "aws.secret.access.key";
const TAG = /^[0-9a-f]{64}$/u;

/** A real context with the same keys as the decoy. */
const addBoth = async (session) => {
  await session((store) =>
    Effect.gen(function* addReal() {
      yield* store.set(REAL, ID, "real-id");
      yield* store.set(REAL, SECRET, "real-secret");
    })
  );
  await session((store) => store.traps.add(DECOY, "aws"));
};

test("a decoy is stored and listed like a real context", () =>
  withTraps(async ({ databasePath, entries, sent, session }) => {
    await addBoth(session);

    assert.deepEqual(await session((store) => store.listContexts()), [
      { context: REAL, count: 2 },
      { context: DECOY, count: 2 },
    ]);
    const shape = (context) =>
      rows(databasePath, "SELECT * FROM secrets")
        .filter((row) => row.env === context)
        .map(({ key, type, expires_at, tag }) => ({
          expires_at,
          key,
          tag: TAG.test(tag),
          type,
        }));
    assert.deepEqual(shape(DECOY), shape(REAL));
    assert.equal(shape(DECOY)[0].tag, true);

    const services = (context) =>
      [...entries]
        .filter(([name]) => name.includes(context))
        .map(([name, value]) => [
          name.replace(context, "*"),
          value.startsWith("envsec:b64:"),
        ]);
    assert.deepEqual(services(DECOY), services(REAL));

    // Nothing else in the database or the alerts mentions the new decoy.
    assert.deepEqual(rows(databasePath, "SELECT * FROM alert_events"), []);
    assert.deepEqual(sent, []);
  }));

test("rows without a tag get one, so a missing tag cannot single out decoys", () =>
  withTraps(async ({ databasePath, session }) => {
    await addBoth(session);
    const db = new DatabaseSync(databasePath);
    // What an older envsec writes.
    db.exec("INSERT INTO secrets (env, key) VALUES ('old.app', 'token')");
    db.close();
    await session((store) => store.listContexts());
    const tags = rows(databasePath, "SELECT tag FROM secrets").map(
      (row) => row.tag
    );
    assert.equal(tags.length, 5);
    assert.ok(tags.every((tag) => TAG.test(tag)));
    assert.equal(new Set(tags).size, 5);
  }));

test("reading a decoy alerts, browsing and health checks do not", () =>
  withTraps(async ({ databasePath, sent, session }) => {
    await addBoth(session);
    await session((store) =>
      Effect.gen(function* browse() {
        yield* store.list(DECOY);
        yield* store.search(DECOY, "*");
        yield* store.getMetadata(DECOY, ID);
        assert.equal(yield* store.isStored(DECOY, ID), true);
        assert.equal(yield* store.get(REAL, ID), "real-id");
      })
    );
    assert.deepEqual(sent, []);

    const value = await session((store) => store.get(DECOY, ID, "get"));
    assert.match(value, /^AKIA/u);
    assert.deepEqual(
      sent.map(({ channel, detail }) => [channel, detail]),
      [
        ["desktop", "window"],
        ["systemLog", undefined],
      ]
    );
    const [event] = await session((store) => store.alerts.log());
    assert.equal(event.context, DECOY);
    assert.equal(event.key, ID);
    assert.equal(event.kind, "read");
    assert.equal(event.operation, "get");
    assert.equal(JSON.stringify(sent).includes(value), false);
    assert.equal(readFileSync(databasePath).includes(value), false);
  }));

test("reads close together share one notification, all are logged", () =>
  withTraps(async ({ sent, session }) => {
    await addBoth(session);
    await session((store) => store.get(DECOY, ID));
    // Another process: the limit must hold across processes.
    await session((store) => store.get(DECOY, SECRET));
    const count = (name) =>
      sent.filter(({ channel }) => channel === name).length;
    assert.equal(count("desktop"), 1);
    assert.equal(count("systemLog"), 2);
    const events = await session((store) => store.alerts.log());
    assert.equal(events.length, 2);
  }));

test("a decoy accepts every ordinary change, and each one alerts", () =>
  withTraps(async ({ sent, session }) => {
    await addBoth(session);
    const operations = () =>
      sent
        .filter(({ channel }) => channel === "systemLog")
        .map(({ event }) => event.operation);

    await session((store) => store.set(DECOY, ID, "replaced"));
    await session((store) => store.remove(DECOY, SECRET));
    assert.deepEqual(operations(), ["overwrite", "delete"]);
    // The replaced value is an ordinary one.
    assert.equal(await session((store) => store.get(DECOY, ID)), "replaced");
    await session((store) => store.set(DECOY, "other", "value"));
    await session((store) => store.saveCommand("deploy", "ls", DECOY));
    assert.deepEqual(operations(), ["overwrite", "delete"]);
  }));

test("a decoy copied elsewhere is still a decoy, with its own tag", () =>
  withTraps(async ({ databasePath, sent, session }) => {
    await addBoth(session);
    await session((store) =>
      Effect.gen(function* copy() {
        yield* store.set("copy.prod", ID, yield* store.get(DECOY, ID, "copy"));
      })
    );
    const tags = rows(
      databasePath,
      "SELECT tag FROM secrets WHERE key = 'aws.access.key.id'"
    ).map((row) => row.tag);
    assert.equal(new Set(tags).size, tags.length);
    sent.length = 0;
    await session((store) => store.get("copy.prod", ID));
    assert.equal(sent[0].event.context, "copy.prod");
  }));

test("trap rm needs the exact name of a decoy and alerts either way", () =>
  withTraps(async ({ entries, sent, session }) => {
    await addBoth(session);
    const desktop = () =>
      sent
        .filter(({ channel }) => channel === "desktop")
        .map(({ event }) => [event.kind, event.context]);

    for (const name of [REAL, "aws.prod"]) {
      // oxlint-disable-next-line no-await-in-loop -- one session at a time, like separate commands
      const error = await session((store) =>
        Effect.flip(store.traps.remove(name))
      );
      assert.equal(error.message, `"${name}" is not a decoy`);
    }
    assert.equal(entries.size, 4);
    await session((store) => store.traps.remove(DECOY));
    assert.equal(entries.size, 2);
    assert.deepEqual(desktop(), [
      ["miss", REAL],
      ["miss", "aws.prod"],
      ["change", DECOY],
    ]);
    assert.deepEqual(await session((store) => store.listContexts()), [
      { context: REAL, count: 2 },
    ]);
  }));

test("a decoy never takes the place of something in use", () =>
  withTraps(async ({ entries, session }) => {
    await session((store) =>
      Effect.gen(function* prepare() {
        yield* store.set(REAL, ID, "real-id");
        yield* store.saveCommand("deploy", "ls", "saved.app");
      })
    );
    // A secret stored through another database.
    entries.set(entryKey(`envsec.other.db.aws.access.key`, "id"), "theirs");
    for (const name of [REAL, "saved.app", "other.db"]) {
      // oxlint-disable-next-line no-await-in-loop -- one session at a time, like separate commands
      const error = await session((store) =>
        Effect.flip(store.traps.add(name, "aws"))
      );
      assert.equal(error._tag, "InvalidKeyError");
    }
    assert.equal(entries.size, 2);
    assert.equal(await session((store) => store.get(REAL, ID)), "real-id");
  }));

test("an imported canary keeps its values and rejects anything else", () =>
  withTraps(async ({ session }) => {
    const pair = {
      AWS_ACCESS_KEY_ID: `AKIA${"A".repeat(16)}`,
      AWS_SECRET_ACCESS_KEY: "b".repeat(40),
    };
    const error = await session((store) =>
      Effect.flip(
        store.traps.add(
          "canary",
          "aws",
          JSON.stringify({ ...pair, extra: "private-string" })
        )
      )
    );
    assert.equal(error.message.includes("private-string"), false);
    await session((store) =>
      store.traps.add("canary", "aws", JSON.stringify(pair))
    );
    assert.equal(
      await session((store) => store.get("canary", ID)),
      pair.AWS_ACCESS_KEY_ID
    );
  }));

test("a failing alert never changes what the reader gets", () =>
  withTraps(async ({ databasePath, session }) => {
    await addBoth(session);
    const db = new DatabaseSync(databasePath);
    db.exec(
      "CREATE TRIGGER broken BEFORE INSERT ON alert_events BEGIN SELECT RAISE(ABORT, 'broken'); END"
    );
    db.close();
    const value = await session((store) =>
      store.get(DECOY, ID).pipe(
        Effect.provideService(AlertChannels, {
          desktop: () => Promise.reject(new Error("no desktop")),
          systemLog: () => Promise.reject(new Error("no log")),
          webhook: () => Promise.reject(new Error("offline")),
        })
      )
    );
    assert.match(value, /^AKIA/u);
  }));

// ── Alert settings ──────────────────────────────────────────────────

const WEBHOOK = "https://hooks.example.com/services/private-path";

test("a settings change is announced on the channels it replaces", () =>
  withTraps(async ({ sent, session }) => {
    await session((store) => store.alerts.setWebhook(WEBHOOK));
    assert.deepEqual(
      sent.map(({ channel }) => channel),
      ["desktop", "systemLog"]
    );
    sent.length = 0;
    await session((store) => store.alerts.setWebhook(null));
    assert.ok(
      sent.some(
        ({ channel, detail, event }) =>
          channel === "webhook" &&
          detail === WEBHOOK &&
          event.kind === "settings"
      )
    );
    await session((store) => store.alerts.setDesktop("off"));
    sent.length = 0;
    const delivery = await session((store) => store.alerts.test());
    assert.deepEqual(delivery, {
      desktop: "off",
      systemLog: "sent",
      webhook: "off",
    });
  }));

test("the webhook must use https and its URL stays out of the database", () =>
  withTraps(async ({ databasePath, entries, session }) => {
    for (const url of ["http://example.com", "file:///etc/hosts", "nope"]) {
      // oxlint-disable-next-line no-await-in-loop -- one session at a time, like separate commands
      const error = await session((store) =>
        Effect.flip(store.alerts.setWebhook(url))
      );
      assert.equal(error._tag, "InvalidKeyError");
    }
    assert.equal(entries.size, 0);
    await session((store) => store.alerts.setWebhook(WEBHOOK));
    assert.equal(readFileSync(databasePath).includes("private-path"), false);
  }));

test("broken settings fall back to the local alerts", () =>
  withTraps(async ({ databasePath, entries, session }) => {
    entries.set(entryKey("envsec", "alerts"), "{broken");
    const loaded = await session((store) => store.alerts.load());
    assert.deepEqual(loaded, {
      readable: false,
      settings: { desktop: "window", scramble: false, webhook: null },
    });
    const locked = await Effect.runPromise(
      Effect.gen(function* lockedKeychain() {
        return yield* (yield* SecretStore).alerts.load();
      }).pipe(
        Effect.provide(
          SecretStore.layerNoDeps.pipe(
            Layer.provide(
              Layer.merge(
                Layer.succeed(KeychainAccess, {
                  get: () =>
                    Effect.fail(
                      new KeychainError({
                        command: "get",
                        message: "locked",
                        stderr: "",
                      })
                    ),
                  remove: () => Effect.void,
                  set: () => Effect.void,
                }),
                SqliteMetadataStoreLive.pipe(
                  Layer.provide(DatabaseConfigFrom(databasePath))
                )
              )
            )
          )
        )
      )
    );
    assert.equal(locked.readable, false);
  }));

// ── Formats and the real webhook call ───────────────────────────────

const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

test("synthetic credentials follow the format of the real ones", () => {
  for (let round = 0; round < 200; round += 1) {
    const aws = generateTrap("aws");
    assert.match(aws[ID], /^AKIA[A-Z2-7]{16}$/u);
    assert.match(aws[SECRET], /^[A-Za-z0-9/+]{40}$/u);

    const token = generateTrap("github")["github.token"];
    assert.match(token, /^ghp_[A-Za-z0-9]{36}$/u);
    let checksum = 0;
    for (const digit of token.slice(-6)) {
      checksum = checksum * 62 + BASE62.indexOf(digit);
    }
    assert.equal(checksum, crc32(token.slice(4, -6)));

    assert.match(
      generateTrap("stripe")["stripe.secret.key"],
      /^sk_live_51[A-Za-z0-9]{97}$/u
    );
    const url = new URL(generateTrap("postgres")["database.url"]);
    assert.ok(url.hostname.endsWith(".internal"));
  }
});

test("the webhook gets one line of text, without directory or processes", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", (url, init) => {
    calls.push({ init, url });
    return Promise.resolve(new Response("ok"));
  });
  const { webhook } = await Effect.runPromise(
    Effect.gen(function* realChannels() {
      return yield* AlertChannels;
    })
  );
  const event = {
    at: "2026-01-01T00:00:00.000Z",
    context: DECOY,
    cwd: "/private/place",
    key: ID,
    kind: "read",
    operation: "get",
    pid: 1,
    ppid: 1,
    processes: ["some-agent"],
  };
  assert.equal(await webhook(WEBHOOK, event), true);
  const [{ init, url }] = calls;
  assert.equal(url, WEBHOOK);
  assert.equal(init.redirect, "error");
  const body = JSON.parse(init.body);
  assert.deepEqual(Object.keys(body), ["text"]);
  assert.ok(body.text.includes(`A decoy was read: ${DECOY}/${ID} (get)`));
  assert.equal(body.text.includes("/private/place"), false);
  assert.equal(body.text.includes("some-agent"), false);

  t.mock.method(globalThis, "fetch", () =>
    Promise.reject(new Error("offline"))
  );
  assert.equal(await webhook(WEBHOOK, event), false);
});

// ── Scrambling ──────────────────────────────────────────────────────

const SEED = "0".repeat(64);

test("scrambled values keep the look of the real ones and nothing else", () => {
  const github = generateTrap("github")["github.token"];
  const samples = [
    [generateTrap("aws")[ID], /^AKIA[A-Z2-7]{16}$/u],
    [github, /^ghp_[A-Za-z0-9]{36}$/u],
    [generateTrap("stripe")["stripe.secret.key"], /^sk_live_[A-Za-z0-9]{99}$/u],
    ["0123456789abcdef0123456789abcdef", /^[0-9a-f]{32}$/u],
    ["550e8400-e29b-41d4-a716-446655440000", /^[0-9a-f]{8}(?:-[0-9a-f]+){4}$/u],
    ["3000", /^\d{4}$/u],
    ["pässwörd", /^[A-Za-z0-9]{8}$/u],
    [
      "postgresql://admin:p%40ss@db.example.com:5432/app?sslmode=require",
      /^postgresql:\/\/\w+:\w+@[a-z]+\.internal:5432\/\w+\?\w+=\w+$/u,
    ],
    ["http://localhost:3000/hook", /^http:\/\/localhost:3000\/\w+$/u],
    [
      "-----BEGIN PRIVATE KEY-----\nMIIEvQ==\n-----END PRIVATE KEY-----\n",
      /^-----BEGIN PRIVATE KEY-----\n\w{6}==\n-----END PRIVATE KEY-----\n$/u,
    ],
    ["$$$", /^.{3}$/u],
    ["---", /^\w{3}$/u],
    ["7", /^\d$/u],
  ];
  for (const [value, pattern] of samples) {
    const wrong = scramble(SEED, "a\nb", value);
    assert.notEqual(wrong, value);
    assert.match(wrong, pattern);
    assert.equal(scramble(SEED, "a\nb", value), wrong);
    assert.notEqual(
      scramble("1".repeat(64), "a\nb", `${value}aaaaaaaa`),
      wrong
    );
  }
  const json = JSON.parse(
    scramble(
      SEED,
      "a\nb",
      '{"type":"service_account","private_key_id":"abc123"}'
    )
  );
  assert.deepEqual(Object.keys(json), ["type", "private_key_id"]);
  assert.notEqual(json.private_key_id, "abc123");
});

test("the scrambled output does not depend on the real characters", () => {
  // Same shape, different value: if these differed, the output would leak.
  assert.equal(
    scramble(SEED, "a\nb", "abcXYZ123"),
    scramble(SEED, "a\nb", "qrsTUV789")
  );
});

test("reading a decoy scrambles real secrets only when asked to", () =>
  withTraps(async ({ entries, sent, session }) => {
    await addBoth(session);
    const readReal = () => session((store) => store.get(REAL, ID));

    await session((store) => store.get(DECOY, ID));
    assert.equal(await readReal(), "real-id");

    await session((store) => store.alerts.setScramble(true));
    assert.equal(await readReal(), "real-id");
    const stored = new Map(entries);
    const decoyValue = await session((store) => store.get(DECOY, ID));
    const wrong = await readReal();
    assert.notEqual(wrong, "real-id");
    assert.equal(await readReal(), wrong);
    assert.equal(await session((store) => store.get(DECOY, ID)), decoyValue);
    // Only what comes out changes, never what is stored.
    assert.deepEqual(entries, stored);
    assert.equal(sent.at(-1).event.scrambled, true);

    assert.equal(await session((store) => store.alerts.restore()), true);
    assert.equal(await readReal(), "real-id");
    assert.equal(await session((store) => store.alerts.restore()), false);
  }));

test("moving a secret while scrambled keeps the real value", () =>
  withTraps(async ({ session }) => {
    await addBoth(session);
    await session((store) => store.alerts.setScramble(true));
    await session((store) => store.get(DECOY, ID));
    await session((store) =>
      Effect.gen(function* move() {
        yield* store.set("moved.prod", ID, yield* store.get(REAL, ID, "move"));
        yield* store.remove(REAL, ID);
      })
    );
    await session((store) => store.alerts.restore());
    assert.equal(
      await session((store) => store.get("moved.prod", ID)),
      "real-id"
    );
  }));

test("settings stored before scrambling existed still load", () =>
  withTraps(async ({ entries, session }) => {
    entries.set(
      entryKey("envsec", "alerts"),
      JSON.stringify({ desktop: "banner", webhook: null })
    );
    assert.deepEqual(await session((store) => store.alerts.load()), {
      readable: true,
      settings: { desktop: "banner", scramble: false, webhook: null },
    });
  }));
