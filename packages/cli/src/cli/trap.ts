import { readFileSync } from "node:fs";

import { bold, dim, icons, SecretStore, trapTemplates } from "@envsec/core";
import type { TrapTemplateName } from "@envsec/core";
import { Console, Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";

import { readLine } from "./prompt.js";
import { decodeContext, isJsonOutput } from "./root.js";

const nameArg = Argument.String("name").pipe(
  Argument.withDescription(
    "Decoy context name (omit to be asked, which keeps it out of the shell history)"
  ),
  Argument.optional
);

const resolveName = Effect.fn("resolveName")(function* resolveName(
  name: Option.Option<string>
) {
  return yield* decodeContext(
    Option.isSome(name)
      ? name.value
      : yield* readLine(`${icons.folder} Decoy context name: `)
  );
});

const readCanary = Effect.fn("readCanary")(function* readCanary(
  name: Option.Option<string>
) {
  if (Option.isNone(name)) {
    return yield* Effect.fail(
      new Error("Pass the decoy name as an argument when using --stdin")
    );
  }
  if (process.stdin.isTTY) {
    return yield* Effect.fail(
      new Error("Pipe an AWS canary JSON object to stdin")
    );
  }
  return yield* Effect.try({
    catch: () => new Error("Cannot read canary JSON from stdin"),
    try: () => readFileSync(0, "utf-8"),
  });
});

const addCommand = Command.make(
  "add",
  // oxlint-disable-next-line sort-keys -- key order sets the argument/flag order in --help
  {
    name: nameArg,
    template: Flag.Literals("template", [...trapTemplates]).pipe(
      Flag.withDescription("Kind of synthetic credentials to generate"),
      Flag.withDefault("aws" as TrapTemplateName)
    ),
    stdin: Flag.Boolean("stdin").pipe(
      Flag.withDescription(
        "Read an AWS canary pair as JSON from stdin. Never use real credentials."
      ),
      Flag.withDefault(false)
    ),
  },
  ({ name, stdin, template }) =>
    Effect.gen(function* addTrap() {
      const input = stdin ? yield* readCanary(name) : undefined;
      const context = yield* resolveName(name);
      const { traps } = yield* SecretStore;
      const trap = yield* traps.add(context, template, input);
      if (yield* isJsonOutput) {
        yield* Console.log(JSON.stringify(trap));
        return;
      }
      yield* Console.log(
        `${icons.success} Decoy ${bold(`"${context}"`)} is armed: ${trap.keys.join(", ")}\n${dim("  It looks like any other context, also to you. envsec will not tell you it is a decoy, so write the name down.")}`
      );
    })
).pipe(
  Command.withDescription(
    "Create a decoy context that raises an alert when it is read"
  )
);

const rmCommand = Command.make("rm", { name: nameArg }, ({ name }) =>
  Effect.gen(function* removeTrap() {
    const context = yield* resolveName(name);
    const { traps } = yield* SecretStore;
    const result = yield* traps.remove(context);
    yield* Console.log(
      (yield* isJsonOutput)
        ? JSON.stringify(result)
        : `${icons.trash} Decoy ${bold(`"${context}"`)} removed`
    );
  })
).pipe(
  Command.withDescription(
    "Remove a decoy by its exact name. Raises an alert, also when the name is wrong"
  )
);

export const trapCommand = Command.make("trap").pipe(
  Command.withDescription("Create and remove decoy contexts"),
  Command.withSubcommands([addCommand, rmCommand])
);
