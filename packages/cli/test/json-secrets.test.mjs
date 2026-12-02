import assert from "node:assert/strict";
import test from "node:test";

import { looksLikeJson, parseJsonSecrets } from "../dist/json-secrets.js";

const UNSUPPORTED_PATTERN =
  /unsupported: "db\.port" \(null\), "list" \(array\)/u;
const OBJECT_EXPECTED_PATTERN = /expected a JSON object/u;

test("reads a flat object of keys and values", () => {
  const result = parseJsonSecrets('{ "api.token": "abc", "DB_URL": "x=y" }');
  assert.deepEqual(result, {
    entries: [
      { key: "api.token", value: "abc" },
      { key: "DB_URL", value: "x=y" },
    ],
    ok: true,
  });
});

test("flattens nested objects with dots and stringifies scalars", () => {
  const result = parseJsonSecrets(
    JSON.stringify({ db: { password: "s3cret", pool: { size: 5 } }, on: true })
  );
  assert.deepEqual(result.entries, [
    { key: "db.password", value: "s3cret" },
    { key: "db.pool.size", value: "5" },
    { key: "on", value: "true" },
  ]);
});

test("keeps values byte for byte, including empty and multi-line ones", () => {
  const value = 'line1\nline2 "quoted" \\ $HOME ✓';
  const result = parseJsonSecrets(JSON.stringify({ empty: "", tricky: value }));
  assert.deepEqual(result.entries, [
    { key: "empty", value: "" },
    { key: "tricky", value },
  ]);
});

test("accepts a UTF-8 byte order mark", () => {
  const result = parseJsonSecrets('﻿{"a":"b"}');
  assert.deepEqual(result.entries, [{ key: "a", value: "b" }]);
});

test("reads the payload written by share --json", () => {
  const result = parseJsonSecrets(
    JSON.stringify({
      context: "myapp.dev",
      secrets: [{ key: "api.token", value: "abc" }],
    })
  );
  assert.deepEqual(result.entries, [{ key: "api.token", value: "abc" }]);
});

test("rejects null and array values, naming every offending key", () => {
  const result = parseJsonSecrets(
    JSON.stringify({ db: { port: null }, list: [1], ok: "fine" })
  );
  assert.equal(result.ok, false);
  assert.match(result.message, UNSUPPORTED_PATTERN);
});

test("rejects input that is not a JSON object", () => {
  for (const content of ["[]", '"text"', "42", "null"]) {
    const result = parseJsonSecrets(content);
    assert.equal(result.ok, false);
    assert.match(result.message, OBJECT_EXPECTED_PATTERN);
  }
});

test("never echoes the input when the JSON is malformed", () => {
  const result = parseJsonSecrets('{ "api.token": "hunter2-very-secret" ');
  assert.equal(result.ok, false);
  assert.equal(result.message, "not valid JSON");
});

test("tells JSON objects from dotenv content", () => {
  assert.equal(looksLikeJson('  \n{ "a": "b" }'), true);
  assert.equal(looksLikeJson('﻿{"a":"b"}'), true);
  assert.equal(looksLikeJson("API_TOKEN=abc\n"), false);
  assert.equal(looksLikeJson("# comment\nA={json}"), false);
});
