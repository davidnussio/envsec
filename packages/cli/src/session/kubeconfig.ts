/**
 * EXPERIMENTAL: the kubeconfig seen inside `envsec shell`. It has clusters and
 * contexts but no credentials: each user asks envsec for its own.
 */
import { Option, Schema } from "effect";

const Credential = Schema.Struct({
  "client-certificate-data": Schema.optionalKey(Schema.String),
  "client-key-data": Schema.optionalKey(Schema.String),
  token: Schema.optionalKey(Schema.String),
});

const NamedUser = Schema.Struct({
  name: Schema.String,
  user: Schema.NullishOr(Schema.Record(Schema.String, Schema.Unknown)),
});

const NamedContext = Schema.Struct({
  context: Schema.Struct({ user: Schema.String }),
  name: Schema.String,
});

const decodeUsers = Schema.decodeUnknownOption(Schema.Array(NamedUser));
const decodeContexts = Schema.decodeUnknownOption(Schema.Array(NamedContext));
const decodeCredential = Schema.decodeUnknownOption(Credential);

const CREDENTIAL_FIELDS = new Set(Object.keys(Credential.fields));
/** Old ways to log in that the generated kubeconfig cannot pass on. */
const UNSUPPORTED_FIELDS = ["auth-provider", "password", "username"] as const;

const EXEC_API_VERSION = "client.authentication.k8s.io/v1";

/** What kubectl reads from a credential plugin. */
export interface ExecStatus {
  readonly clientCertificateData?: string;
  readonly clientKeyData?: string;
  readonly token?: string;
}

export interface SplitKubeconfig {
  /** The kubeconfig without credentials. */
  readonly config: Record<string, unknown>;
  /** Credentials by user name. */
  readonly credentials: ReadonlyMap<string, ExecStatus>;
}

export type UsersCheck =
  | { readonly ok: true }
  | { readonly message: string; readonly ok: false };

const usersOf = (config: Record<string, unknown>) =>
  Option.getOrNull(decodeUsers(config.users ?? []));

const fromBase64 = (text: string): string =>
  Buffer.from(text, "base64").toString("utf-8");

const toStatus = (user: Record<string, unknown>): ExecStatus | null => {
  const credential = Option.getOrNull(decodeCredential(user));
  if (!credential) {
    return null;
  }
  const certificate = credential["client-certificate-data"];
  const key = credential["client-key-data"];
  const hasCertificate = Boolean(certificate && key);
  if (!(credential.token || hasCertificate)) {
    return null;
  }
  return {
    ...(credential.token ? { token: credential.token } : {}),
    ...(certificate && key
      ? {
          clientCertificateData: fromBase64(certificate),
          clientKeyData: fromBase64(key),
        }
      : {}),
  };
};

/** The user that context `name` logs in with, when the context is there. */
export const userOfContext = (
  config: Record<string, unknown>,
  name: string
): string | null =>
  Option.getOrNull(decodeContexts(config.contexts ?? []))?.find(
    (entry) => entry.name === name
  )?.context.user ?? null;

/** Whether every user can be used from the shell, and at least one exists. */
export const checkUsers = (config: Record<string, unknown>): UsersCheck => {
  const users = usersOf(config);
  if (!users || users.length === 0) {
    return { message: "it has no users", ok: false };
  }
  for (const { name, user } of users) {
    if (user?.tokenFile !== undefined) {
      return {
        message: `user "${name}" reads its token from another file ("tokenFile"), which would stay in clear (import one context with --kube-context)`,
        ok: false,
      };
    }
    const field = UNSUPPORTED_FIELDS.find((key) => user?.[key] !== undefined);
    if (field) {
      return {
        message: `user "${name}" logs in with "${field}", which is not supported (import one context with --kube-context)`,
        ok: false,
      };
    }
  }
  return { ok: true };
};

/**
 * Take the credentials out of `config`. `helper` is the command kubectl runs
 * to ask for them; the user name is added as its last argument. Users that
 * already have a plugin, such as the ones of cloud providers, stay as they are.
 */
export const splitKubeconfig = (
  config: Record<string, unknown>,
  helper: { readonly args: readonly string[]; readonly command: string }
): SplitKubeconfig => {
  const credentials = new Map<string, ExecStatus>();
  const users = (usersOf(config) ?? []).map(({ name, user }) => {
    const status = user ? toStatus(user) : null;
    const rest = Object.fromEntries(
      Object.entries(user ?? {}).filter(([key]) => !CREDENTIAL_FIELDS.has(key))
    );
    if (!status) {
      return { name, user: rest };
    }
    credentials.set(name, status);
    return {
      name,
      user: {
        ...rest,
        exec: {
          apiVersion: EXEC_API_VERSION,
          args: [...helper.args, name],
          command: helper.command,
          interactiveMode: "Never",
        },
      },
    };
  });
  return { config: { ...config, users }, credentials };
};
