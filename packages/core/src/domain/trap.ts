import { createHash, randomBytes } from "node:crypto";

import { Schema } from "effect";

import { ContextName } from "./context-name.js";

export const trapTemplates = ["aws", "github", "stripe", "postgres"] as const;
export const TrapTemplate = Schema.Literals(trapTemplates);
export type TrapTemplateName = typeof TrapTemplate.Type;

export const TrapRecord = Schema.Struct({
  context: ContextName,
  id: Schema.String.check(Schema.isUUID()),
  template: TrapTemplate,
  visible: Schema.Boolean,
});

export type Trap = typeof TrapRecord.Type;

export const TrapOperation = Schema.Literals([
  "core",
  "get",
  "env",
  "env-file",
  "share",
  "shell",
  "run",
  "cmd run",
  "sdk.get",
  "sdk.loadAll",
  "tui.reveal",
  "tui.export",
  "copy",
  "move",
  "rename",
  "trap add",
  "trap list",
  "trap remove",
  "trap test",
]);

export type ReadOperation = Exclude<
  typeof TrapOperation.Type,
  `trap ${string}`
>;

export const TrapEvent = Schema.Struct({
  at: Schema.String,
  context: Schema.NullOr(ContextName),
  cwd: Schema.String,
  key: Schema.NullOr(Schema.String),
  kind: Schema.Literals(["read", "admin", "test"]),
  operation: TrapOperation,
  pid: Schema.Number,
  ppid: Schema.Number,
  processes: Schema.Array(Schema.String),
});

export type TrapLogEntry = typeof TrapEvent.Type;

export const fingerprint = (value: string) =>
  createHash("sha256").update(value).digest("hex");

const token = (bytes: number) => randomBytes(bytes).toString("hex");

// Generated locally. No API calls, real hostnames or provisioned accounts.
export const generateTrap = (
  template: TrapTemplateName
): Record<string, string> => {
  switch (template) {
    case "aws": {
      return {
        "aws.access.key.id": `AKIA${token(8).toUpperCase()}`,
        "aws.secret.access.key": randomBytes(30).toString("base64"),
      };
    }
    case "github": {
      return { "github.token": `ghp_${token(18)}` };
    }
    case "stripe": {
      return { "stripe.secret.key": `sk_live_${token(16)}` };
    }
    case "postgres": {
      return {
        "database.url": `postgresql://admin:${token(20)}@db.prod.invalid:5432/app`,
      };
    }
    default: {
      throw new Error("Unknown trap template");
    }
  }
};

const AwsCanary = Schema.Struct({
  AWS_ACCESS_KEY_ID: Schema.String.check(
    Schema.isPattern(/^AKIA[A-Z0-9]{16}$/u)
  ),
  AWS_SECRET_ACCESS_KEY: Schema.String.check(
    Schema.isPattern(/^[A-Za-z0-9/+]{40}$/u)
  ),
});

export const decodeAwsCanary = (input: string): Record<string, string> => {
  const pair = Schema.decodeUnknownSync(Schema.fromJsonString(AwsCanary))(
    input,
    {
      onExcessProperty: "error",
    }
  );
  return {
    "aws.access.key.id": pair.AWS_ACCESS_KEY_ID,
    "aws.secret.access.key": pair.AWS_SECRET_ACCESS_KEY,
  };
};
