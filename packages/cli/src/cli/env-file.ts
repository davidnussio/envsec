import path from "node:path";

import {
  badge,
  bold,
  FileAccessError,
  icons,
  SecretStore,
  toEnvName,
  writePrivateFile,
} from "@envsec/core";
import { Console, Effect, Option } from "effect";
import { Command, Flag as Options } from "effect/cli";

import { formatDotenvLine } from "../dotenv.js";
import { readContextSecrets, requireUniqueEnvNames } from "./inject-secrets.js";
import { requireContext } from "./root.js";

type OutputFormat = "dotenv" | "json";

const DEFAULT_OUTPUT: Record<OutputFormat, string> = {
  dotenv: ".env",
  json: "secrets.json",
};

const outputOption = Options.String("output").pipe(
  Options.withAlias("o"),
  Options.withDescription(
    "Output file path (default: .env, or secrets.json with --format json)"
  ),
  Options.optional
);

const formatOption = Options.Literals("format", ["dotenv", "json"]).pipe(
  Options.withDescription(
    "Output format (default: dotenv). json keeps the keys as they are, so `load` reads it back exactly"
  ),
  Options.withDefault("dotenv" as OutputFormat)
);

/** `{ "key": "value" }` with the keys as stored: what `envsec load` reads. */
const formatJson = (
  entries: readonly { readonly key: string; readonly value: string }[]
): string =>
  `${JSON.stringify(Object.fromEntries(entries.map((e) => [e.key, e.value])), null, 2)}\n`;

export const envFileCommand = Command.make(
  "env-file",
  { output: outputOption, format: formatOption },
  ({ output: outputFlag, format }) =>
    Effect.gen(function* envFileHandler() {
      const ctx = yield* requireContext;
      const output = Option.getOrElse(outputFlag, () => DEFAULT_OUTPUT[format]);

      const { entries, skipped } = yield* readContextSecrets(ctx, "env-file");

      if (entries.length === 0 && skipped.length === 0) {
        yield* Console.log(
          `${icons.empty} No secrets found for context ${bold(`"${ctx}"`)}`
        );
        return;
      }

      // Dotenv names are derived from the keys and must not collide.
      if (format === "dotenv") {
        yield* requireUniqueEnvNames(ctx, [
          ...entries.map((entry) => entry.key),
          ...skipped,
        ]);
      }
      const content =
        format === "json"
          ? formatJson(entries)
          : `${entries.map((e) => formatDotenvLine(toEnvName(e.key), e.value)).join("\n")}\n`;

      if (skipped.length > 0) {
        yield* Console.log(
          `${icons.warning} Skipped ${badge(skipped.length, "secret")} no longer in keychain: ${skipped.join(", ")}`
        );
      }

      yield* Effect.try({
        catch: (error) =>
          new FileAccessError({
            cause: error,
            message: `Failed to write env file: ${error}`,
            path: output,
          }),
        try: () => writePrivateFile(output, content),
      });

      const absolutePath = path.resolve(output);
      yield* SecretStore.trackEnvFileExport(ctx, absolutePath);

      yield* Console.log(
        `${icons.file} Written ${badge(entries.length, "secret")} to ${bold(output)}`
      );
    })
).pipe(
  Command.withDescription(
    "Write the secrets of a context to a .env or JSON file"
  )
);
