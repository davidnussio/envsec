import { spawn } from "node:child_process";

export interface ToolResult {
  readonly exitCode: number;
  /** The program is not installed. */
  readonly missing: boolean;
  readonly stderr: string;
  readonly stdout: string;
}

const TOOL_TIMEOUT_MS = 20_000;

const ignoreStreamError = (): void => undefined;

/**
 * Run a program and collect its output. Never rejects. `input` goes to its
 * stdin, which is always closed: secrets are never passed as arguments.
 */
export const runTool = (
  command: string,
  args: readonly string[],
  options: {
    readonly env?: NodeJS.ProcessEnv;
    readonly input?: string;
    readonly timeoutMs?: number;
  } = {}
): Promise<ToolResult> => {
  const { promise, resolve } = Promise.withResolvers<ToolResult>();
  const child = spawn(command, args, {
    env: options.env ?? process.env,
    stdio: "pipe",
    timeout: options.timeoutMs ?? TOOL_TIMEOUT_MS,
  });
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  const finish = (exitCode: number, missing: boolean) => {
    resolve({
      exitCode,
      missing,
      stderr: Buffer.concat(stderr).toString("utf-8"),
      stdout: Buffer.concat(stdout).toString("utf-8"),
    });
  };
  child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
  child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
  child.on("error", (error: NodeJS.ErrnoException) => {
    finish(1, error.code === "ENOENT");
  });
  child.on("close", (code) => finish(code ?? 1, false));
  // A program that exits without reading its input raises EPIPE here. Its
  // exit code already tells.
  child.stdin.on("error", ignoreStreamError);
  child.stdin.end(options.input ?? "");
  return promise;
};
