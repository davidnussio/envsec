/**
 * EXPERIMENTAL: answers requests for kube credentials while `envsec shell` is
 * open. See "A request, step by step" in shell-files-spec.md.
 */
import { timingSafeEqual } from "node:crypto";
import { createServer } from "node:net";
import type { Server, Socket } from "node:net";

import { Option, Schema } from "effect";

import type { ExecStatus } from "./kubeconfig.js";

const REQUEST_TIMEOUT_MS = 3000;
const MAX_REQUEST_LENGTH = 4096;

const decodeRequest = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ token: Schema.String, user: Schema.String })
  )
);

export interface BrokerRequest {
  /** What the helper found in its environment. */
  readonly token: string;
  readonly user: string;
}

/** What the helper gets back: a credential, or the reason there is none. */
export type BrokerAnswer =
  | { readonly refused: string }
  | { readonly status: ExecStatus };

export interface BrokerStats {
  granted: number;
  refused: number;
}

export interface Broker {
  readonly close: () => void;
  readonly stats: BrokerStats;
}

const sameToken = (given: string, expected: string): boolean => {
  const left = Buffer.from(given);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
};

/**
 * The credential `request` asks for. The token exists only in the environment
 * of the shell: it tells a program started there from one that just found the
 * files of the session.
 */
export const answerRequest = (
  request: BrokerRequest,
  token: string,
  credentials: ReadonlyMap<string, ExecStatus>
): BrokerAnswer => {
  if (!sameToken(request.token, token)) {
    return {
      refused:
        "this credential only works inside the envsec shell it belongs to",
    };
  }
  const status = credentials.get(request.user);
  return status
    ? { status }
    : { refused: `there is no credential for user "${request.user}"` };
};

export const startBroker = async (options: {
  readonly credentials: ReadonlyMap<string, ExecStatus>;
  readonly socketPath: string;
  readonly token: string;
}): Promise<Broker> => {
  const { credentials, socketPath, token } = options;
  const stats: BrokerStats = { granted: 0, refused: 0 };
  const connections = new Set<Socket>();

  const serve = (socket: Socket, line: string) => {
    const request = Option.getOrNull(decodeRequest(line));
    if (!request) {
      stats.refused += 1;
      socket.destroy();
      return;
    }
    const answer = answerRequest(request, token, credentials);
    if ("status" in answer) {
      stats.granted += 1;
    } else {
      stats.refused += 1;
    }
    socket.end(`${JSON.stringify(answer)}\n`);
  };

  const onConnection = (socket: Socket) => {
    connections.add(socket);
    socket.once("close", () => connections.delete(socket));
    socket.setTimeout(REQUEST_TIMEOUT_MS, () => socket.destroy());
    socket.setEncoding("utf-8");
    // A failed request must not end the shell: the helper says why.
    socket.on("error", () => socket.destroy());
    let received = "";
    socket.on("data", (chunk: string) => {
      received += chunk;
      const end = received.indexOf("\n");
      if (end !== -1) {
        socket.removeAllListeners("data");
        serve(socket, received.slice(0, end));
      } else if (received.length > MAX_REQUEST_LENGTH) {
        socket.destroy();
      }
    });
  };

  const { promise, reject, resolve } = Promise.withResolvers<Server>();
  const server = createServer(onConnection);
  server.once("error", reject);
  server.listen(socketPath, () => resolve(server));
  await promise;
  return {
    close: () => {
      server.close();
      for (const socket of connections) {
        socket.destroy();
      }
    },
    stats,
  };
};
