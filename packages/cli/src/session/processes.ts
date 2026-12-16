/**
 * EXPERIMENTAL: who is at the other end of a pipe. Programs are told apart by
 * their executable file: a process can change the name it shows.
 */
import {
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  statSync,
} from "node:fs";
import path from "node:path";

import { runTool } from "./run-tool.js";

const LSOF = "/usr/sbin/lsof";
const PS = "/bin/ps";
const PID_DIRECTORY = /^\d+$/u;
const WHITESPACE = /\s+/u;
const MAX_DEPTH = 64;

/** Pids by process that has `inode` open, from `lsof -Fpi`. */
export const parseHolders = (output: string, inode: number): number[] => {
  const holders = new Set<number>();
  let pid = 0;
  for (const line of output.split("\n")) {
    if (line.startsWith("p")) {
      pid = Number(line.slice(1));
    } else if (line === `i${inode}`) {
      holders.add(pid);
    }
  }
  return [...holders];
};

/** Parent of each process, from `ps -axo pid=,ppid=`. */
export const parseParents = (output: string): Map<number, number> =>
  new Map(
    output
      .split("\n")
      .map((line) => line.trim().split(WHITESPACE).map(Number))
      .filter((row) => row.length === 2)
      .map(([pid = 0, parent = 0]) => [pid, parent])
  );

const listProcPids = (): number[] =>
  readdirSync("/proc")
    .filter((entry) => PID_DIRECTORY.test(entry))
    .map(Number);

const tryRead = <A>(read: () => A): A | null => {
  try {
    return read();
  } catch {
    // The process ended, or belongs to somebody else.
    return null;
  }
};

const linuxHolders = (inode: number): number[] =>
  listProcPids().filter((pid) =>
    (tryRead(() => readdirSync(`/proc/${pid}/fd`)) ?? []).some(
      (entry) =>
        tryRead(() => statSync(`/proc/${pid}/fd/${entry}`).ino) === inode
    )
  );

const linuxParent = (pid: number): number => {
  // "pid (name) state ppid …": the name can hold spaces and brackets.
  const stat = tryRead(() => readFileSync(`/proc/${pid}/stat`, "utf-8")) ?? "";
  const [, parent] = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return Number(parent ?? 0);
};

/** Every other process that has the pipe with this inode open. */
export const findHolders = async (inode: number): Promise<number[]> => {
  if (process.platform === "linux") {
    return linuxHolders(inode).filter((pid) => pid !== process.pid);
  }
  // Exits with 1 when some process cannot be read: the output is still good.
  const { stdout } = await runTool(LSOF, [
    "-n",
    "-P",
    "-w",
    "-u",
    String(process.getuid?.() ?? 0),
    "-Fpi",
  ]);
  return parseHolders(stdout, inode).filter((pid) => pid !== process.pid);
};

/** `pid`, its parent, the parent's parent and so on. */
export const ancestryOf = async (pid: number): Promise<number[]> => {
  let table: Map<number, number> | null = null;
  if (process.platform !== "linux") {
    const { stdout } = await runTool(PS, ["-axo", "pid=,ppid="]);
    table = parseParents(stdout);
  }
  const chain: number[] = [];
  let current = pid;
  while (current > 0 && chain.length < MAX_DEPTH) {
    chain.push(current);
    current = table ? (table.get(current) ?? 0) : linuxParent(current);
  }
  return chain;
};

export const executableOf = async (pid: number): Promise<string | null> => {
  if (process.platform === "linux") {
    return tryRead(() => readlinkSync(`/proc/${pid}/exe`));
  }
  const { stdout } = await runTool(LSOF, [
    "-a",
    "-p",
    String(pid),
    "-d",
    "txt",
    "-Fn",
  ]);
  const name = stdout.split("\n").find((line) => line.startsWith("n"));
  return name ? name.slice(1) : null;
};

/** Every file that `programs` (names on PATH, or paths) stand for right now. */
export const resolvePrograms = (
  programs: readonly string[],
  searchPath = process.env.PATH ?? ""
): Set<string> => {
  const directories = searchPath.split(path.delimiter).filter(Boolean);
  const candidates = programs.flatMap((program) =>
    path.isAbsolute(program)
      ? [program]
      : directories.map((directory) => path.join(directory, program))
  );
  return new Set(
    candidates
      .map((candidate) => tryRead(() => realpathSync(candidate)))
      .filter((file) => file !== null)
  );
};
