import { bold, dim, icons, SecretStore } from "@envsec/core";
import { Console, Effect, Option } from "effect";
import { Argument as Args, Command } from "effect/cli";

import { allContextsFlag, isJsonOutput, optionalContext } from "./root.js";

const patternArg = Args.String("pattern");

export const searchCommand = Command.make(
  "search",
  { all: allContextsFlag, pattern: patternArg },
  ({ all, pattern }) =>
    Effect.gen(function* searchHandler() {
      const context = yield* optionalContext;
      const jsonMode = yield* isJsonOutput;

      if (Option.isNone(context)) {
        const results = yield* SecretStore.searchContexts(
          pattern,
          all ? "all" : "cli"
        );

        if (jsonMode) {
          yield* Console.log(JSON.stringify(results));
          return;
        }

        if (results.length === 0) {
          yield* Console.log(`${icons.empty} No contexts found.`);
          return;
        }

        for (const item of results) {
          yield* Console.log(
            `${icons.folder} ${bold(item.context)}  ${dim(`(${item.count} secrets)`)}`
          );
        }
        return;
      }

      const results = yield* SecretStore.search(context.value, pattern);

      if (jsonMode) {
        yield* Console.log(JSON.stringify(results));
        return;
      }

      if (results.length === 0) {
        yield* Console.log(`${icons.search} No secrets found.`);
        return;
      }

      for (const item of results) {
        yield* Console.log(`${icons.key} ${item.key}`);
      }
    })
).pipe(
  Command.withDescription("Search secrets or contexts with a glob pattern")
);
