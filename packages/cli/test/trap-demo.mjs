// Run with the isolated E2E keychain. Never enumerate the user's own contexts.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("e2e-main.mjs", import.meta.url));
const directory = mkdtempSync(path.join(tmpdir(), "envsec-trap-demo-"));
const env = {
  ...process.env,
  ENVSEC_CONTEXT: "",
  ENVSEC_DB: path.join(directory, "store.sqlite"),
  ENVSEC_E2E_KEYCHAIN: path.join(directory, "fixture.json"),
};
const run = (...args) =>
  execFileSync(process.execPath, [cli, ...args], {
    encoding: "utf-8",
    env,
  }).trim();
const show = (...args) => {
  const output = run(...args);
  process.stdout.write(`\n$ envsec ${args.join(" ")}\n${output}\n`);
  return output;
};

try {
  process.stdout.write(
    "Isolated demo with synthetic data. Desktop and system notifications are disabled.\n"
  );
  run("-c", "example.dev", "add", "api.key", "-v", "demo-only");
  const hidden = "github.private";
  show("trap", "add", hidden, "--template", "github");
  assert.ok(!show("list").includes(hidden));
  show("trap", "add", "aws.prod-admin", "--template", "aws", "--visible");
  const inventory = JSON.parse(show("--json", "list"));
  assert.deepEqual(inventory, [
    { context: "aws.prod-admin", count: 2 },
    { context: "example.dev", count: 1 },
  ]);
  const [{ context }] = inventory;
  show("-c", context, "list");
  const log = () => JSON.parse(run("--json", "trap", "log"));
  assert.ok(log().every((event) => event.kind !== "read"));
  process.stdout.write(
    "\nNo read alerts yet. Simulating one automated read of the decoy only.\n"
  );
  process.stdout.write(
    `$ envsec -c ${context} get aws.access.key.id\n[value discarded]\n`
  );
  const value = run("-c", context, "get", "aws.access.key.id");
  assert.ok(value.startsWith("AKIA"));
  const events = log();
  assert.equal(events[0].operation, "get");
  assert.equal(events[0].kind, "read");
  assert.equal(events[0].context, context);
  assert.ok(!JSON.stringify(events).includes(value));
  show("trap", "log");
  show("trap", "remove", context);
  show("trap", "remove", hidden);
  assert.ok(!show("list").includes(context));
} finally {
  rmSync(directory, { force: true, recursive: true });
}
process.stdout.write(
  "\nDemo passed. Temporary database and test keychain removed.\n"
);
