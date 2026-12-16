import { createHmac, randomBytes, randomInt } from "node:crypto";
import { crc32 } from "node:zlib";

import { Schema } from "effect";

import { BASE32, BASE62, githubChecksum } from "./alphabets.js";

export const trapTemplates = ["aws", "github", "stripe", "postgres"] as const;
export type TrapTemplateName = (typeof trapTemplates)[number];

/**
 * Every row of the metadata store carries a tag. For an ordinary secret it is
 * random; for a decoy it is this digest, keyed by the decoy's own value. The
 * two look alike, so the database never says which secrets are decoys: that
 * takes the value, and reading the value through envsec raises the alert.
 *
 * The context and key are part of the digest so copies of one decoy do not
 * share a tag, which random tags never do.
 */
export const trapTag = (context: string, key: string, value: string): string =>
  createHmac("sha256", value).update(`${context}\n${key}`).digest("hex");

/** A tag with the same shape as `trapTag`, for an ordinary secret. */
export const randomTag = (): string => randomBytes(32).toString("hex");

// ── Synthetic credentials ───────────────────────────────────────────
// Generated locally: no API calls and no provisioned accounts. They follow
// the format of the real ones, so a scanner or a reader cannot dismiss them.

const AWS_ID_LENGTH = 16;
const AWS_SECRET_BYTES = 30;
const GITHUB_RANDOM_LENGTH = 30;
const STRIPE_RANDOM_LENGTH = 97;
const POSTGRES_PASSWORD_LENGTH = 28;

const pick = <A>(choices: readonly [A, ...A[]]): A =>
  choices[randomInt(choices.length)] ?? choices[0];

const randomText = (alphabet: string, length: number): string =>
  Array.from({ length }, () => alphabet[randomInt(alphabet.length)] ?? "").join(
    ""
  );

const githubToken = (): string => {
  const random = randomText(BASE62, GITHUB_RANDOM_LENGTH);
  return `ghp_${random}${githubChecksum(crc32(random))}`;
};

/** `.internal` is reserved for private networks: it has no public DNS. */
const postgresUrl = (): string => {
  const user = pick(["app", "admin", "postgres", "service"]);
  const host = pick(["db", "db-prod", "postgres", "pg-primary", "rds-main"]);
  const database = pick(["app", "main", "production", "core"]);
  const password = randomText(BASE62, POSTGRES_PASSWORD_LENGTH);
  return `postgresql://${user}:${password}@${host}.internal:5432/${database}`;
};

export const generateTrap = (
  template: TrapTemplateName
): Record<string, string> => {
  switch (template) {
    case "aws": {
      return {
        "aws.access.key.id": `AKIA${randomText(BASE32, AWS_ID_LENGTH)}`,
        "aws.secret.access.key":
          randomBytes(AWS_SECRET_BYTES).toString("base64"),
      };
    }
    case "github": {
      return { "github.token": githubToken() };
    }
    case "stripe": {
      return {
        "stripe.secret.key": `sk_live_51${randomText(BASE62, STRIPE_RANDOM_LENGTH)}`,
      };
    }
    case "postgres": {
      return { "database.url": postgresUrl() };
    }
    default: {
      throw new Error("Unknown trap template");
    }
  }
};

// ── Imported AWS canary ─────────────────────────────────────────────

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
    { onExcessProperty: "error" }
  );
  return {
    "aws.access.key.id": pair.AWS_ACCESS_KEY_ID,
    "aws.secret.access.key": pair.AWS_SECRET_ACCESS_KEY,
  };
};
