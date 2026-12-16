// Runs with the isolated E2E keychain: the user's own contexts are never read.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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

const run = (...args) => {
  const { status, stderr, stdout } = spawnSync(
    process.execPath,
    [cli, ...args],
    { encoding: "utf-8", env }
  );
  return { output: `${stdout}${stderr}`.trim(), status };
};
const show = (...args) => {
  const result = run(...args);
  process.stdout.write(`\n$ envsec ${args.join(" ")}\n${result.output}\n`);
  return result;
};
const alerts = () => JSON.parse(run("--json", "alerts", "log").output);

const REAL = "example.dev";
const DECOY = "aws.prod-admin";

try {
  process.stdout.write(
    "Isolated demo with synthetic data. No real alert is shown.\n"
  );
  run("-c", REAL, "add", "api.key", "-v", "demo-only");
  show("trap", "add", DECOY);
  const { output: inventory } = show("list");
  assert.ok(inventory.includes(REAL) && inventory.includes(DECOY));
  show("-c", DECOY, "list");
  assert.deepEqual(alerts(), []);
  process.stdout.write("\nNo alerts yet. Now somebody reads a value.\n");

  const { output: value } = show("-c", DECOY, "get", "aws.access.key.id");
  assert.ok(value.startsWith("AKIA"));
  assert.equal(show("trap", "rm", REAL).status, 1);
  assert.equal(show("trap", "rm", DECOY).status, 0);
  show("alerts", "log");

  const events = alerts();
  assert.deepEqual(
    events.map(({ context, kind }) => [kind, context]),
    [
      ["change", DECOY],
      ["miss", REAL],
      ["read", DECOY],
    ]
  );
  assert.ok(!JSON.stringify(events).includes(value));
} finally {
  rmSync(directory, { force: true, recursive: true });
}
process.stdout.write(
  "\nDemo passed. Temporary database and test keychain removed.\n"
);
