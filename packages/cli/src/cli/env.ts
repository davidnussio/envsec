import { SecretStore, stderrUi, toEnvName } from "@envsec/core";
import { Console, Effect } from "effect";
import { Command, Flag as Options } from "effect/cli";

import { formatExport, formatUnset } from "../shell-export.js";
import type { Shell } from "../shell-export.js";
import { readContextEnv, requireUniqueEnvNames } from "./inject-secrets.js";
import { requireContext } from "./root.js";

const shellOption = Options.Literals("shell", [
  "bash",
  "zsh",
  "fish",
  "powershell",
]).pipe(
  Options.withAlias("s"),
  Options.withDescription("Target shell syntax (default: bash)"),
  Options.withDefault("bash" as Shell)
);

const unsetOption = Options.Boolean("unset").pipe(
  Options.withAlias("u"),
  Options.withDescription("Output unset/remove commands instead of export"),
  Options.withDefault(false)
);

const noSecrets = (ctx: string): string =>
  `${stderrUi.icons.empty} No secrets found for context ${stderrUi.bold(`"${ctx}"`)}`;

export const envCommand = Command.make(
  "env",
  { shell: shellOption, unset: unsetOption },
  ({ shell, unset }) =>
    Effect.gen(function* envHandler() {
      const ctx = yield* requireContext;
      if (unset) {
        const secrets = yield* SecretStore.list(ctx);
        if (secrets.length === 0) {
          yield* Console.error(noSecrets(ctx));
        }
        const keys = secrets.map((item) => item.key);
        yield* requireUniqueEnvNames(ctx, keys);
        for (const key of keys) {
          yield* Console.log(formatUnset(toEnvName(key), shell));
        }
        return;
      }

      const { vars, skipped } = yield* readContextEnv(ctx, "env");
      if (vars.length === 0 && skipped.length === 0) {
        yield* Console.error(noSecrets(ctx));
        return;
      }

      for (const { name, value } of vars) {
        yield* Console.log(formatExport(name, value, shell));
      }

      if (skipped.length > 0) {
        yield* Console.error(
          `${stderrUi.icons.warning} Skipped ${stderrUi.badge(skipped.length, "secret")} no longer in keychain: ${skipped.join(", ")}`
        );
      }
    })
).pipe(
  Command.withDescription("Print shell export statements for the secrets")
);
