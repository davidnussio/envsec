import { execFileSync } from "node:child_process";

import {
  FileAccessError,
  GPGEncryptionError,
  stderrUi,
  toEnvName,
  writePrivateFile,
} from "@envsec/core";
import { Console, Effect, Option } from "effect";
import { Command, Flag as Options } from "effect/cli";

import { formatDotenvLine } from "../dotenv.js";
import { readContextSecrets, requireUniqueEnvNames } from "./inject-secrets.js";
import { isJsonOutput, requireContext } from "./root.js";

const encryptToOption = Options.String("encrypt-to").pipe(
  Options.withDescription(
    "GPG recipient key (email, key ID, or fingerprint) to encrypt for"
  )
);

const outputOption = Options.String("output").pipe(
  Options.withAlias("o"),
  Options.withDescription(
    "Output file path (default: stdout). Use - for stdout explicitly"
  ),
  Options.optional
);

const gpgEncrypt = (
  plaintext: string,
  recipient: string
): Effect.Effect<string, GPGEncryptionError> =>
  Effect.try({
    catch: (e) =>
      new GPGEncryptionError({
        cause: e,
        message: `GPG encryption failed: ${e instanceof Error ? e.message : String(e)}`,
        recipient,
      }),
    try: () =>
      execFileSync(
        "gpg",
        [
          "--batch",
          "--yes",
          "--trust-model",
          "always",
          "--encrypt",
          "--armor",
          "--recipient",
          recipient,
        ],
        { encoding: "utf-8", input: plaintext, stdio: ["pipe", "pipe", "pipe"] }
      ),
  });

export const shareCommand = Command.make(
  "share",
  { encryptTo: encryptToOption, output: outputOption },
  ({ encryptTo, output }) =>
    Effect.gen(function* shareHandler() {
      const ctx = yield* requireContext;
      const jsonOutput = yield* isJsonOutput;
      const { entries, skipped } = yield* readContextSecrets(ctx, "share");

      if (entries.length === 0 && skipped.length === 0) {
        yield* Console.error(
          `${stderrUi.icons.empty} No secrets found for context ${stderrUi.bold(`"${ctx}"`)}`
        );
        return;
      }

      if (skipped.length > 0) {
        yield* Console.error(
          `${stderrUi.icons.warning} Skipped ${stderrUi.badge(skipped.length, "secret")} no longer in keychain: ${skipped.join(", ")}`
        );
      }

      // JSON keeps the keys as they are; dotenv names must not collide.
      if (!jsonOutput) {
        yield* requireUniqueEnvNames(ctx, [
          ...entries.map((entry) => entry.key),
          ...skipped,
        ]);
      }
      const plaintext = jsonOutput
        ? JSON.stringify({ context: ctx, secrets: entries }, null, 2)
        : entries
            .map((e) => formatDotenvLine(toEnvName(e.key), e.value))
            .join("\n");

      const encrypted = yield* gpgEncrypt(plaintext, encryptTo);

      if (Option.isSome(output) && output.value !== "-") {
        yield* Effect.try({
          catch: (error) =>
            new FileAccessError({
              cause: error,
              message: `Failed to write share file: ${error}`,
              path: output.value,
            }),
          try: () => writePrivateFile(output.value, encrypted),
        });
        yield* Console.error(
          `${stderrUi.icons.shield} Encrypted ${stderrUi.badge(entries.length, "secret")} from ${stderrUi.bold(`"${ctx}"`)} for ${stderrUi.bold(encryptTo)} ${stderrUi.icons.arrow} ${stderrUi.bold(output.value)}`
        );
      } else {
        yield* Console.log(encrypted);
      }
    })
).pipe(
  Command.withDescription(
    "Encrypt the secrets of a context for someone with GPG"
  )
);
