/**
 * EXPERIMENTAL: answers requests for kube credentials while `envsec shell` is
 * open. See "A request, step by step" in shell-files-spec.md.
 */
import { fstatSync } from "node:fs";
import { createServer } from "node:net";
import type { Server, Socket } from "node:net";
import path from "node:path";

import { Option, Schema } from "effect";

import type { ExecStatus } from "./kubeconfig.js";
import { createPipe, openForReader, writeAndClose } from "./one-time-pipe.js";
import { ancestryOf, executableOf, findHolders } from "./processes.js";

const READER_TIMEOUT_MS = 3000;
const WRITE_TIMEOUT_MS = 3000;
const MAX_REQUEST_LENGTH = 4096;

const decodeRequest = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ user: Schema.String }))
);

/** What the helper gets back: a credential, or the reason there is none. */
export const BrokerAnswer = Schema.Union([
  Schema.Struct({ refused: Schema.String }),
  Schema.Struct({
    status: Schema.Struct({
      clientCertificateData: Schema.optionalKey(Schema.String),
      clientKeyData: Schema.optionalKey(Schema.String),
      token: Schema.optionalKey(Schema.String),
    }),
  }),
]);

export interface BrokerStats {
  granted: number;
  /** Executables that were turned away, with how many times. */
  readonly refused: Map<string, number>;
}

export interface Broker {
  readonly close: () => void;
  readonly stats: BrokerStats;
}

export interface Asker {
  /** The helper, its parent, the parent's parent… */
  readonly ancestry: readonly number[];
  /** Executable of the program that ran the helper. */
  readonly program: string | null;
}

/** Why `asker` gets nothing, or null when it may have the credential. */
export const refusal = (
  asker: Asker,
  shellPid: number | null,
  allowed: ReadonlySet<string>
): string | null => {
  if (shellPid === null || !asker.ancestry.includes(shellPid)) {
    return "this credential only works inside the envsec shell it belongs to";
  }
  if (asker.program === null || !allowed.has(asker.program)) {
    return `${asker.program ?? "an unknown program"} is not allowed to use this credential. If it should be: envsec file allow <name> ${asker.program ?? "<program>"}`;
  }
  return null;
};

const identify = async (descriptor: number): Promise<Asker> => {
  const holders = await findHolders(fstatSync(descriptor).ino);
  const [helper] = holders;
  if (helper === undefined || holders.length > 1) {
    return { ancestry: [], program: null };
  }
  const ancestry = await ancestryOf(helper);
  const [, parent] = ancestry;
  return {
    ancestry,
    program: parent === undefined ? null : await executableOf(parent),
  };
};

export const startBroker = async (options: {
  readonly allowed: ReadonlySet<string>;
  readonly credentials: ReadonlyMap<string, ExecStatus>;
  readonly directory: string;
  readonly shellPid: () => number | null;
  readonly socketPath: string;
}): Promise<Broker> => {
  const { allowed, credentials, directory, shellPid, socketPath } = options;
  const stats: BrokerStats = { granted: 0, refused: new Map() };

  const decide = async (
    descriptor: number,
    user: string
  ): Promise<typeof BrokerAnswer.Type> => {
    const asker = await identify(descriptor);
    const reason = refusal(asker, shellPid(), allowed);
    if (reason !== null) {
      const name = path.basename(asker.program ?? "unknown");
      stats.refused.set(name, (stats.refused.get(name) ?? 0) + 1);
      return { refused: reason };
    }
    const status = credentials.get(user);
    if (!status) {
      return { refused: `there is no credential for user "${user}"` };
    }
    stats.granted += 1;
    return { status };
  };

  const serve = async (socket: Socket, request: string) => {
    const decoded = Option.getOrNull(decodeRequest(request));
    if (!decoded) {
      socket.destroy();
      return;
    }
    const pipe = await createPipe(directory);
    socket.end(`${pipe}\n`);
    const descriptor = await openForReader(pipe, READER_TIMEOUT_MS);
    if (descriptor === null) {
      return;
    }
    let answer: typeof BrokerAnswer.Type = {
      refused: "envsec could not tell who is asking",
    };
    try {
      answer = await decide(descriptor, decoded.user);
    } finally {
      await writeAndClose(
        descriptor,
        `${JSON.stringify(answer)}\n`,
        WRITE_TIMEOUT_MS
      );
    }
  };

  const onConnection = (socket: Socket) => {
    let request = "";
    socket.setEncoding("utf-8");
    socket.on("error", () => socket.destroy());
    socket.on("data", (chunk: string) => {
      const [line, ...rest] = `${request}${chunk}`.split("\n");
      request += chunk;
      if (rest.length > 0) {
        socket.removeAllListeners("data");
        // A failed request must not end the shell: the helper says why.
        serve(socket, line ?? "").catch(() => socket.destroy());
      } else if (request.length > MAX_REQUEST_LENGTH) {
        socket.destroy();
      }
    });
  };

  const { promise, reject, resolve } = Promise.withResolvers<Server>();
  const server = createServer(onConnection);
  server.once("error", reject);
  server.listen(socketPath, () => resolve(server));
  await promise;
  return { close: () => server.close(), stats };
};
