import { existsSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import {
  bold,
  dim,
  FileAccessError,
  icons,
  SecretStore,
  writePrivateFile,
} from "@envsec/core";
import { Console, Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";

import type { FileSecretValue } from "../files/file-secret.js";
import {
  fileExists,
  listFileContexts,
  listFiles,
  openFile,
  openFiles,
  removeFile,
  saveFile,
  validateFileName,
} from "../files/file-store.js";
import type { StoredFile } from "../files/file-store.js";
import {
  detectType,
  externalKeyFiles,
  importKubeconfig,
  importSshKey,
  readSource,
} from "../files/import-file.js";
import { userOfContext } from "../session/kubeconfig.js";
import { runTool } from "../session/run-tool.js";
import { shellQuote } from "../session/ssh-key.js";
import { readConfirmation } from "./prompt.js";
import { isJsonOutput, optionalContext, requireContext } from "./root.js";

const DEFAULT_KUBE_NAME = "kubeconfig";
const TYPE_LABELS = { kube: "kubeconfig", ssh: "SSH key" } as const;
const PUBLIC_KEY_MODE = 0o644;
const PLAIN_WORD = /^[\w@%+=:,./-]+$/u;

/** `text` as one word of a command the user can paste. */
const word = (text: string): string =>
  PLAIN_WORD.test(text) ? text : shellQuote(text);

const nameArg = Argument.String("name").pipe(
  Argument.withDescription("Name shown by file list")
);

const requireSupportedPlatform = Effect.suspend(() =>
  process.platform === "win32"
    ? Effect.fail(new Error("Files are not supported on Windows yet"))
    : Effect.void
);

const requireFree = Effect.fn("requireFree")(function* requireFree(
  context: string,
  name: string,
  type: "kube" | "ssh"
) {
  if (fileExists(context, name)) {
    return yield* Effect.fail(
      new Error(
        `File "${name}" already exists in context "${context}" (use --force to replace it)`
      )
    );
  }
  if (type === "kube") {
    const other = (yield* listFiles(context)).find(
      (file) => file.type === "kube"
    );
    if (other) {
      return yield* Effect.fail(
        new Error(
          `Context "${context}" already has a kubeconfig: "${other.name}". Remove it first, or use another context`
        )
      );
    }
  }
});

interface Imported {
  /** Of an SSH key, as `ssh-keygen -y` prints it. */
  readonly publicKey?: string;
  readonly secret: FileSecretValue;
}

/** What to say when the original stays where it is. */
const keptNotice = (options: {
  readonly context: string;
  readonly kubeContext: string | null;
  readonly name: string;
  readonly secret: FileSecretValue;
  readonly source: string;
}): string => {
  const { context, kubeContext, name, secret, source } = options;
  const lines = [
    `${source} is unchanged and still readable by every program you run.`,
  ];
  if (kubeContext === null) {
    lines.push(
      `Remove it once the shell works: envsec -c ${context} file add ${word(source)} --name ${name} --force --remove-plaintext`
    );
  } else if (secret.type === "kube") {
    const config = `kubectl config --kubeconfig ${word(source)}`;
    const user = userOfContext(secret.config, kubeContext);
    lines.push(
      "To take this context out of it:",
      `  ${config} delete-context ${word(kubeContext)}`,
      ...(user ? [`  ${config} delete-user ${word(user)}`] : [])
    );
  }
  return lines.map((line) => `  ${line}`).join("\n");
};

/**
 * Delete the original of a file that is stored and checked. Of an SSH key
 * only the private part goes: the public one stays, or SSH no longer knows
 * which key of the agent to offer.
 */
const removeOriginal = Effect.fn("removeOriginal")(function* removeOriginal(
  context: string,
  name: string,
  source: string,
  { publicKey, secret }: Imported
) {
  // Asked while the kubeconfig is still there: kubectl reads it.
  const keyFiles =
    secret.type === "kube" ? yield* externalKeyFiles(source) : [];
  const publicFile = `${source}.pub`;
  yield* Effect.try({
    catch: (error) =>
      new FileAccessError({
        message: `It is stored, but ${source} could not be deleted: ${error instanceof Error ? error.message : String(error)}`,
        path: source,
      }),
    try: () => {
      if (publicKey && !existsSync(publicFile)) {
        writeFileSync(publicFile, `${publicKey}\n`, { mode: PUBLIC_KEY_MODE });
      }
      rmSync(source);
    },
  });
  const kept = secret.type === "ssh" ? dim("  its .pub file stays") : "";
  yield* Console.log(`${icons.trash} ${source} removed${kept}`);
  if (secret.type === "ssh") {
    // A key loaded earlier would stay usable in every terminal until logout.
    const unloaded = yield* Effect.promise(() =>
      runTool("ssh-add", ["-d", publicFile])
    );
    if (unloaded.exitCode === 0) {
      yield* Console.log(
        dim("  It was also removed from the SSH agent that was running.")
      );
    }
  }
  if (keyFiles.length > 0) {
    yield* Console.log(
      `${icons.warning} It named key files that are still on disk: ${keyFiles.join(", ")}`
    );
  }
  yield* Console.log(
    dim(
      `  It now works only inside envsec shell: other terminals and editors no longer have it.\n  To get it back: envsec -c ${context} file export ${name} --output <path>`
    )
  );
});

const addCommand = Command.make(
  "add",
  // oxlint-disable-next-line sort-keys -- key order sets the argument/flag order in --help
  {
    path: Argument.String("path").pipe(
      Argument.withDescription("A kubeconfig or an SSH private key")
    ),
    name: Flag.String("name").pipe(
      Flag.withAlias("n"),
      Flag.withDescription(
        'Name to store it under (default: "kubeconfig", or the SSH file name)'
      ),
      Flag.optional
    ),
    kubeContext: Flag.String("kube-context").pipe(
      Flag.withDescription("Import only this context of the kubeconfig"),
      Flag.optional
    ),
    force: Flag.Boolean("force").pipe(
      Flag.withAlias("f"),
      Flag.withDescription("Replace a file with the same name"),
      Flag.withDefault(false)
    ),
    removePlaintext: Flag.Boolean("remove-plaintext").pipe(
      Flag.withDescription(
        "Delete the original once the stored copy is checked"
      ),
      Flag.withDefault(false)
    ),
  },
  ({ force, kubeContext, name, path: source, removePlaintext }) =>
    Effect.gen(function* addFile() {
      yield* requireSupportedPlatform;
      const context = yield* requireContext;
      const selected = Option.getOrNull(kubeContext);
      if (removePlaintext && selected !== null) {
        return yield* Effect.fail(
          new Error(
            `--remove-plaintext deletes the whole file, and --kube-context stores only "${selected}". Store it without --remove-plaintext: envsec then shows how to take that context out of the file`
          )
        );
      }
      const content = yield* readSource(source);
      const type = detectType(content);
      const target = yield* validateFileName(
        Option.getOrElse(name, () =>
          type === "kube" ? DEFAULT_KUBE_NAME : path.basename(source)
        )
      );
      if (!(force && fileExists(context, target))) {
        yield* requireFree(context, target, type);
      }
      const imported: Imported =
        type === "kube"
          ? { secret: yield* importKubeconfig(source, selected) }
          : yield* importSshKey(source, content);
      const { secret } = imported;
      yield* saveFile(context, target, secret);
      yield* Console.log(
        `${icons.success} ${TYPE_LABELS[type]} ${bold(`"${target}"`)} stored in context ${bold(`"${context}"`)}`
      );
      yield* Console.log(dim(`  Use it with: envsec -c ${context} shell`));
      if (removePlaintext) {
        yield* removeOriginal(context, target, source, imported);
        return;
      }
      yield* Console.log(
        dim(
          keptNotice({
            context,
            kubeContext: selected,
            name: target,
            secret,
            source,
          })
        )
      );
    })
).pipe(Command.withDescription("Store a kubeconfig or an SSH private key"));

const formatFile = (file: StoredFile): string =>
  `${icons.file} ${file.name}  ${dim(`${TYPE_LABELS[file.type]}  added: ${file.addedAt}`)}`;

const listCommand = Command.make("list", {}, () =>
  Effect.gen(function* listHandler() {
    const context = yield* optionalContext;
    const contexts = Option.isSome(context)
      ? [context.value]
      : yield* listFileContexts();
    const files = (yield* Effect.forEach(contexts, (name) => listFiles(name), {
      concurrency: 1,
    })).flat();
    if (yield* isJsonOutput) {
      yield* Console.log(JSON.stringify(files));
      return;
    }
    if (files.length === 0) {
      yield* Console.log(`${icons.empty} No files found.`);
      return;
    }
    for (const name of new Set(files.map((file) => file.context))) {
      yield* Console.log(`${icons.folder} ${bold(name)}`);
      for (const file of files.filter((item) => item.context === name)) {
        yield* Console.log(`  ${formatFile(file)}`);
      }
    }
  })
).pipe(Command.withDescription("List the files of a context, or all of them"));

const exportCommand = Command.make(
  "export",
  // oxlint-disable-next-line sort-keys -- key order sets the argument/flag order in --help
  {
    name: nameArg,
    output: Flag.String("output").pipe(
      Flag.withAlias("o"),
      Flag.withDescription("File to write (it must not exist)")
    ),
  },
  ({ name, output }) =>
    Effect.gen(function* exportFile() {
      const context = yield* requireContext;
      const { secret } = yield* openFile(context, name);
      if (existsSync(output)) {
        return yield* new FileAccessError({
          message: `${output} already exists`,
          path: output,
        });
      }
      const content =
        secret.type === "kube"
          ? `${JSON.stringify(secret.config, null, 2)}\n`
          : secret.key;
      yield* Effect.try({
        catch: () =>
          new FileAccessError({
            message: `Cannot write ${output}`,
            path: output,
          }),
        try: () => writePrivateFile(output, content),
      });
      yield* Console.log(
        `${icons.save} ${bold(`"${name}"`)} written to ${output} ${dim("(in clear)")}`
      );
    })
).pipe(Command.withDescription("Write a file back to disk, in clear"));

const rmCommand = Command.make(
  "rm",
  // oxlint-disable-next-line sort-keys -- key order sets the argument/flag order in --help
  {
    name: nameArg,
    yes: Flag.Boolean("yes").pipe(
      Flag.withAlias("y"),
      Flag.withDescription("Skip confirmation prompt"),
      Flag.withDefault(false)
    ),
  },
  ({ name, yes }) =>
    Effect.gen(function* rmHandler() {
      const context = yield* requireContext;
      if (!fileExists(context, name)) {
        return yield* new FileAccessError({
          message: `No file "${name}" in context "${context}"`,
          path: name,
        });
      }
      const confirmed =
        yes ||
        (yield* readConfirmation(
          `${icons.warning} Delete file ${bold(`"${name}"`)} from context ${bold(`"${context}"`)}? If the original is gone, export it first.`
        ));
      if (!confirmed) {
        yield* Console.log(`${icons.cancel} Cancelled.`);
        return;
      }
      yield* removeFile(context, name);
      yield* Console.log(
        `${icons.trash} File ${bold(`"${name}"`)} removed from context ${bold(`"${context}"`)}`
      );
    })
).pipe(Command.withDescription("Delete a stored file"));

export const fileCommand = Command.make("file").pipe(
  Command.withDescription(
    "Experimental: credential files for envsec shell (kubeconfig, SSH keys)"
  ),
  Command.withSubcommands([addCommand, listCommand, exportCommand, rmCommand])
);

/**
 * The files to use in `envsec shell`. None while secrets are scrambled: a
 * decoy was read, and a wrong value would only make a broken file.
 */
export const filesForShell = Effect.fn("filesForShell")(function* filesForShell(
  context: string
) {
  const stored = yield* listFiles(context);
  if (stored.length === 0) {
    return { files: [], withheld: false };
  }
  const { alerts } = yield* SecretStore;
  if ((yield* alerts.scrambling()) !== null) {
    return { files: [], withheld: true };
  }
  return { files: yield* openFiles(context), withheld: false };
});
