import { existsSync } from "node:fs";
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
  importKubeconfig,
  importSshKey,
  readSource,
} from "../files/import-file.js";
import { readConfirmation } from "./prompt.js";
import { isJsonOutput, optionalContext, requireContext } from "./root.js";

const DEFAULT_KUBE_NAME = "kubeconfig";
const TYPE_LABELS = { kube: "kubeconfig", ssh: "SSH key" } as const;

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

/**
 * Replacing a kubeconfig updates its credentials, not who may use them. A
 * previous version that cannot be opened must not get in the way: replacing
 * it is how the user repairs it.
 */
const keepAllowedPrograms = Effect.fn("keepAllowedPrograms")(
  function* keepAllowedPrograms(
    context: string,
    name: string,
    imported: FileSecretValue
  ) {
    if (imported.type !== "kube" || !fileExists(context, name)) {
      return imported;
    }
    const previous = yield* openFile(context, name).pipe(
      Effect.orElseSucceed(() => null)
    );
    return previous?.secret.type === "kube"
      ? { ...imported, allow: previous.secret.allow }
      : imported;
  }
);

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
  },
  ({ force, kubeContext, name, path: source }) =>
    Effect.gen(function* addFile() {
      yield* requireSupportedPlatform;
      const context = yield* requireContext;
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
      const imported =
        type === "kube"
          ? yield* importKubeconfig(source, Option.getOrNull(kubeContext))
          : yield* importSshKey(source, content);
      const secret = yield* keepAllowedPrograms(context, target, imported);
      yield* saveFile(context, target, secret);
      yield* Console.log(
        `${icons.success} ${TYPE_LABELS[type]} ${bold(`"${target}"`)} stored in context ${bold(`"${context}"`)}`
      );
      if (secret.type === "kube") {
        yield* Console.log(dim(`  Can be used by: ${secret.allow.join(", ")}`));
      }
      yield* Console.log(
        dim(
          `  Use it with: envsec -c ${context} shell\n  ${source} is unchanged and still readable by every program you run.`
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

const allowCommand = Command.make(
  "allow",
  // oxlint-disable-next-line sort-keys -- key order sets the argument order
  {
    name: nameArg,
    program: Argument.String("program").pipe(
      Argument.withDescription("A command name, or the path of a program")
    ),
  },
  ({ name, program }) =>
    Effect.gen(function* allowProgram() {
      const context = yield* requireContext;
      const { secret } = yield* openFile(context, name);
      if (secret.type !== "kube") {
        return yield* Effect.fail(
          new Error(
            "Only a kubeconfig has a list of programs: an SSH key is used through the agent"
          )
        );
      }
      const allow = [...new Set([...secret.allow, program])];
      yield* saveFile(context, name, { ...secret, allow });
      yield* Console.log(
        `${icons.success} ${bold(`"${name}"`)} can be used by: ${allow.join(", ")}\n${dim("  Open a new envsec shell for this to apply.")}`
      );
    })
).pipe(Command.withDescription("Let one more program use a kubeconfig"));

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
  Command.withSubcommands([
    addCommand,
    listCommand,
    allowCommand,
    exportCommand,
    rmCommand,
  ])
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
