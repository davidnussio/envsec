/**
 * See what reading a decoy does to the real secrets.
 *
 *   node packages/cli/test/honeypot-check.mjs              store fake secrets, print them
 *   node packages/cli/test/honeypot-check.mjs --read-trap  read the decoy, print them again
 *   node packages/cli/test/honeypot-check.mjs --restore    return the real values again
 *   node packages/cli/test/honeypot-check.mjs --reset      delete everything
 *
 * The state lives in a temporary directory between runs, with a simulated
 * keychain: your own secrets are never read and no alert window opens.
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { generateTrap } from "../../core/dist/domain/trap.js";

const CONTEXT = "shop.prod";
const DECOY = "aws.prod-admin";
const DECOY_KEY = "aws.access.key.id";

const { values: flags } = parseArgs({
  options: {
    "read-trap": { default: false, type: "boolean" },
    reset: { default: false, type: "boolean" },
    restore: { default: false, type: "boolean" },
  },
});

const cli = fileURLToPath(new URL("e2e-main.mjs", import.meta.url));
const directory = path.join(tmpdir(), "envsec-honeypot-check");
const insertedPath = path.join(directory, "inserted.json");

const print = (text) => process.stdout.write(`${text}\n`);

const envsec = (args, input) => {
  const result = spawnSync(process.execPath, [cli, ...args], {
    encoding: "utf-8",
    env: {
      ...process.env,
      ENVSEC_CONTEXT: "",
      ENVSEC_DB: path.join(directory, "store.sqlite"),
      ENVSEC_E2E_KEYCHAIN: path.join(directory, "keychain.json"),
    },
    input,
  });
  if (result.status !== 0) {
    throw new Error(`envsec ${args.join(" ")} failed: ${result.stderr}`);
  }
  return result.stdout.trim();
};

const insertSecrets = () => {
  mkdirSync(directory, { mode: 0o700, recursive: true });
  const inserted = {
    ...generateTrap("stripe"),
    ...generateTrap("github"),
    ...generateTrap("postgres"),
    "db.password": "Correct-Horse!42",
  };
  for (const [key, value] of Object.entries(inserted)) {
    envsec(["-c", CONTEXT, "add", key, "-v", value]);
  }
  envsec(["trap", "add", DECOY]);
  envsec(["alerts", "scramble", "on"]);
  writeFileSync(insertedPath, JSON.stringify(inserted), { mode: 0o600 });
  print(
    `Stored ${Object.keys(inserted).length} fake secrets in ${CONTEXT} and the decoy ${DECOY}.`
  );
};

/** Print every secret as stored and as envsec returns it. */
const compare = () => {
  const inserted = JSON.parse(readFileSync(insertedPath, "utf-8"));
  let changed = 0;
  for (const [key, value] of Object.entries(inserted)) {
    const returned = envsec(["-c", CONTEXT, "get", "-q", key]);
    const same = returned === value;
    changed += same ? 0 : 1;
    print(
      `\n${key}\n  stored:   ${value}\n  returned: ${returned}\n  ${same ? "same" : "DIFFERENT"}`
    );
  }
  return { changed, total: Object.keys(inserted).length };
};

const isScrambled = () =>
  JSON.parse(envsec(["--json", "alerts"])).scrambledSince !== null;

const main = () => {
  if (flags.reset) {
    rmSync(directory, { force: true, recursive: true });
    print("Test data deleted.");
    return;
  }
  if (!existsSync(insertedPath)) {
    rmSync(directory, { force: true, recursive: true });
    insertSecrets();
  }
  if (flags["read-trap"]) {
    const value = envsec(["-c", DECOY, "get", "-q", DECOY_KEY]);
    print(`Read the decoy ${DECOY}/${DECOY_KEY}: ${value}`);
  }
  if (flags.restore) {
    envsec(["alerts", "restore"], "y\n");
    print("Restored.");
  }

  const scrambled = isScrambled();
  const { changed, total } = compare();
  const expected = scrambled ? total : 0;
  print(
    `\nDecoy read: ${scrambled ? "yes" : "no"}. ${changed} of ${total} secrets returned different.`
  );
  if (changed !== expected) {
    print(`FAILED: expected ${expected}.`);
    process.exitCode = 1;
    return;
  }
  print(
    scrambled
      ? "OK. From now on every run returns the wrong values, until --restore."
      : "OK. Now run it again with --read-trap."
  );
};

main();
