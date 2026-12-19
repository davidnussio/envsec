/** EXPERIMENTAL: ssh tools, with the passphrase given through a pipe. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { createPipe, openForReader, writeAndClose } from "./one-time-pipe.js";
import { runTool } from "./run-tool.js";
import type { ToolResult } from "./run-tool.js";

const ASKPASS_TIMEOUT_MS = 15_000;
const SCRIPT_MODE = 0o700;
const WRONG_PASSPHRASE = /incorrect passphrase/iu;

export const shellQuote = (text: string): string =>
  `'${text.replaceAll("'", String.raw`'\''`)}'`;

/**
 * Run an ssh tool that may need `passphrase`. OpenSSH runs the askpass script,
 * which holds no secret: it reads the passphrase from a pipe, once.
 */
export const runSshTool = async (
  command: string,
  args: readonly string[],
  options: {
    readonly env?: NodeJS.ProcessEnv;
    readonly input?: string;
    readonly passphrase: string | null;
  }
): Promise<ToolResult> => {
  const { input, passphrase } = options;
  const env = { ...process.env, ...options.env };
  if (passphrase === null) {
    return runTool(command, args, {
      env: { ...env, SSH_ASKPASS_REQUIRE: "never" },
      input,
      timeoutMs: ASKPASS_TIMEOUT_MS,
    });
  }
  const directory = mkdtempSync(path.join(tmpdir(), "envsec-askpass-"));
  try {
    const pipe = await createPipe(directory);
    const script = path.join(directory, "askpass");
    writeFileSync(script, `#!/bin/sh\nexec cat ${shellQuote(pipe)}\n`, {
      mode: SCRIPT_MODE,
    });
    const answer = async () => {
      const descriptor = await openForReader(pipe, ASKPASS_TIMEOUT_MS);
      if (descriptor !== null) {
        await writeAndClose(descriptor, `${passphrase}\n`, ASKPASS_TIMEOUT_MS);
      }
    };
    const answered = answer();
    const result = await runTool(command, args, {
      env: {
        ...env,
        DISPLAY: env.DISPLAY ?? ":0",
        SSH_ASKPASS: script,
        SSH_ASKPASS_REQUIRE: "force",
      },
      input,
      timeoutMs: ASKPASS_TIMEOUT_MS,
    });
    // Never asked: stop waiting for the script.
    rmSync(pipe, { force: true });
    await answered;
    return result;
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
};

export type PublicKeyResult =
  | { readonly publicKey: string; readonly status: "ok" }
  | { readonly status: "passphrase" }
  | { readonly reason: string; readonly status: "failed" };

/** The public half of the key in `file`: the way to check that it opens. */
export const readPublicKey = async (
  file: string,
  passphrase: string
): Promise<PublicKeyResult> => {
  const result =
    passphrase === ""
      ? await runSshTool("ssh-keygen", ["-y", "-P", "", "-f", file], {
          passphrase: null,
        })
      : await runSshTool("ssh-keygen", ["-y", "-f", file], { passphrase });
  if (result.exitCode === 0) {
    return { publicKey: result.stdout.trim(), status: "ok" };
  }
  if (WRONG_PASSPHRASE.test(result.stderr)) {
    return { status: "passphrase" };
  }
  return {
    reason: result.missing ? "not installed" : result.stderr.trim(),
    status: "failed",
  };
};
