import type { DatabaseSync } from "node:sqlite";

import { Effect, Schema } from "effect";

import { AlertEvent } from "../domain/alert.js";
import type { AlertLogEntry } from "../domain/alert.js";
import { MetadataStoreError } from "../errors.js";
import type { AlertRepository } from "../services/metadata-store.js";

const MAX_EVENTS = 500;

/**
 * Add the event log and the `tag` column (see `trapTag`). Rows written before
 * the column existed, or later by an older envsec, get a random tag: a missing
 * one would mark them as ordinary and single out the decoys.
 */
export const initAlerts = (db: DatabaseSync): void => {
  db.exec(
    "CREATE TABLE IF NOT EXISTS alert_events (id INTEGER PRIMARY KEY, at TEXT NOT NULL, context TEXT, notified INTEGER NOT NULL, event TEXT NOT NULL)"
  );
  db.exec(
    "CREATE TABLE IF NOT EXISTS scrambling (id INTEGER PRIMARY KEY CHECK (id = 1), since TEXT NOT NULL, seed TEXT NOT NULL)"
  );
  const hasTag = db
    .prepare("PRAGMA table_info(secrets)")
    .all()
    .some((column) => column.name === "tag");
  if (!hasTag) {
    db.exec("ALTER TABLE secrets ADD COLUMN tag TEXT DEFAULT NULL");
  }
  // Look before updating: an UPDATE takes the write lock even with no match.
  if (db.prepare("SELECT 1 FROM secrets WHERE tag IS NULL LIMIT 1").get()) {
    db.exec(
      "UPDATE secrets SET tag = lower(hex(randomblob(32))) WHERE tag IS NULL"
    );
  }
};

const decodeScrambling = Schema.decodeUnknownSync(
  Schema.Struct({ seed: Schema.String, since: Schema.String })
);
const decodeEvent = Schema.decodeUnknownSync(Schema.fromJsonString(AlertEvent));

const query = <A>(operation: string, run: () => A) =>
  Effect.try({
    catch: (cause) =>
      new MetadataStoreError({
        cause,
        message: `Failed to ${operation}: ${cause}`,
        operation,
      }),
    try: run,
  });

export const sqliteAlerts = (db: DatabaseSync): AlertRepository => ({
  log: () =>
    query("list alert events", () =>
      db
        .prepare("SELECT event FROM alert_events ORDER BY id DESC")
        .all()
        .map((row) => decodeEvent(row.event))
    ),
  record: (event: AlertLogEntry, quietSince: string | null) =>
    query("record alert event", () => {
      const recent =
        quietSince !== null &&
        db
          .prepare(
            "SELECT 1 FROM alert_events WHERE context IS ? AND notified = 1 AND at > ? LIMIT 1"
          )
          .get(event.context, quietSince) !== undefined;
      const { lastInsertRowid } = db
        .prepare(
          "INSERT INTO alert_events (at, context, notified, event) VALUES (?, ?, ?, ?)"
        )
        .run(event.at, event.context, recent ? 0 : 1, JSON.stringify(event));
      db.prepare("DELETE FROM alert_events WHERE id <= ?").run(
        Number(lastInsertRowid) - MAX_EVENTS
      );
      return { notify: !recent };
    }),
  scrambling: () =>
    query("read scrambling state", () => {
      const row = db.prepare("SELECT since, seed FROM scrambling").get();
      return row ? decodeScrambling(row) : null;
    }),
  startScrambling: ({ seed, since }) =>
    query("start scrambling", () => {
      db.prepare(
        "INSERT OR IGNORE INTO scrambling (id, since, seed) VALUES (1, ?, ?)"
      ).run(since, seed);
    }),
  stopScrambling: () =>
    query("stop scrambling", () => {
      db.exec("DELETE FROM scrambling");
    }),
  tag: (context: string, key: string) =>
    query("read secret tag", () => {
      const tag = db
        .prepare("SELECT tag FROM secrets WHERE env = ? AND key = ?")
        .get(context, key)?.tag;
      return typeof tag === "string" ? tag : null;
    }),
});
