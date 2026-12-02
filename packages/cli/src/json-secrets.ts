/**
 * The JSON input read by `envsec load`: an object mapping keys to secret
 * values, e.g. `{ "api.token": "abc", "db": { "password": "xyz" } }`.
 *
 * Keys are used as written (no `API_TOKEN` → `api.token` mapping, unlike
 * dotenv names). Nested objects are flattened with dots, so the example
 * above yields `api.token` and `db.password`. Numbers and booleans are
 * stored as their text; null and arrays are rejected.
 *
 * The payload written by `envsec --json share` is accepted too:
 * `{ "context": "...", "secrets": [{ "key": "...", "value": "..." }] }`.
 */

export interface JsonSecretEntry {
  readonly key: string;
  readonly value: string;
}

export type JsonSecretsResult =
  | { readonly entries: JsonSecretEntry[]; readonly ok: true }
  | { readonly message: string; readonly ok: false };

const byteOrderMark = /^﻿/u;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const typeName = (value: unknown): string => {
  if (value === null) {
    return "null";
  }
  return Array.isArray(value) ? "array" : typeof value;
};

const isKeyValue = (item: unknown): item is JsonSecretEntry =>
  isPlainObject(item) &&
  typeof item.key === "string" &&
  typeof item.value === "string";

/** The entries of a `share --json` payload, or null for any other object. */
const sharePayloadEntries = (
  data: Record<string, unknown>
): JsonSecretEntry[] | null => {
  const { secrets } = data;
  if (!(Array.isArray(secrets) && secrets.every(isKeyValue))) {
    return null;
  }
  return secrets.map(({ key, value }) => ({ key, value }));
};

/** Flatten `object` into `entries`; keys with unsupported values go to `rejected`. */
const collect = (
  object: Record<string, unknown>,
  prefix: string,
  entries: JsonSecretEntry[],
  rejected: string[]
): void => {
  for (const [name, value] of Object.entries(object)) {
    const key = prefix === "" ? name : `${prefix}.${name}`;
    if (typeof value === "string") {
      entries.push({ key, value });
    } else if (typeof value === "number" || typeof value === "boolean") {
      entries.push({ key, value: String(value) });
    } else if (isPlainObject(value)) {
      collect(value, key, entries, rejected);
    } else {
      rejected.push(`"${key}" (${typeName(value)})`);
    }
  }
};

export const parseJsonSecrets = (content: string): JsonSecretsResult => {
  let data: unknown;
  try {
    data = JSON.parse(content.replace(byteOrderMark, ""));
  } catch {
    // The parser's own message quotes the input, which holds secrets.
    return { message: "not valid JSON", ok: false };
  }

  if (!isPlainObject(data)) {
    return {
      message: `expected a JSON object like { "key": "secret" }, got ${typeName(data)}`,
      ok: false,
    };
  }

  const shared = sharePayloadEntries(data);
  if (shared) {
    return { entries: shared, ok: true };
  }

  const entries: JsonSecretEntry[] = [];
  const rejected: string[] = [];
  collect(data, "", entries, rejected);

  if (rejected.length > 0) {
    return {
      message: `values must be strings, numbers, booleans or nested objects — unsupported: ${rejected.join(", ")}`,
      ok: false,
    };
  }
  return { entries, ok: true };
};

/** Whether `content` looks like a JSON object rather than a dotenv file. */
export const looksLikeJson = (content: string): boolean =>
  content.replace(byteOrderMark, "").trimStart().startsWith("{");
