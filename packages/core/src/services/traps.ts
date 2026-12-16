import { randomUUID } from "node:crypto";

import { Effect, Schema } from "effect";

import { ContextName } from "../domain/context-name.js";
import {
  decodeAwsCanary,
  fingerprint,
  generateTrap,
  TrapEvent,
} from "../domain/trap.js";
import type {
  ReadOperation,
  Trap,
  TrapLogEntry,
  TrapTemplateName,
} from "../domain/trap.js";
import { InvalidKeyError, MetadataStoreError } from "../errors.js";
import type { KeychainAccess } from "./keychain-access.js";
import type { TrapRepository } from "./metadata-store.js";
import { deliverTrapAlert, trapOrigin } from "./trap-alerts.js";

const SERVICE = "envsec-traps";
const NOTIFICATION_INTERVAL = 5000;
const decodeValues = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String))
);

const invalid = (key: string, message: string) =>
  new InvalidKeyError({ key, message });
const readError = () =>
  new MetadataStoreError({
    message: "Cannot read the decoy credential",
    operation: "read trap",
  });

// Older or custom metadata adapters may only implement regular secrets.
const unsupported = () =>
  Effect.fail(
    new MetadataStoreError({
      message: "This metadata store does not support decoy contexts",
      operation: "trap",
    })
  );
const noTraps: TrapRepository = {
  add: unsupported,
  containsFingerprint: () => Effect.succeed(false),
  find: () => Effect.succeed(null),
  list: unsupported,
  log: unsupported,
  record: unsupported,
  remove: unsupported,
};

export const makeTraps = (
  keychain: KeychainAccess["Service"],
  repo: TrapRepository = noTraps
) => {
  let lastNotice: { context: string | null; at: number } | undefined;
  const report = Effect.fn("Traps.report")(function* report(
    kind: TrapLogEntry["kind"],
    operation: TrapLogEntry["operation"],
    context: string | null = null,
    key: string | null = null
  ) {
    const now = Date.now();
    const notify =
      kind !== "read" ||
      lastNotice?.context !== context ||
      now - lastNotice.at >= NOTIFICATION_INTERVAL;
    if (kind === "read" && notify) {
      lastNotice = { at: now, context };
    }
    const event = yield* Schema.decodeUnknownEffect(TrapEvent)({
      at: new Date(now).toISOString(),
      context,
      key,
      kind,
      operation,
      ...(yield* Effect.promise(trapOrigin)),
    }).pipe(Effect.mapError(readError));
    // Try both channels even if the local database has become unwritable.
    const saved = yield* Effect.result(repo.record(event));
    const delivery = yield* deliverTrapAlert(event, notify);
    yield* Effect.fromResult(saved);
    return { event, ...delivery };
  });

  const add = Effect.fn("Traps.add")(function* add(
    name: string,
    template: TrapTemplateName,
    visible: boolean,
    input?: string
  ) {
    const context = yield* Schema.decodeEffect(ContextName)(name);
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
    const trap = { context, id: randomUUID(), template, visible };
    // A random account in a separate service cannot overwrite a user's secret
    // even when two independent --db files contain the same context name.
    const fingerprints = Object.fromEntries(
      Object.entries(values).map(([key, value]) => [key, fingerprint(value)])
    );
    const payload = Buffer.from(JSON.stringify(values)).toString("base64");
    yield* Effect.uninterruptible(
      keychain.set(SERVICE, trap.id, payload).pipe(
        Effect.andThen(repo.add(trap, fingerprints)),
        Effect.tapErrorTag("MetadataStoreError", () =>
          keychain.remove(SERVICE, trap.id).pipe(Effect.ignore)
        )
      )
    );
    yield* report("admin", "trap add", context);
    return { context, template, visible };
  });

  const read = Effect.fn("Traps.read")(function* read(
    trap: Trap,
    key: string,
    operation: ReadOperation
  ) {
    const payload = yield* keychain.get(SERVICE, trap.id);
    const value = yield* Effect.try({
      catch: readError,
      try: () =>
        decodeValues(Buffer.from(payload, "base64").toString("utf-8"))[key],
    });
    if (
      typeof value !== "string" ||
      !(yield* repo.containsFingerprint(fingerprint(value)))
    ) {
      return yield* readError();
    }
    yield* report("read", operation, trap.context, key);
    return value;
  });

  const remove = Effect.fn("Traps.remove")(function* remove(context: string) {
    const trap = yield* repo.find(context);
    if (!trap) {
      return yield* invalid(context, "No trap with this name");
    }
    yield* report("admin", "trap remove", context);
    const exists = yield* keychain.get(SERVICE, trap.id).pipe(
      Effect.as(true),
      Effect.catchTag("SecretNotFoundError", () => Effect.succeed(false))
    );
    yield* Effect.uninterruptible(
      (exists ? keychain.remove(SERVICE, trap.id) : Effect.void).pipe(
        Effect.andThen(repo.remove(trap))
      )
    );
  });

  const list = Effect.fn("Traps.list")(function* list() {
    yield* report("admin", "trap list");
    return (yield* repo.list()).map(({ context, template, visible }) => ({
      context,
      template,
      visible,
    }));
  });

  const guardWrite = Effect.fn("Traps.guardWrite")(function* guardWrite(
    context: string,
    key: string,
    value?: string
  ) {
    if (yield* repo.find(context)) {
      return yield* invalid(
        key,
        "Decoy contexts are read-only. Use envsec trap remove to retire one."
      );
    }
    if (
      value !== undefined &&
      (yield* repo.containsFingerprint(fingerprint(value)))
    ) {
      return yield* invalid(
        key,
        "Cannot store an active decoy value in a real context"
      );
    }
  });

  return {
    add,
    find: repo.find,
    guardWrite,
    list,
    log: repo.log,
    read,
    remove,
    test: () => report("test", "trap test"),
  };
};
