import { readFileSync } from "node:fs";

import {
  bold,
  FileAccessError,
  icons,
  InvalidKeyError,
  parseSecretKey,
  SecretStore,
} from "@envsec/core";
import { Console, Effect } from "effect";
import { Command, Flag as Options } from "effect/cli";

import { parseDotenv, toSecretKey } from "../dotenv.js";
import { looksLikeJson, parseJsonSecrets } from "../json-secrets.js";
import { requireContext } from "./root.js";

type InputFormat = "auto" | "dotenv" | "json";

const STDIN = "-";
const STDIN_FILE_DESCRIPTOR = 0;

const inputOption = Options.String("input").pipe(
  Options.withAlias("i"),
  Options.withDescription(
    "Input file path, or - to read from stdin (default: .env)"
  ),
  Options.withDefault(".env")
);

const formatOption = Options.Literals("format", [
  "auto",
  "dotenv",
  "json",
]).pipe(
  Options.withDescription(
    'Input format (default: auto — JSON when the content starts with "{", dotenv otherwise)'
  ),
  Options.withDefault("auto" as InputFormat)
);

const forceOption = Options.Boolean("force").pipe(
  Options.withAlias("f"),
  Options.withDescription("Overwrite existing secrets without prompting"),
  Options.withDefault(false)
);

const batchOption = Options.Boolean("batch").pipe(
  Options.withAlias("b"),
  Options.withDescription(
    "No longer needed: imports are always written as one batch"
  ),
  Options.withDefault(false)
);

interface ImportEntry {
  readonly key: string;
  /** How the entry is named in the input, for error messages. */
  readonly source: string;
  readonly value: string;
}

const describeInput = (input: string): string =>
  input === STDIN ? "stdin" : input;

const readInput = (input: string) =>
  Effect.try({
    catch: () =>
      new FileAccessError({
        message:
          input === STDIN
            ? "Cannot read from stdin"
            : `Cannot read file: ${input}`,
        path: input,
      }),
    try: () =>
      readFileSync(input === STDIN ? STDIN_FILE_DESCRIPTOR : input, "utf-8"),
  });

const dotenvEntries = (content: string): ImportEntry[] =>
  parseDotenv(content).map((entry) => ({
    key: toSecretKey(entry.name),
    source: `${entry.name} (line ${entry.line})`,
    value: entry.value,
  }));

const jsonEntries = Effect.fn("jsonEntries")(function* jsonEntries(
  content: string,
  input: string
) {
  const parsed = parseJsonSecrets(content);
  if (!parsed.ok) {
    return yield* new FileAccessError({
      message: `Cannot import JSON from ${describeInput(input)}: ${parsed.message}`,
      path: input,
    });
  }
  return parsed.entries.map((entry): ImportEntry => ({
    ...entry,
    source: `"${entry.key}"`,
  }));
});

/**
 * Check every key before anything is written, so one bad name does not
 * leave the import half done.
 */
const validateKeys = Effect.fn("validateKeys")(function* validateKeys(
  entries: readonly ImportEntry[],
  ctx: string
) {
  for (const entry of entries) {
    yield* parseSecretKey(entry.key, ctx).pipe(
      Effect.mapError(
        (error) =>
          new InvalidKeyError({
            key: entry.key,
            message: `Cannot import ${entry.source}: ${error.message}`,
          })
      )
    );
  }
});

export const loadCommand = Command.make(
  "load",
  // oxlint-disable-next-line sort-keys -- key order sets the flag order in --help
  {
    input: inputOption,
    format: formatOption,
    force: forceOption,
    batch: batchOption,
  },
  ({ input, format, force }) =>
    Effect.gen(function* loadHandler() {
      const ctx = yield* requireContext;

      const content = yield* readInput(input);
      const isJson =
        format === "json" || (format === "auto" && looksLikeJson(content));
      const entries = isJson
        ? yield* jsonEntries(content, input)
        : dotenvEntries(content);
      yield* validateKeys(entries, ctx);

      let added = 0;
      let skipped = 0;
      let overwritten = 0;

      const existingSecrets = yield* SecretStore.list(ctx);
      const existingKeys = new Set(existingSecrets.map((item) => item.key));

      const importAll = Effect.gen(function* importAll() {
        for (const entry of entries) {
          const exists = existingKeys.has(entry.key);

          if (exists && !force) {
            yield* Console.log(
              `${icons.warning} Skipped ${bold(`"${entry.key}"`)}: already exists (use --force to overwrite)`
            );
            skipped += 1;
            continue;
          }

          if (exists) {
            overwritten += 1;
          } else {
            added += 1;
          }

          yield* SecretStore.set(ctx, entry.key, entry.value);
          existingKeys.add(entry.key);
        }
      });

      yield* SecretStore.withBatch(importAll);

      yield* Console.log(
        `${icons.success} Done: ${bold(String(added))} added, ${bold(String(overwritten))} overwritten, ${bold(String(skipped))} skipped`
      );
    })
).pipe(Command.withDescription("Import secrets from a .env or JSON file"));
