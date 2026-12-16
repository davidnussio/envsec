import {
  bold,
  ContextName,
  dim,
  icons,
  SecretStore,
  stderrUi,
} from "@envsec/core";
import { Console, Effect, Option, Schema } from "effect";
import { Argument as Args, Command, Flag as Options } from "effect/cli";

import { executeCommand } from "./execute-command.js";
import { fetchContextSecrets } from "./inject-secrets.js";
import { resolveCommand } from "./resolve-command.js";
import { explicitContext } from "./root.js";

// --- cmd run <name> ---

const cmdRunName = Args.String("name").pipe(
  Args.withDescription("Name of the saved command to execute")
);

const cmdRunQuiet = Options.Boolean("quiet").pipe(
  Options.withAlias("q"),
  Options.withDescription(
    "Suppress informational output, print only command output"
  ),
  Options.withDefault(false)
);

const cmdRunInject = Options.Boolean("inject").pipe(
  Options.withAlias("i"),
  Options.withDescription(
    "Inject all context secrets as environment variables (KEY.NAME → KEY_NAME)"
  ),
  Options.withDefault(false)
);

const cmdRunCommand = Command.make(
  "run",
  // oxlint-disable-next-line sort-keys -- key order sets the argument/flag order in --help
  {
    name: cmdRunName,
    quiet: cmdRunQuiet,
    inject: cmdRunInject,
  },
  ({ name, quiet, inject }) =>
    Effect.gen(function* cmdRunHandler() {
      const saved = yield* SecretStore.getCommand(name);
      // An explicit --context wins over the saved one. ENVSEC_CONTEXT does
      // not: inside `envsec shell` it is always set, and a command saved for
      // one context must not silently run against another.
      const override = yield* explicitContext;
      const ctx = Option.isSome(override)
        ? override.value
        : yield* Schema.decodeEffect(ContextName)(saved.context);

      if (!quiet && ctx !== saved.context) {
        yield* Console.error(
          `${stderrUi.icons.warning} Running ${stderrUi.bold(`"${name}"`)} in context ${stderrUi.bold(`"${ctx}"`)} (saved: ${stderrUi.dim(`"${saved.context}"`)})`
        );
      }

      const resolved = yield* resolveCommand(saved.command, ctx, {
        operation: "cmd run",
        quiet,
      });

      const injectedEnv = inject
        ? yield* fetchContextSecrets(ctx, "cmd run")
        : ({} as Record<string, string>);

      yield* executeCommand(resolved, injectedEnv);
    })
).pipe(
  Command.withDescription(
    "Run a saved command in the context it was saved with, or in the one given explicitly with -c. ENVSEC_CONTEXT is ignored."
  ),
  Command.withShortDescription("Run a saved command")
);

// --- cmd search <pattern> ---

const cmdSearchPattern = Args.String("pattern").pipe(
  Args.withDescription("Search pattern")
);

const cmdSearchName = Options.Boolean("name").pipe(
  Options.withAlias("n"),
  Options.withDescription("Search only in command names"),
  Options.withDefault(false)
);

const cmdSearchCommand = Options.Boolean("command").pipe(
  Options.withAlias("m"),
  Options.withDescription("Search only in command strings"),
  Options.withDefault(false)
);

const cmdSearchCommandDef = Command.make(
  "search",
  // oxlint-disable-next-line sort-keys -- key order sets the argument/flag order in --help
  {
    pattern: cmdSearchPattern,
    nameOnly: cmdSearchName,
    commandOnly: cmdSearchCommand,
  },
  ({ pattern, nameOnly, commandOnly }) =>
    Effect.gen(function* cmdSearchHandler() {
      let field: "name" | "command" | "all";
      if (nameOnly) {
        field = "name";
      } else if (commandOnly) {
        field = "command";
      } else {
        field = "all";
      }
      const results = yield* SecretStore.searchCommands(pattern, field);

      if (results.length === 0) {
        yield* Console.log(`${icons.search} No commands found.`);
        return;
      }

      for (const item of results) {
        yield* Console.log(
          `${icons.bolt} ${bold(item.name)}  ${icons.arrow}  ${item.command}  ${dim(`(ctx: ${item.context})`)}`
        );
      }
    })
).pipe(Command.withDescription("Search saved commands"));

// --- cmd list ---

const cmdListCommand = Command.make("list", {}, () =>
  Effect.gen(function* cmdListHandler() {
    const results = yield* SecretStore.listCommands();

    if (results.length === 0) {
      yield* Console.log(`${icons.empty} No saved commands.`);
      return;
    }

    for (const item of results) {
      yield* Console.log(
        `${icons.bolt} ${bold(item.name)}  ${icons.arrow}  ${item.command}  ${dim(`(ctx: ${item.context})`)}`
      );
    }
  })
).pipe(Command.withDescription("List saved commands"));

// --- cmd delete <name> ---

const cmdDeleteName = Args.String("name").pipe(
  Args.withDescription("Name of the command to delete")
);

const cmdDeleteCommand = Command.make(
  "delete",
  { name: cmdDeleteName },
  ({ name }) =>
    Effect.gen(function* cmdDeleteHandler() {
      yield* SecretStore.removeCommand(name);
      yield* Console.log(`${icons.trash} Command ${bold(`"${name}"`)} removed`);
    })
).pipe(Command.withDescription("Delete a saved command"));

// --- cmd (parent) ---

export const cmdCommand = Command.make("cmd", {}).pipe(
  Command.withDescription("Manage saved commands"),
  Command.withSubcommands([
    cmdRunCommand,
    cmdSearchCommandDef,
    cmdListCommand,
    cmdDeleteCommand,
  ])
);
