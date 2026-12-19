/**
 * EXPERIMENTAL: what `envsec shell` sets up around the shell when the context
 * has files. The directory holds no credential stored by envsec. The generated
 * kubeconfig still carries what the user's own plugins and proxies had in it,
 * so the directory goes away on exit, and the next session removes what a
 * killed one left behind.
 */
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import type { OpenedFile } from "../files/file-store.js";
import { startBroker } from "./broker.js";
import type { Broker } from "./broker.js";
import { SESSION_TOKEN_VARIABLE } from "./credential-helper.js";
import { splitKubeconfig } from "./kubeconfig.js";
import { createPipe, openForReader, writeAndClose } from "./one-time-pipe.js";
import { runSshTool } from "./ssh-key.js";

const PRIVATE_FILE_MODE = 0o600;
const TOKEN_BYTES = 32;
const SESSION_DIRECTORY = /^envsec-(?<pid>\d+)-/u;
/** macOS refuses longer socket paths. */
const MAX_SOCKET_PATH = 100;
const AGENT_TIMEOUT_MS = 5000;
const POLL_MS = 10;
/** Inside a binary made by `bun build --compile`, sources have this prefix. */
const COMPILED_ROOT = "$bunfs";

export interface ShellCommand {
  readonly args: readonly string[];
  readonly bin: string;
}

export interface Session {
  readonly close: () => void;
  /** The command that starts the shell, through the SSH agent if needed. */
  readonly command: (shell: ShellCommand) => ShellCommand;
  readonly env: Record<string, string>;
  /** Finish the setup once the shell process exists. Returns warnings. */
  readonly onStarted: () => Promise<string[]>;
  readonly summary: () => string | null;
}

const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Remove what sessions that were killed left behind. */
const removeStaleDirectories = (root: string): void => {
  for (const entry of readdirSync(root)) {
    const pid = SESSION_DIRECTORY.exec(entry)?.groups?.pid;
    if (pid !== undefined && !isRunning(Number(pid))) {
      try {
        rmSync(path.join(root, entry), { force: true, recursive: true });
      } catch {
        // Somebody else's: not ours to remove.
      }
    }
  }
};

const createDirectory = (): string => {
  const longest = path.join(tmpdir(), `envsec-${process.pid}-XXXXXX`, "agent");
  const root = longest.length > MAX_SOCKET_PATH ? "/tmp" : tmpdir();
  removeStaleDirectories(root);
  return mkdtempSync(path.join(root, `envsec-${process.pid}-`));
};

/** How to run this same envsec again, without looking it up on PATH. */
const helperCommand = (): { args: string[]; command: string } => {
  const main = fileURLToPath(new URL("../main.js", import.meta.url));
  return {
    args: main.includes(COMPILED_ROOT) ? [] : [main],
    command: process.execPath,
  };
};

const waitForFile = async (file: string): Promise<boolean> => {
  const deadline = Date.now() + AGENT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (existsSync(file)) {
      return true;
    }
    // oxlint-disable-next-line no-await-in-loop -- waiting for the agent
    await sleep(POLL_MS);
  }
  return false;
};

/** Waits for a line on the pipe `$0`, then becomes the command in `$@`. */
const WAIT_SCRIPT = 'read -r _ < "$0"; exec "$@"';

const openGate = async (pipe: string): Promise<void> => {
  const descriptor = await openForReader(pipe, AGENT_TIMEOUT_MS);
  if (descriptor !== null) {
    await writeAndClose(descriptor, "ready\n", AGENT_TIMEOUT_MS);
  }
};

const describeCount = (count: number, unit: string): string =>
  `${count} ${unit}${count === 1 ? "" : "s"}`;

export const startSession = async (
  files: readonly OpenedFile[]
): Promise<Session> => {
  const directory = createDirectory();
  const env: Record<string, string> = {};
  let broker: Broker | null = null;
  let gate: string | null = null;

  const close = () => {
    broker?.close();
    rmSync(directory, { force: true, recursive: true });
  };

  const sshKeys = files.flatMap(({ name, secret }) =>
    secret.type === "ssh" ? [{ name, ...secret }] : []
  );
  const agentSocket = path.join(directory, "agent");

  try {
    const kube = files
      .map(({ secret }) => secret)
      .find((secret) => secret.type === "kube");
    if (kube) {
      const socketPath = path.join(directory, "kube");
      const helper = helperCommand();
      const { config, credentials } = splitKubeconfig(kube.config, {
        args: [...helper.args, "__credential", "kube", socketPath],
        command: helper.command,
      });
      const target = path.join(directory, "kubeconfig");
      writeFileSync(target, JSON.stringify(config, null, 2), {
        mode: PRIVATE_FILE_MODE,
      });
      env.KUBECONFIG = target;
      // Never written to a file: finding the kubeconfig is not enough to ask.
      const token = randomBytes(TOKEN_BYTES).toString("hex");
      env[SESSION_TOKEN_VARIABLE] = token;
      broker = await startBroker({ credentials, socketPath, token });
    }
    if (sshKeys.length > 0) {
      env.SSH_AUTH_SOCK = agentSocket;
      gate = await createPipe(directory);
    }
  } catch (error) {
    close();
    throw error;
  }

  const loadKeys = async (): Promise<string[]> => {
    if (!(await waitForFile(agentSocket))) {
      return ["The SSH agent did not start: no key was loaded"];
    }
    const warnings: string[] = [];
    for (const { key, name, passphrase } of sshKeys) {
      // oxlint-disable-next-line no-await-in-loop -- the agent keeps this order when it offers keys
      const result = await runSshTool("ssh-add", ["-q", "-"], {
        env: { SSH_AUTH_SOCK: agentSocket },
        input: key,
        passphrase,
      });
      if (result.exitCode !== 0) {
        warnings.push(
          `SSH key "${name}" was not loaded: ${result.stderr.trim()}`
        );
      }
    }
    return warnings;
  };

  return {
    close,
    // The agent belongs to the shell, so it ends with it whatever happens to
    // envsec. The shell waits at the gate until the keys are loaded.
    command: ({ args, bin }) =>
      gate === null
        ? { args, bin }
        : {
            args: [
              "-a",
              agentSocket,
              "/bin/sh",
              "-c",
              WAIT_SCRIPT,
              gate,
              bin,
              ...args,
            ],
            bin: "ssh-agent",
          },
    env,
    onStarted: async () => {
      if (gate === null) {
        return [];
      }
      try {
        return await loadKeys();
      } finally {
        await openGate(gate);
      }
    },
    summary: () => {
      if (!broker) {
        return null;
      }
      const { granted, refused } = broker.stats;
      const turnedAway = refused
        ? `, refused ${describeCount(refused, "time")}`
        : "";
      return `kube credential given ${describeCount(granted, "time")}${turnedAway}`;
    },
  };
};
