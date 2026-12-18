import assert from "node:assert/strict";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { Effect } from "effect";

import {
  KeychainAccess,
  WindowsCredentialManagerAccessLive,
} from "../dist/index.js";

/** Puts a fake `powershell.exe` first on PATH that records its arguments and stdin. */
const withFakePowerShell = async (run) => {
  const directory = mkdtempSync(path.join(tmpdir(), "envsec-powershell-"));
  const originalPath = process.env.PATH;
  const argsFile = path.join(directory, "args");
  const stdinFile = path.join(directory, "stdin");
  try {
    const script = path.join(directory, "powershell.exe");
    writeFileSync(
      script,
      [
        "#!/bin/sh",
        `printf '%s\\0' "$@" > '${argsFile}'`,
        `cat > '${stdinFile}'`,
        "",
      ].join("\n")
    );
    chmodSync(script, 0o755);
    process.env.PATH = `${directory}${path.delimiter}${originalPath ?? ""}`;
    await run({
      args: () => readFileSync(argsFile, "utf-8").split("\0").slice(0, -1),
      stdin: () => readFileSync(stdinFile, "utf-8"),
    });
  } finally {
    process.env.PATH = originalPath;
    rmSync(directory, { force: true, recursive: true });
  }
};

test(
  "set sends the password on stdin, not in the script",
  // The fake is a shell script; the real Credential Manager runs in the Windows E2E job.
  { skip: process.platform === "win32" },
  () =>
    withFakePowerShell(async (fake) => {
      const password = "p@ss 'q' ⭐";
      await Effect.runPromise(
        KeychainAccess.use((keychain) =>
          keychain.set("envsec.ctx", "KEY", password)
        ).pipe(Effect.provide(WindowsCredentialManagerAccessLive))
      );
      const args = fake.args();
      assert.ok(args.length > 0);
      for (const arg of args) {
        assert.ok(!arg.includes("p@ss"), "the password is in the arguments");
      }
      assert.equal(
        Buffer.from(fake.stdin(), "base64").toString("utf-8"),
        password
      );
    })
);
