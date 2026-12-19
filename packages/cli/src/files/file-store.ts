/**
 * EXPERIMENTAL: where credential files live. They sit in a folder next to the
 * database and not inside it, so trying this out (or dropping it) changes
 * nothing for the released envsec.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

import {
  FileAccessError,
  KeychainAccess,
  writePrivateFile,
} from "@envsec/core";
import { Effect } from "effect";

import { resolveDbPath } from "../db-path.js";
import {
  decryptFile,
  encryptFile,
  newFileId,
  newFileKey,
  parseEncryptedFile,
} from "./file-secret.js";
import type { EncryptedFileValue, FileSecretValue } from "./file-secret.js";

const PRIVATE_DIRECTORY_MODE = 0o700;
const EXTENSION = ".enc";
const NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/u;

export interface StoredFile {
  readonly addedAt: string;
  readonly context: string;
  readonly name: string;
  readonly type: "kube" | "ssh";
}

export interface OpenedFile extends StoredFile {
  readonly secret: FileSecretValue;
}

const filesRoot = (): string => `${resolveDbPath()}.files`;

const filePath = (context: string, name: string): string =>
  path.join(filesRoot(), context, `${name}${EXTENSION}`);

/** Not `envsec.<context>`: a file key can never collide with a secret. */
const keyService = (context: string): string => `envsec-file.${context}`;
const keyAccount = (name: string, id: string): string => `${name}-${id}`;

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const attempt = <A>(target: string, action: string, run: () => A) =>
  Effect.try({
    catch: (error) =>
      new FileAccessError({
        message: `Cannot ${action}: ${messageOf(error)}`,
        path: target,
      }),
    try: run,
  });

export const validateFileName = Effect.fn("validateFileName")(
  function* validateFileName(name: string) {
    if (!NAME_PATTERN.test(name)) {
      return yield* new FileAccessError({
        message: `File name "${name}" is invalid: use letters, digits, hyphens and underscores (pass another one with --name)`,
        path: name,
      });
    }
    return name;
  }
);

const readEncrypted = Effect.fn("readEncrypted")(function* readEncrypted(
  context: string,
  name: string
) {
  yield* validateFileName(name);
  const target = filePath(context, name);
  if (!existsSync(target)) {
    return yield* new FileAccessError({
      message: `No file "${name}" in context "${context}". See: envsec -c ${context} file list`,
      path: target,
    });
  }
  const file = parseEncryptedFile(
    yield* attempt(target, `read file "${name}"`, () =>
      readFileSync(target, "utf-8")
    )
  );
  if (!file) {
    return yield* new FileAccessError({
      message: `File "${name}" in context "${context}" is damaged`,
      path: target,
    });
  }
  return file;
});

const listNames = (directory: string): string[] =>
  existsSync(directory) ? readdirSync(directory).toSorted() : [];

/** The files of a context, without opening them. */
export const listFiles = Effect.fn("listFiles")(function* listFiles(
  context: string
) {
  const directory = path.join(filesRoot(), context);
  const names = yield* attempt(directory, "list the files", () =>
    listNames(directory)
      .filter((entry) => entry.endsWith(EXTENSION))
      .map((entry) => entry.slice(0, -EXTENSION.length))
  );
  return yield* Effect.forEach(
    names,
    (name) =>
      readEncrypted(context, name).pipe(
        Effect.map(({ addedAt, type }): StoredFile => ({
          addedAt,
          context,
          name,
          type,
        }))
      ),
    { concurrency: 1 }
  );
});

export const listFileContexts = () =>
  attempt(filesRoot(), "list the files", () => listNames(filesRoot()));

const decrypt = Effect.fnUntraced(function* decrypt(
  context: string,
  name: string,
  file: EncryptedFileValue,
  key: string
) {
  return yield* Effect.try({
    // Never pass on the cause: it could quote the content.
    catch: () =>
      new FileAccessError({
        message: `File "${name}" in context "${context}" cannot be decrypted: it was changed, or its key was`,
        path: filePath(context, name),
      }),
    try: () => decryptFile({ context, file, key, name }),
  });
});

const readKey = Effect.fnUntraced(function* readKey(
  context: string,
  name: string,
  id: string
) {
  const account = keyAccount(name, id);
  const keychain = yield* KeychainAccess;
  return yield* keychain.get(keyService(context), account).pipe(
    Effect.catchTag("SecretNotFoundError", () =>
      Effect.fail(
        new FileAccessError({
          message: `The key of file "${name}" in context "${context}" is missing from the OS keychain: add the file again with --force`,
          path: filePath(context, name),
        })
      )
    )
  );
});

export const openFile = Effect.fn("openFile")(function* openFile(
  context: string,
  name: string
) {
  const file = yield* readEncrypted(context, name);
  const key = yield* readKey(context, name, file.id);
  const opened: OpenedFile = {
    addedAt: file.addedAt,
    context,
    name,
    secret: yield* decrypt(context, name, file, key),
    type: file.type,
  };
  return opened;
});

export const openFiles = Effect.fn("openFiles")(function* openFiles(
  context: string
) {
  const files = yield* listFiles(context);
  return yield* Effect.forEach(files, ({ name }) => openFile(context, name), {
    concurrency: 1,
  });
});

export const fileExists = (context: string, name: string): boolean =>
  existsSync(filePath(context, name));

const removeKey = Effect.fnUntraced(function* removeKey(
  context: string,
  name: string,
  id: string
) {
  const keychain = yield* KeychainAccess;
  yield* keychain
    .remove(keyService(context), keyAccount(name, id))
    .pipe(Effect.ignore);
});

/**
 * Store `secret`, replacing a file of the same name. It is read back and
 * compared: after this, the original can go.
 */
export const saveFile = Effect.fn("saveFile")(function* saveFile(
  context: string,
  name: string,
  secret: FileSecretValue
) {
  yield* validateFileName(name);
  const target = filePath(context, name);
  const previous = fileExists(context, name)
    ? yield* readEncrypted(context, name).pipe(Effect.orElseSucceed(() => null))
    : null;
  const id = newFileId();
  const key = newFileKey();
  const keychain = yield* KeychainAccess;
  yield* keychain.set(keyService(context), keyAccount(name, id), key);
  // Check the key before the previous version is replaced.
  if ((yield* readKey(context, name, id)) !== key) {
    return yield* new FileAccessError({
      message: "The OS keychain did not return the key it was given",
      path: target,
    });
  }
  yield* attempt(target, `write file "${name}"`, () => {
    mkdirSync(path.dirname(target), {
      mode: PRIVATE_DIRECTORY_MODE,
      recursive: true,
    });
    writePrivateFile(
      target,
      encryptFile({
        addedAt: new Date().toISOString(),
        context,
        id,
        key,
        name,
        secret,
      })
    );
  }).pipe(Effect.tapError(() => removeKey(context, name, id)));
  const stored = yield* openFile(context, name);
  if (!isDeepStrictEqual(stored.secret, secret)) {
    return yield* new FileAccessError({
      message: `The stored copy of file "${name}" does not match the original`,
      path: target,
    });
  }
  if (previous) {
    yield* removeKey(context, name, previous.id);
  }
});

export const removeFile = Effect.fn("removeFile")(function* removeFile(
  context: string,
  name: string
) {
  const file = yield* readEncrypted(context, name);
  const target = filePath(context, name);
  yield* attempt(target, `delete file "${name}"`, () => {
    rmSync(target);
    if (listNames(path.dirname(target)).length === 0) {
      rmSync(path.dirname(target), { recursive: true });
    }
  });
  yield* removeKey(context, name, file.id);
});
