/**
 * EXPERIMENTAL: named pipes used for one answer. The content goes from one
 * process to another through the kernel and is never stored in a file.
 */
import { randomBytes } from "node:crypto";
import { closeSync, constants, openSync, rmSync, writeSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { runTool } from "./run-tool.js";

const NAME_BYTES = 12;
const POLL_MS = 5;

const codeOf = (error: unknown): string | undefined =>
  error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined;

export const createPipe = async (directory: string): Promise<string> => {
  const pipe = path.join(
    directory,
    `pipe-${randomBytes(NAME_BYTES).toString("hex")}`
  );
  const result = await runTool("mkfifo", ["-m", "600", pipe]);
  if (result.exitCode !== 0) {
    throw new Error(`Cannot create a named pipe: ${result.stderr.trim()}`);
  }
  return pipe;
};

/**
 * Open `pipe` for writing as soon as somebody reads it, and remove its name so
 * nobody else can. Never blocks: a blocked open cannot be cancelled and would
 * keep the process from exiting. Null when no reader came in time.
 */
export const openForReader = async (
  pipe: string,
  timeoutMs: number
): Promise<number | null> => {
  const deadline = Date.now() + timeoutMs;
  try {
    while (Date.now() < deadline) {
      try {
        // oxlint-disable-next-line no-bitwise -- open flags are a bit mask
        return openSync(pipe, constants.O_WRONLY | constants.O_NONBLOCK);
      } catch (error) {
        if (codeOf(error) !== "ENXIO") {
          return null;
        }
      }
      // oxlint-disable-next-line no-await-in-loop -- waiting for the reader
      await sleep(POLL_MS);
    }
    return null;
  } finally {
    rmSync(pipe, { force: true });
  }
};

/** Write everything, then close. Gives up when the reader leaves or stalls. */
export const writeAndClose = async (
  descriptor: number,
  text: string,
  timeoutMs: number
): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  const content = Buffer.from(text, "utf-8");
  let offset = 0;
  try {
    while (offset < content.length && Date.now() < deadline) {
      try {
        offset += writeSync(descriptor, content, offset);
      } catch (error) {
        if (codeOf(error) !== "EAGAIN") {
          return;
        }
        // oxlint-disable-next-line no-await-in-loop -- waiting for the reader
        await sleep(POLL_MS);
      }
    }
  } finally {
    closeSync(descriptor);
  }
};
