import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { Duration, Effect, Schema } from "effect";

import {
  ContextName,
  DatabaseConfigFrom,
  expiresAtFromNow,
  findEnvNameCollisions,
  parseDuration,
  parseSecretKey,
  SecretStore,
  toEnvName,
} from "../dist/index.js";

const EXPIRY_FORMAT = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/u;

test("accepts valid context names and rejects unsafe names", () => {
  const decodeContextName = Schema.decodeUnknownSync(ContextName);

  assert.equal(decodeContextName("myapp.dev"), "myapp.dev");
  assert.throws(() => decodeContextName("../secrets"));
});

test("parses dotted secret keys into service and account names", async () => {
  const parsed = await Effect.runPromise(
    parseSecretKey("database.primary.password", "myapp.dev")
  );

  assert.deepEqual(parsed, {
    account: "password",
    service: "envsec.myapp.dev.database.primary",
  });
});

test("rejects invalid secret key segments with a typed error", async () => {
  const error = await Effect.runPromise(
    Effect.flip(parseSecretKey("database.$password", "myapp.dev"))
  );

  assert.equal(error._tag, "InvalidKeyError");
});

test("parses combined durations", async () => {
  const duration = await Effect.runPromise(parseDuration("1d12h"));

  assert.equal(Duration.toMillis(duration), 129_600_000);
});

test("rejects durations too large to become an expiry date", async () => {
  const errors = await Promise.all(
    ["99999999999999y", "1001y", `${"9".repeat(400)}m`].map((input) =>
      Effect.runPromise(Effect.flip(parseDuration(input)))
    )
  );

  for (const error of errors) {
    assert.equal(error._tag, "InvalidDurationError");
  }
  const max = await Effect.runPromise(parseDuration("1000y"));
  assert.match(expiresAtFromNow(max), EXPIRY_FORMAT);
});

test("uses the database path supplied to the SecretStore layer", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "envsec-effect-4-"));
  const databasePath = path.join(directory, "custom.sqlite");

  try {
    const layer = SecretStore.layer(DatabaseConfigFrom(databasePath));
    await Effect.runPromise(
      Effect.scoped(
        SecretStore.saveCommand("test", "echo ok", "test.context").pipe(
          Effect.provide(layer)
        )
      )
    );

    assert.equal(existsSync(databasePath), true);
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});

test("maps secret keys to names a shell accepts", () => {
  assert.equal(toEnvName("api.token"), "API_TOKEN");
  assert.equal(toEnvName("api-key"), "API_KEY");
  assert.equal(toEnvName("db.connection_string"), "DB_CONNECTION_STRING");
  assert.equal(toEnvName("1pw.token"), "_1PW_TOKEN");
  assert.equal(toEnvName("ALREADY_UPPER"), "ALREADY_UPPER");
});

test("reports the keys that share an environment variable name", () => {
  assert.deepEqual(findEnvNameCollisions(["api.token", "db.password"]), []);
  assert.deepEqual(
    findEnvNameCollisions([
      "api-key",
      "db.url",
      "api.key",
      "api_key",
      "DB_URL",
    ]),
    [
      { keys: ["api-key", "api.key", "api_key"], name: "API_KEY" },
      { keys: ["db.url", "DB_URL"], name: "DB_URL" },
    ]
  );
});
