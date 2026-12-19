/**
 * EXPERIMENTAL: what `envsec shell` sets up around the shell when the context
 * has files. The directory holds no credential stored by envsec. The generated
 * kubeconfig still carries what the user's own plugins and proxies had in it,
 * so the directory goes away on exit, and the next session removes what a
 * killed one left behind.
 */
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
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

export interface Session {
  readonly close: () => void;
  readonly env: Record<string, string>;
  readonly summary: () => string | null;
  /** What could not be set up, to tell before the shell starts. */
  readonly warnings: readonly string[];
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

const ignoreError = (): void => undefined;

/**
 * An agent that cannot outlive envsec. It ends when its command does, and
 * `cat` ends when its input closes: on exit, or when envsec is killed.
 *
 * The shell is not that command. Where ssh-agent is setgid, as on Debian and
 * Ubuntu, its command loses TMPDIR, LD_LIBRARY_PATH and the other variables
 * the loader drops for such programs.
 */
const startAgent = (socket: string): ChildProcess => {
  const agent = spawn("ssh-agent", ["-a", socket, "/bin/cat"], {
    stdio: ["pipe", "ignore", "ignore"],
  });
  // Not installed: the socket never appears, and loading the keys says so.
  agent.on("error", ignoreError);
  agent.stdin?.on("error", ignoreError);
  return agent;
};

const describeCount = (count: number, unit: string): string =>
  `${count} ${unit}${count === 1 ? "" : "s"}`;

export const startSession = async (
  files: readonly OpenedFile[]
): Promise<Session> => {
  const directory = createDirectory();
  const env: Record<string, string> = {};
  const warnings: string[] = [];
  let broker: Broker | null = null;
  let agent: ChildProcess | null = null;

  const close = () => {
    broker?.close();
    agent?.kill();
    rmSync(directory, { force: true, recursive: true });
  };

  const sshKeys = files.flatMap(({ name, secret }) =>
    secret.type === "ssh" ? [{ name, ...secret }] : []
  );
  const agentSocket = path.join(directory, "agent");

  const loadKeys = async (): Promise<void> => {
    if (!(await waitForFile(agentSocket))) {
      warnings.push("The SSH agent did not start: no key was loaded");
      return;
    }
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
  };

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
      agent = startAgent(agentSocket);
      await loadKeys();
    }
  } catch (error) {
    close();
    throw error;
  }

  return {
    close,
    env,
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
    warnings,
  };
};
