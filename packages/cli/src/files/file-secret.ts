/**
 * EXPERIMENTAL (see shell-files-spec.md): credential files kept by envsec, as
 * a typed value and as the encrypted text written to disk.
 *
 * Only the random key goes to the OS credential store, which cannot hold a
 * whole kubeconfig. Everything here is pure, apart from random bytes.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { Option, Schema } from "effect";

/** Programs that may ask for a kube credential, unless the user adds more. */
export const DEFAULT_KUBE_PROGRAMS = ["kubectl", "helm", "k9s"] as const;

const KubeFile = Schema.Struct({
  allow: Schema.Array(Schema.String),
  /** The whole kubeconfig, credentials included. */
  config: Schema.Record(Schema.String, Schema.Unknown),
  type: Schema.Literal("kube"),
});

const SshFile = Schema.Struct({
  /** The private key exactly as it was in the file. */
  key: Schema.String,
  passphrase: Schema.NullOr(Schema.String),
  type: Schema.Literal("ssh"),
});

export const FileSecret = Schema.Union([KubeFile, SshFile]);

export type KubeFileSecret = typeof KubeFile.Type;
export type SshFileSecret = typeof SshFile.Type;
export type FileSecretValue = typeof FileSecret.Type;

const EncryptedFile = Schema.Struct({
  addedAt: Schema.String,
  data: Schema.String,
  /** Names the key in the credential store: two databases never share one. */
  id: Schema.String,
  iv: Schema.String,
  tag: Schema.String,
  type: Schema.Literals(["kube", "ssh"]),
  version: Schema.Literal(1),
});

export type EncryptedFileValue = typeof EncryptedFile.Type;

const ALGORITHM = "aes-256-gcm";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const ID_BYTES = 6;

const decodeSecret = Schema.decodeUnknownSync(
  Schema.fromJsonString(FileSecret)
);
const decodeEncrypted = Schema.decodeUnknownOption(
  Schema.fromJsonString(EncryptedFile)
);

export const newFileKey = (): string =>
  randomBytes(KEY_BYTES).toString("base64");
export const newFileId = (): string => randomBytes(ID_BYTES).toString("hex");

/** Authenticated with the content, so a file cannot pass for another one. */
const identity = (context: string, name: string, id: string, type: string) =>
  Buffer.from([context, name, id, type].join("\n"));

export const encryptFile = (options: {
  readonly addedAt: string;
  readonly context: string;
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly secret: FileSecretValue;
}): string => {
  const { addedAt, context, id, key, name, secret } = options;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, Buffer.from(key, "base64"), iv);
  cipher.setAAD(identity(context, name, id, secret.type));
  const data = Buffer.concat([
    cipher.update(JSON.stringify(secret), "utf-8"),
    cipher.final(),
  ]);
  const file: EncryptedFileValue = {
    addedAt,
    data: data.toString("base64"),
    id,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    type: secret.type,
    version: 1,
  };
  return JSON.stringify(file);
};

/** The readable part of an encrypted file, or null if it is not one. */
export const parseEncryptedFile = (text: string): EncryptedFileValue | null =>
  Option.getOrNull(decodeEncrypted(text));

/** Throws when the key is wrong or anything was changed. */
export const decryptFile = (options: {
  readonly context: string;
  readonly file: EncryptedFileValue;
  readonly key: string;
  readonly name: string;
}): FileSecretValue => {
  const { context, file, key, name } = options;
  const decipher = createDecipheriv(
    ALGORITHM,
    Buffer.from(key, "base64"),
    Buffer.from(file.iv, "base64"),
    { authTagLength: 16 }
  );
  decipher.setAAD(identity(context, name, file.id, file.type));
  decipher.setAuthTag(Buffer.from(file.tag, "base64"));
  const text = Buffer.concat([
    decipher.update(Buffer.from(file.data, "base64")),
    decipher.final(),
  ]).toString("utf-8");
  return decodeSecret(text);
};
