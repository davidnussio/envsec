import { randomBytes } from "node:crypto";

import {
  bold,
  dim,
  EmptyValueError,
  expiresAtFromNow,
  formatLocalDateTime,
  icons,
  label,
  parseDuration,
  SecretStore,
} from "@envsec/core";
import { Console, Effect, Option } from "effect";
import { Argument as Args, Command, Flag as Options } from "effect/cli";

import { requireContext } from "./root.js";

const keyArg = Args.String("key").pipe(Args.optional);

const lengthOption = Options.Int("length").pipe(
  Options.withAlias("l"),
  Options.withDescription("Length of the generated secret (default: 32)"),
  Options.withDefault(32)
);

const prefixOption = Options.String("prefix").pipe(
  Options.withAlias("p"),
  Options.withDescription(
    'Prefix to prepend to the generated secret (e.g. "sk_")'
  ),
  Options.optional
);

const expiresOption = Options.String("expires").pipe(
  Options.withAlias("e"),
  Options.withDescription("Expiry duration (e.g. 30m, 2h, 7d, 4w, 3mo, 1y)"),
  Options.optional
);

const alphanumericOption = Options.Boolean("alphanumeric").pipe(
  Options.withAlias("a"),
  Options.withDescription("Use only alphanumeric characters [a-zA-Z0-9]"),
  Options.withDefault(false)
);

const specialOption = Options.Boolean("special").pipe(
  Options.withAlias("s"),
  Options.withDescription(
    "Include common special characters [a-zA-Z0-9!@#$%^&*]"
  ),
  Options.withDefault(false)
);

const allCharsOption = Options.Boolean("all-chars").pipe(
  Options.withAlias("A"),
  Options.withDescription(
    "Use 93 printable ASCII characters (all except space and backslash)"
  ),
  Options.withDefault(false)
);

const showOption = Options.Boolean("show").pipe(
  Options.withDescription(
    "Also print the generated value when it is stored (it stays in the terminal scrollback)"
  ),
  Options.withDefault(false)
);

const CHARSETS = {
  all: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*()-_=+[]{}|;:,.<>?/~`\"'",
  alphanumeric:
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
  special:
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*",
} as const;

/**
 * Generate a cryptographically secure random string from the given charset.
 * Uses rejection sampling to avoid modulo bias.
 */
const generateSecret = (length: number, charset: string): string => {
  const maxValid = 256 - (256 % charset.length);
  const result: string[] = [];

  while (result.length < length) {
    const bytes = randomBytes(length * 2);
    for (const byte of bytes) {
      if (result.length >= length) {
        break;
      }
      if (byte < maxValid) {
        result.push(charset[byte % charset.length] as string);
      }
    }
  }

  return result.join("");
};

const resolveCharset = (
  alphanumeric: boolean,
  special: boolean,
  allChars: boolean
): string => {
  if (allChars) {
    return CHARSETS.all;
  }
  if (special) {
    return CHARSETS.special;
  }
  if (alphanumeric) {
    return CHARSETS.alphanumeric;
  }
  // Default: alphanumeric
  return CHARSETS.alphanumeric;
};

const resolveCharsetLabel = (special: boolean, allChars: boolean): string => {
  if (allChars) {
    return "all printable";
  }
  if (special) {
    return "alphanumeric + special";
  }
  return "alphanumeric";
};

export const secretCommand = Command.make(
  "secret",
  // oxlint-disable-next-line sort-keys -- key order sets the argument/flag order in --help
  {
    key: keyArg,
    length: lengthOption,
    prefix: prefixOption,
    expires: expiresOption,
    alphanumeric: alphanumericOption,
    special: specialOption,
    allChars: allCharsOption,
    show: showOption,
  },
  ({ key, length, prefix, expires, alphanumeric, special, allChars, show }) =>
    Effect.gen(function* secretHandler() {
      if (length < 1 || length > 4096) {
        return yield* new EmptyValueError({
          field: "length",
          message: "Secret length must be between 1 and 4096",
        });
      }

      const charset = resolveCharset(alphanumeric, special, allChars);
      const raw = generateSecret(length, charset);
      const value = Option.isSome(prefix) ? `${prefix.value}${raw}` : raw;
      const charsetLabel = resolveCharsetLabel(special, allChars);

      // Standalone mode: no key — just print the value
      if (Option.isNone(key)) {
        yield* Console.log(value);
        return;
      }

      // Store mode: a key needs a context, or the value would be printed
      // and silently never stored.
      const ctx = yield* requireContext;
      let expiresAt: string | null = null;
      if (Option.isSome(expires)) {
        const duration = yield* parseDuration(expires.value);
        expiresAt = expiresAtFromNow(duration);
      }

      yield* SecretStore.set(ctx, key.value, value, expiresAt);

      yield* Console.log(
        `${icons.dice} Generated ${bold(String(length))}-char secret ${dim(`(${charsetLabel})`)}`
      );
      if (Option.isSome(prefix)) {
        yield* Console.log(
          `  ${icons.bolt} ${label("prefix", bold(prefix.value))}`
        );
      }
      yield* Console.log(
        `${icons.success} Secret ${bold(`"${key.value}"`)} stored in context ${bold(`"${ctx}"`)}`
      );
      if (expiresAt) {
        yield* Console.log(
          `  ${icons.clock} ${label("expires", formatLocalDateTime(expiresAt))}`
        );
      }
      // Hidden by default: read it back with `envsec get` when needed.
      if (show) {
        yield* Console.log(`  ${icons.key} ${value}`);
      }
    })
).pipe(Command.withDescription("Generate a random secret and store it"));
