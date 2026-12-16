import { readFileSync } from "node:fs";

import { bold, icons, SecretStore, trapTemplates } from "@envsec/core";
import type { TrapTemplateName } from "@envsec/core";
import { Console, Effect } from "effect";
import { Argument, Command, Flag } from "effect/cli";

import { decodeContext, isJsonOutput } from "./root.js";

const name = Argument.String("name").pipe(
  Argument.withDescription("Decoy context name")
);

const add = Command.make(
  "add",
  {
    name,
    stdin: Flag.Boolean("stdin").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Read an AWS canary pair as JSON from stdin. Never use real credentials."
      )
    ),
    template: Flag.Literals("template", [...trapTemplates]).pipe(
      Flag.withDescription("Generate synthetic credentials for this service"),
      Flag.withDefault("aws" as TrapTemplateName)
    ),
    visible: Flag.Boolean("visible").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Include this context in ordinary CLI list and search results"
      )
    ),
  },
  (args) =>
    Effect.gen(function* addTrap() {
      const context = yield* decodeContext(args.name);
      if (args.stdin && process.stdin.isTTY) {
        return yield* Effect.fail(
          new Error("Pipe an AWS canary JSON object to stdin")
        );
      }
      const input = args.stdin
        ? yield* Effect.try({
            catch: () => new Error("Cannot read canary JSON from stdin"),
            try: () => readFileSync(0, "utf-8"),
          })
        : undefined;
      const { traps } = yield* SecretStore;
      const trap = yield* traps.add(
        context,
        args.template,
        args.visible,
        input
      );
      yield* Console.log(
        (yield* isJsonOutput)
          ? JSON.stringify(trap)
          : `${icons.success} Armed ${bold(context)} (${trap.template}, ${trap.visible ? "visible" : "hidden"})`
      );
    })
).pipe(Command.withDescription("Create an isolated, read-only decoy context"));

const list = Command.make("list", {}, () =>
  Effect.gen(function* listTraps() {
    const { traps } = yield* SecretStore;
    const rows = yield* traps.list();
    if (yield* isJsonOutput) {
      return yield* Console.log(JSON.stringify(rows));
    }
    if (rows.length === 0) {
      return yield* Console.log(`${icons.empty} No active traps.`);
    }
    for (const row of rows) {
      yield* Console.log(
        `${icons.folder} ${bold(row.context)}  ${row.template}  ${row.visible ? "visible" : "hidden"}`
      );
    }
  })
).pipe(
  Command.withDescription(
    "List active decoys and issue an administrative alert"
  )
);

const remove = Command.make("remove", { name }, (args) =>
  Effect.gen(function* removeTrap() {
    const context = yield* decodeContext(args.name);
    const { traps } = yield* SecretStore;
    yield* traps.remove(context);
    yield* Console.log(
      (yield* isJsonOutput)
        ? JSON.stringify({ context, removed: true })
        : `${icons.trash} Removed decoy ${bold(context)}`
    );
  })
).pipe(Command.withDescription("Retire one decoy and keep its event history"));

const log = Command.make("log", {}, () =>
  Effect.gen(function* trapLog() {
    const { traps } = yield* SecretStore;
    const events = yield* traps.log();
    if (yield* isJsonOutput) {
      return yield* Console.log(JSON.stringify(events));
    }
    if (events.length === 0) {
      return yield* Console.log(`${icons.empty} No trap events.`);
    }
    for (const event of events) {
      const target = [event.context, event.key].filter(Boolean).join("/");
      const origin = event.processes.join(` ${icons.arrow} `);
      const icon = event.kind === "read" ? icons.warning : icons.clock;
      yield* Console.log(
        `${icon} ${event.at}  ${bold(event.kind)}  ${event.operation}  ${target}\n  PID ${event.pid}  PPID ${event.ppid}  ${origin}\n  ${event.cwd}`
      );
    }
  })
).pipe(Command.withDescription("Show the last 500 local events, newest first"));

const status = (accepted: boolean) =>
  accepted ? "request accepted" : "unavailable";

const test = Command.make("test", {}, () =>
  Effect.gen(function* testTrap() {
    const { traps } = yield* SecretStore;
    const result = yield* traps.test();
    yield* Console.log(
      (yield* isJsonOutput)
        ? JSON.stringify(result)
        : `${icons.success} Test event recorded. Desktop: ${status(result.notification)}. System log: ${status(result.systemLog)}. Check envsec trap log.`
    );
  })
).pipe(
  Command.withDescription(
    "Check local alert delivery without reading any credentials"
  )
);

export const trapCommand = Command.make("trap", {}).pipe(
  Command.withDescription(
    "Manage local decoy contexts and inspect read alerts"
  ),
  Command.withSubcommands([add, list, remove, log, test])
);
