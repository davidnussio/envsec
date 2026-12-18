import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { Console, Effect } from "effect";

import { KeychainAccess, MacOsKeychainAccessLive } from "../dist/index.js";

/**
 * Puts a fake `security` first on PATH. It records its arguments and stdin,
 * then exits with `exitCode`.
 */
const withFakeSecurity = async (run, exitCode = 0) => {
  const directory = mkdtempSync(path.join(tmpdir(), "envsec-security-"));
  const originalPath = process.env.PATH;
  const argsFile = path.join(directory, "args");
  const stdinFile = path.join(directory, "stdin");
  try {
    const script = path.join(directory, "security");
    writeFileSync(
      script,
      [
        "#!/bin/sh",
        `printf '%s\\0' "$@" > '${argsFile}'`,
        // Like the real tool, only `security -i` reads stdin.
        `if [ "$1" = "-i" ]; then cat > '${stdinFile}'; fi`,
        "echo 'security: write failed' >&2",
        `exit ${exitCode}`,
        "",
      ].join("\n")
    );
    chmodSync(script, 0o755);
    process.env.PATH = `${directory}${path.delimiter}${originalPath ?? ""}`;
    await run({
      args: () => readFileSync(argsFile, "utf-8").split("\0").slice(0, -1),
      stdin: () =>
        existsSync(stdinFile) ? readFileSync(stdinFile, "utf-8") : "",
    });
  } finally {
    process.env.PATH = originalPath;
    rmSync(directory, { force: true, recursive: true });
  }
};

const set = (service, account, password) =>
  Effect.runPromise(
    Effect.gen(function* setValue() {
      const keychain = yield* KeychainAccess;
      yield* keychain.set(service, account, password);
    }).pipe(Effect.provide(MacOsKeychainAccessLive))
  );

test(
  "set sends the value on stdin, not as an argument",
  { skip: process.platform === "win32" },
  () =>
    withFakeSecurity(async (fake) => {
      await set("envsec.ctx", "KEY", 'p@ss "q" \\ ⭐');
      assert.deepEqual(fake.args(), ["-i"]);
      assert.equal(
        fake.stdin(),
        'add-generic-password -U -s "envsec.ctx" -a "KEY" -w "p@ss \\"q\\" \\\\ ⭐"\n'
      );
    })
);

test(
  "set sends a value with a line break as hex",
  { skip: process.platform === "win32" },
  () =>
    withFakeSecurity(async (fake) => {
      await set("envsec.ctx", "KEY", "a\nb");
      assert.deepEqual(fake.args(), ["-i"]);
      assert.equal(
        fake.stdin(),
        'add-generic-password -U -s "envsec.ctx" -a "KEY" -X 610a62\n'
      );
    })
);

test(
  "set passes a value too long for one command line as an argument, with a warning",
  { skip: process.platform === "win32" },
  () =>
    withFakeSecurity(async (fake) => {
      const long = "x".repeat(4000);
      const warnings = [];
      const testConsole = Object.assign(Object.create(console), {
        error: (...args) => warnings.push(args.join(" ")),
      });
      await Effect.runPromise(
        KeychainAccess.use((keychain) =>
          keychain.set("envsec.ctx", "KEY", long)
        ).pipe(
          Effect.provide(MacOsKeychainAccessLive),
          Effect.provideService(Console.Console, testConsole)
        )
      );
      assert.equal(warnings.length, 1);
      assert.match(warnings[0], /envsec\.ctx\/KEY is too long/u);
      assert.ok(!warnings[0].includes(long), "the warning repeats the value");
      assert.deepEqual(fake.args(), [
        "add-generic-password",
        "-U",
        "-s",
        "envsec.ctx",
        "-a",
        "KEY",
        "-w",
        long,
      ]);
    })
);

test(
  "set returns a KeychainError when security fails",
  { skip: process.platform === "win32" },
  () =>
    withFakeSecurity(async () => {
      const error = await Effect.runPromise(
        KeychainAccess.use((keychain) =>
          keychain.set("envsec.ctx", "KEY", "value")
        ).pipe(Effect.flip, Effect.provide(MacOsKeychainAccessLive))
      );
      assert.equal(error._tag, "KeychainError");
      assert.equal(error.command, "add-generic-password");
      assert.match(error.stderr, /write failed/u);
    }, 1)
);
