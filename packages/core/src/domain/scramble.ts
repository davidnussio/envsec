import { createHmac } from "node:crypto";
import { crc32 } from "node:zlib";

import { BASE32, BASE62, DIGITS, githubChecksum, UPPER } from "./alphabets.js";

const LOWER = UPPER.toLowerCase();
const LOWER_HEX = `${DIGITS}abcdef`;
const UPPER_HEX = `${DIGITS}ABCDEF`;
const LOWER_ALNUM = `${DIGITS}${LOWER}`;
const UPPER_ALNUM = `${DIGITS}${UPPER}`;

/** From the narrowest: a value keeps looking like the kind of text it was. */
const ALPHABETS = [
  DIGITS,
  LOWER_HEX,
  UPPER_HEX,
  LOWER,
  UPPER,
  LOWER_ALNUM,
  UPPER_ALNUM,
  BASE62,
] as const;

/** What comes before the random part of well-known credentials. */
const PREFIX =
  /^(?:A(?:KIA|SIA)|gh[pousr]_|github_pat_|glpat-|npm_|[prs]k_(?:live|test)_|whsec_|sk-ant-|sk-|xox[abprs]-|SG\.|AIza)/u;
const AWS_KEY_ID = /^A(?:KIA|SIA)[A-Z0-9]{16}$/u;
const GITHUB_TOKEN = /^gh[pousr]_[A-Za-z0-9]{36}$/u;
const GITHUB_CHECKSUM_LENGTH = 6;

const ALNUM = /[\p{L}\p{N}]/gu;
const ALNUM_RUN = /[\p{L}\p{N}]+/gu;
/** Symbols found in passwords. Separators such as `-`, `.` and `/` stay. */
const SYMBOLS = "!@#$%^&*?~";
const SYMBOL = /[!@#$%^&*?~]/gu;
const PERCENT_ENCODED = /%[0-9a-f]{2}/giu;
const PEM_BOUNDARY = /^-----.+-----$/u;
const URL_WITH_HOST = /^[a-z][a-z0-9+.-]*:\/\/\S+$/iu;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const MAX_ATTEMPTS = 16;
const BYTE_VALUES = 256;

type RandomIndex = (length: number) => number;

/**
 * Pseudo-random numbers that depend on the seed and the name of the secret,
 * never on its value: the output cannot give anything about the value away,
 * and stays the same at every read.
 */
const createRandom = (seed: string, name: string): RandomIndex => {
  let block = Buffer.alloc(0);
  let counter = 0;
  let offset = 0;
  const nextByte = (): number => {
    if (offset >= block.length) {
      block = createHmac("sha256", seed).update(`${counter}\n${name}`).digest();
      counter += 1;
      offset = 0;
    }
    const byte = block[offset] ?? 0;
    offset += 1;
    return byte;
  };
  return (length) => {
    // Reject the last partial range, so every index is equally likely.
    const limit = BYTE_VALUES - (BYTE_VALUES % length);
    let byte = nextByte();
    while (byte >= limit) {
      byte = nextByte();
    }
    return byte % length;
  };
};

const alphabetOf = (text: string): string => {
  const characters = text.match(ALNUM) ?? [];
  return (
    ALPHABETS.find((alphabet) =>
      characters.every((character) => alphabet.includes(character))
    ) ?? BASE62
  );
};

const scrambleText = (
  text: string,
  random: RandomIndex,
  alphabet = alphabetOf(text)
): string =>
  text
    .replaceAll(ALNUM, () => alphabet[random(alphabet.length)] ?? "")
    .replaceAll(SYMBOL, () => SYMBOLS[random(SYMBOLS.length)] ?? "");

const scrambleToken = (value: string, random: RandomIndex): string => {
  const prefix = PREFIX.exec(value)?.[0] ?? "";
  const body = scrambleText(
    value.slice(prefix.length),
    random,
    AWS_KEY_ID.test(value) ? BASE32 : undefined
  );
  if (GITHUB_TOKEN.test(value)) {
    const entropy = body.slice(0, -GITHUB_CHECKSUM_LENGTH);
    return `${prefix}${entropy}${githubChecksum(crc32(entropy))}`;
  }
  return `${prefix}${body}`;
};

/**
 * Credentials, host, path and query all change. Only the scheme and the port
 * stay. The new host is under `.internal`, which has no public DNS, so nothing
 * connects to a stranger's server by accident.
 */
const scrambleUrl = (value: string, random: RandomIndex): string | null => {
  if (!(URL_WITH_HOST.test(value) && URL.canParse(value))) {
    return null;
  }
  const url = new URL(value);
  const part = (text: string) =>
    text
      .replaceAll(PERCENT_ENCODED, "x")
      .replaceAll(ALNUM_RUN, (run) => scrambleText(run, random));
  const [label = ""] = url.hostname.split(".");
  const host =
    url.hostname === "" || LOCAL_HOSTS.has(url.hostname)
      ? url.hostname
      : `${scrambleText(label, random, LOWER)}.internal`;
  const credentials = [url.username, url.password]
    .filter((text) => text !== "")
    .map((text) => part(text))
    .join(":");
  const port = url.port === "" ? "" : `:${url.port}`;
  const hasPath = value.slice(value.indexOf("://") + 3).includes("/");
  const path = hasPath ? part(url.pathname) : "";
  return `${url.protocol}//${credentials ? `${credentials}@` : ""}${host}${port}${path}${part(url.search)}${part(url.hash)}`;
};

const scrambleJson = (value: unknown, random: RandomIndex): unknown => {
  if (typeof value === "string") {
    // oxlint-disable-next-line no-use-before-define -- values nest: a string can be a URL or a PEM key
    return scrambleString(value, random);
  }
  if (typeof value === "number") {
    const digits = String(Math.abs(Math.trunc(value)));
    return Number(scrambleText(digits, random, DIGITS));
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrambleJson(item, random));
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        scrambleJson(item, random),
      ])
    );
  }
  return value;
};

const parseJsonObject = (value: string): object | null => {
  if (!(value.startsWith("{") || value.startsWith("["))) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
};

const scrambleString = (value: string, random: RandomIndex): string => {
  const json = parseJsonObject(value);
  if (json) {
    const indent = value.includes("\n") ? 2 : undefined;
    return JSON.stringify(scrambleJson(json, random), null, indent);
  }
  if (value.includes("\n")) {
    return value
      .split("\n")
      .map((line) =>
        PEM_BOUNDARY.test(line.trim()) ? line : scrambleText(line, random)
      )
      .join("\n");
  }
  return scrambleUrl(value, random) ?? scrambleToken(value, random);
};

/**
 * A wrong value that looks right: same kind of credential, same length in most
 * cases. The same secret always gets the same one for a given seed, so reading
 * it twice gives nothing away.
 */
export const scramble = (seed: string, name: string, value: string): string => {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const result = scrambleString(
      value,
      createRandom(seed, `${attempt}\n${name}`)
    );
    if (result !== value) {
      return result;
    }
  }
  // Nothing to replace, such as a value made of symbols only.
  return scrambleText(
    "x".repeat(Math.max(value.length, 1)),
    createRandom(seed, name),
    BASE62
  );
};
