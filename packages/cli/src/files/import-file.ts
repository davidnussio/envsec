/** EXPERIMENTAL: turn a credential file on disk into something to store. */
import { readFileSync } from "node:fs";
import path from "node:path";

import { FileAccessError } from "@envsec/core";
import { Effect, Option, Schema } from "effect";

import { readSecret } from "../cli/prompt.js";
import { checkUsers } from "../session/kubeconfig.js";
import { runTool } from "../session/run-tool.js";
import { readPublicKey } from "../session/ssh-key.js";
import { DEFAULT_KUBE_PROGRAMS } from "./file-secret.js";
import type { KubeFileSecret, SshFileSecret } from "./file-secret.js";

const PRIVATE_KEY = /^-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/u;
const MAX_FILE_BYTES = 1024 * 1024;

const decodeConfig = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))
);

const problem = (target: string, message: string) =>
  new FileAccessError({ message, path: target });

export const readSource = Effect.fn("readSource")(function* readSource(
  source: string
) {
  const content = yield* Effect.try({
    catch: () => problem(source, `Cannot read file: ${source}`),
    try: () => readFileSync(source, "utf-8"),
  });
  if (content.length > MAX_FILE_BYTES) {
    return yield* problem(source, `File is too large: ${source}`);
  }
  return content;
});

export const detectType = (content: string): "kube" | "ssh" =>
  PRIVATE_KEY.test(content.trimStart()) ? "ssh" : "kube";

/** kubectl reads the YAML and puts certificate files inside the result. */
export const importKubeconfig = Effect.fn("importKubeconfig")(
  function* importKubeconfig(source: string, kubeContext: string | null) {
    const selection = kubeContext
      ? ["--minify", `--context=${kubeContext}`]
      : [];
    const result = yield* Effect.promise(() =>
      runTool("kubectl", [
        "config",
        "view",
        `--kubeconfig=${path.resolve(source)}`,
        "--raw",
        "--flatten",
        "--output=json",
        ...selection,
      ])
    );
    if (result.missing) {
      return yield* problem(
        source,
        "kubectl is needed to read a kubeconfig, and it was not found"
      );
    }
    if (result.exitCode !== 0) {
      return yield* problem(
        source,
        `kubectl cannot read ${source}: ${result.stderr.trim()}`
      );
    }
    const config = Option.getOrNull(decodeConfig(result.stdout));
    if (!config) {
      return yield* problem(source, `Not a kubeconfig: ${source}`);
    }
    const check = checkUsers(config);
    if (!check.ok) {
      return yield* problem(source, `Cannot use ${source}: ${check.message}`);
    }
    const secret: KubeFileSecret = {
      allow: [...DEFAULT_KUBE_PROGRAMS],
      config,
      type: "kube",
    };
    return secret;
  }
);

export const importSshKey = Effect.fn("importSshKey")(function* importSshKey(
  source: string,
  content: string
) {
  const failed = (reason: string) =>
    problem(source, `ssh-keygen cannot read ${source}: ${reason}`);
  const plain = yield* Effect.promise(() => readPublicKey(source, ""));
  if (plain.status === "failed") {
    return yield* failed(plain.reason);
  }
  let passphrase: string | null = null;
  if (plain.status === "passphrase") {
    const typed = yield* readSecret(`Passphrase of ${path.basename(source)}: `);
    const unlocked = yield* Effect.promise(() => readPublicKey(source, typed));
    if (unlocked.status !== "ok") {
      return yield* failed("wrong passphrase");
    }
    passphrase = typed;
  }
  const secret: SshFileSecret = {
    // ssh-add rejects a key without the final newline.
    key: content.endsWith("\n") ? content : `${content}\n`,
    passphrase,
    type: "ssh",
  };
  return secret;
});
