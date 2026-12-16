import type { DatabaseSync } from "node:sqlite";

import { Effect, Schema } from "effect";

import { TrapEvent, TrapRecord } from "../domain/trap.js";
import type { Trap, TrapLogEntry } from "../domain/trap.js";
import { MetadataStoreError } from "../errors.js";

const MAX_EVENTS = 500;

export const initTraps = (db: DatabaseSync) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS traps (
      context TEXT PRIMARY KEY, id TEXT UNIQUE NOT NULL, template TEXT NOT NULL,
      visible INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS trap_keys (
      env TEXT NOT NULL, key TEXT NOT NULL, fingerprint TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (env, key)
    );
    CREATE INDEX IF NOT EXISTS idx_trap_fingerprint ON trap_keys(fingerprint);
    CREATE TABLE IF NOT EXISTS trap_events (id INTEGER PRIMARY KEY, event TEXT NOT NULL);
    CREATE TEMP VIEW context_keys AS
      SELECT env, key, created_at, updated_at, expires_at FROM secrets
      UNION ALL
      SELECT env, key, created_at, created_at, NULL FROM trap_keys;
    CREATE TEMP TRIGGER guard_trap BEFORE INSERT ON secrets
      WHEN EXISTS(SELECT 1 FROM traps WHERE context = NEW.env)
      BEGIN SELECT RAISE(ABORT, 'Cannot write into a decoy context'); END;
  `);
};

const decodeTrap = Schema.decodeUnknownSync(
  Schema.Struct({
    ...TrapRecord.fields,
    visible: Schema.BooleanFromBit,
  })
);
const decodeEvent = Schema.decodeUnknownSync(Schema.fromJsonString(TrapEvent));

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

export const sqliteTraps = (db: DatabaseSync) => {
  const atomic = (run: () => void) => {
    db.exec("SAVEPOINT trap_change");
    try {
      run();
      db.exec("RELEASE trap_change");
    } catch (error) {
      db.exec("ROLLBACK TO trap_change; RELEASE trap_change");
      throw error;
    }
  };

  return {
    add: (trap: Trap, fingerprints: Record<string, string>) =>
      query("add trap", () =>
        atomic(() => {
          const { context, id, template, visible } = trap;
          const result = db
            .prepare(`INSERT OR IGNORE INTO traps(context,id,template,visible)
        SELECT ?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM secrets WHERE env = ?)
          AND NOT EXISTS(SELECT 1 FROM commands WHERE context = ?)`)
            .run(context, id, template, Number(visible), context, context);
          if (!Number(result.changes)) {
            throw new Error("Context already in use. Choose an unused name.");
          }
          const insert = db.prepare(
            "INSERT INTO trap_keys(env,key,fingerprint) VALUES(?,?,?)"
          );
          for (const [key, digest] of Object.entries(fingerprints)) {
            insert.run(context, key, digest);
          }
        })
      ),
    containsFingerprint: (digest: string) =>
      query(
        "check trap value",
        () =>
          db
            .prepare("SELECT 1 FROM trap_keys WHERE fingerprint = ?")
            .get(digest) !== undefined
      ),
    find: (context: string) =>
      query("check trap context", () => {
        const row = db
          .prepare("SELECT * FROM traps WHERE context = ?")
          .get(context);
        return row ? decodeTrap(row) : null;
      }),
    list: () =>
      query("list traps", () =>
        db
          .prepare("SELECT * FROM traps ORDER BY context")
          .all()
          .map((row) => decodeTrap(row))
      ),
    log: () =>
      query("list trap events", () =>
        db
          .prepare("SELECT event FROM trap_events ORDER BY id DESC")
          .all()
          .map((row) => decodeEvent(row.event))
      ),
    record: (event: TrapLogEntry) =>
      query("record trap event", () =>
        atomic(() => {
          const { lastInsertRowid } = db
            .prepare("INSERT INTO trap_events(event) VALUES(?)")
            .run(JSON.stringify(event));
          db.prepare("DELETE FROM trap_events WHERE id <= ?").run(
            Number(lastInsertRowid) - MAX_EVENTS
          );
        })
      ),
    remove: ({ context, id }: Trap) =>
      query("remove trap", () =>
        atomic(() => {
          const result = db
            .prepare("DELETE FROM traps WHERE context = ? AND id = ?")
            .run(context, id);
          if (!Number(result.changes)) {
            throw new Error("Trap no longer exists");
          }
          db.prepare("DELETE FROM trap_keys WHERE env = ?").run(context);
        })
      ),
  };
};
