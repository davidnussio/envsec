import { execFile } from "node:child_process";

import { Console, Effect, Layer } from "effect";

import { KeychainError, SecretNotFoundError } from "../errors.js";
import { KeychainAccess } from "../services/keychain-access.js";
import { stderrUi } from "../ui.js";

/**
 * `security -i` reads each command into a 4096-byte buffer: a longer line is
 * cut into pieces that run as separate commands, whose errors repeat the
 * text. 4095 bytes plus the newline worked on macOS 27; 4000 leaves a margin.
 */
const MAX_COMMAND_BYTES = 4000;

/** Characters a `security -i` command line cannot hold, even quoted. */
const LINE_BREAK = /[\0\n\r]/u;

const ignoreStreamError = (): void => undefined;

/** A double-quoted argument for `security -i`, which honours backslash escapes. */
const quote = (value: string): string =>
  `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

/**
 * The `add-generic-password` command for `security -i`, so the value travels
 * on stdin instead of in the argument list that `ps` shows. A value with a
 * line break goes as hex (`-X`), which stores the same bytes as `-w`.
 * Undefined when the command does not fit on one line.
 */
const addCommand = (
  service: string,
  account: string,
  password: string
): string | undefined => {
  if (LINE_BREAK.test(service) || LINE_BREAK.test(account)) {
    return undefined;
  }
  const value = LINE_BREAK.test(password)
    ? `-X ${Buffer.from(password, "utf-8").toString("hex")}`
    : `-w ${quote(password)}`;
  const line = `add-generic-password -U -s ${quote(service)} -a ${quote(account)} ${value}`;
  return Buffer.byteLength(line, "utf-8") <= MAX_COMMAND_BYTES
    ? `${line}\n`
    : undefined;
};

/** `command` names the operation in logs and errors: `args` and `stdin` may hold the secret. */
const run = (command: string, args: string[], stdin?: string) =>
  Effect.callback<
    { exitCode: number; stdout: string; stderr: string },
    KeychainError
  >((resume, signal) => {
    // `signal` aborts on fiber interruption, which kills the child process.
    const child = execFile(
      "security",
      args,
      { signal },
      // oxlint-disable-next-line promise/prefer-await-to-callbacks -- Effect.callback bridges execFile's callback API; the AbortSignal kills the child on interruption
      (error, stdout, stderr) => {
        if (error && typeof error.code === "string") {
          resume(
            Effect.fail(
              new KeychainError({
                cause: error,
                command,
                message: "Failed to run security command",
                stderr: String(error),
              })
            )
          );
          return;
        }
        let exitCode = 0;
        if (error) {
          exitCode = typeof error.code === "number" ? error.code : 1;
        }
        resume(
          Effect.succeed({
            exitCode,
            stderr,
            stdout,
          })
        );
      }
    );

    if (stdin !== undefined) {
      // A child that exits without reading stdin raises EPIPE here, which
      // would crash the process with no listener. Its exit status and
      // stderr already report the failure.
      child.stdin?.on("error", ignoreStreamError);
      child.stdin?.end(stdin);
    }
  }).pipe(
    Effect.tap((result) =>
      Effect.logDebug(`security ${command} exited with ${result.exitCode}`)
    )
  );

/**
 * The only way left for a value that does not fit on one command line (from a
 * secret of about 2.9 KB, once envsec has encoded it in base64): `-w` as the
 * last option reads stdin but silently keeps the first 128 characters.
 */
const addAsArgument = Effect.fn("MacOsKeychainAccess.addAsArgument")(
  function* addAsArgument(service: string, account: string, password: string) {
    yield* Console.error(
      `${stderrUi.icons.warning} The value of ${service}/${account} is too long to send to security on stdin: it goes as a command-line argument, which other processes can read while security runs.`
    );
    return yield* run("add-generic-password", [
      "add-generic-password",
      "-U",
      "-s",
      service,
      "-a",
      account,
      "-w",
      password,
    ]);
  }
);

const make = KeychainAccess.of({
  get: Effect.fn("MacOsKeychainAccess.get")(function* get(
    service: string,
    account: string
  ) {
    const result = yield* run("find-generic-password", [
      "find-generic-password",
      "-s",
      service,
      "-a",
      account,
      "-w",
    ]);

    if (result.exitCode === 44) {
      return yield* new SecretNotFoundError({
        context: service,
        key: account,
        message: `Secret not found: ${service}/${account}`,
      });
    }

    if (result.exitCode !== 0) {
      return yield* new KeychainError({
        command: "find-generic-password",
        message: `Failed to get keychain item: ${service}/${account}`,
        stderr: result.stderr,
      });
    }

    return result.stdout.trim();
  }),

  remove: Effect.fn("MacOsKeychainAccess.remove")(function* remove(
    service: string,
    account: string
  ) {
    const result = yield* run("delete-generic-password", [
      "delete-generic-password",
      "-s",
      service,
      "-a",
      account,
    ]);

    if (result.exitCode !== 0) {
      return yield* new KeychainError({
        command: "delete-generic-password",
        message: `Failed to remove keychain item: ${service}/${account}`,
        stderr: result.stderr,
      });
    }
  }),

  set: Effect.fn("MacOsKeychainAccess.set")(function* set(
    service: string,
    account: string,
    password: string
  ) {
    const command = addCommand(service, account, password);
    const result =
      command === undefined
        ? yield* addAsArgument(service, account, password)
        : yield* run("add-generic-password", ["-i"], command);

    if (result.exitCode !== 0) {
      return yield* new KeychainError({
        command: "add-generic-password",
        message: `Failed to set keychain item: ${service}/${account}`,
        stderr: result.stderr,
      });
    }
  }),
});

export const MacOsKeychainAccessLive = Layer.succeed(KeychainAccess, make);
