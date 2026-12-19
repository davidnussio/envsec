/**
 * EXPERIMENTAL: the command kubectl runs to get a credential inside `envsec
 * shell` (`envsec __credential kube <socket> <user>`). It starts at every
 * kubectl command, so it must not load the CLI.
 */
import { connect } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

/**
 * Set by `envsec shell` in the environment of the shell, and nowhere else.
 * kubectl passes its environment on to this command.
 */
export const SESSION_TOKEN_VARIABLE = "ENVSEC_SESSION_TOKEN";

const SOCKET_TIMEOUT_MS = 5000;
const KIND = "ExecCredential";
const DEFAULT_VERSION = "client.authentication.k8s.io/v1";
const VERSIONS = new Set([
  DEFAULT_VERSION,
  "client.authentication.k8s.io/v1beta1",
]);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const parseObject = (text: string): Record<string, unknown> => {
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) ? value : {};
  } catch {
    return {};
  }
};

/** kubectl rejects an answer in another version than the one it asks for. */
export const requestedVersion = (execInfo: string | undefined): string => {
  if (!execInfo) {
    return DEFAULT_VERSION;
  }
  const { apiVersion } = parseObject(execInfo);
  if (typeof apiVersion !== "string" || !VERSIONS.has(apiVersion)) {
    throw new Error(`unsupported ExecCredential version ${String(apiVersion)}`);
  }
  return apiVersion;
};

const askBroker = async (
  socketPath: string,
  request: { readonly token: string; readonly user: string }
): Promise<string> => {
  const { promise, reject, resolve } = Promise.withResolvers<string>();
  const socket = connect(socketPath, () => {
    socket.write(`${JSON.stringify(request)}\n`);
  });
  let reply = "";
  socket.setEncoding("utf-8");
  socket.setTimeout(SOCKET_TIMEOUT_MS, () => socket.destroy());
  socket.on("data", (chunk: string) => {
    reply += chunk;
  });
  socket.on("error", () => {
    reject(new Error("the envsec shell this credential belongs to is closed"));
  });
  socket.on("close", () => resolve(reply.trim()));
  return await promise;
};

/** The `ExecCredential` for `user`, as the text kubectl reads. */
export const requestCredential = async (
  socketPath: string,
  user: string,
  env: NodeJS.ProcessEnv = process.env
): Promise<string> => {
  const apiVersion = requestedVersion(env.KUBERNETES_EXEC_INFO);
  const reply = await askBroker(socketPath, {
    token: env[SESSION_TOKEN_VARIABLE] ?? "",
    user,
  });
  const answer = parseObject(reply);
  if (typeof answer.refused === "string") {
    throw new TypeError(answer.refused);
  }
  if (!isObject(answer.status)) {
    throw new Error("the envsec shell did not answer");
  }
  return JSON.stringify({ apiVersion, kind: KIND, status: answer.status });
};

export const runCredentialHelper = async (
  args: readonly string[]
): Promise<void> => {
  const [type, socketPath, user] = args;
  try {
    if (type !== "kube" || !socketPath || user === undefined) {
      throw new Error("this command is for envsec shell only");
    }
    process.stdout.write(`${await requestCredential(socketPath, user)}\n`);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    process.stderr.write(`envsec: ${reason}\n`);
    process.exitCode = 1;
    // Let stderr reach kubectl before the pipe closes.
    await sleep(0);
  }
};
