import { Effect, Schema } from "effect";

// ── Events ──────────────────────────────────────────────────────────

export const AlertOperation = Schema.Literals([
  // Reading a decoy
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
  "rescue",
  // Changing a decoy
  "overwrite",
  "delete",
  "trap rm",
  // Alert settings
  "alerts desktop",
  "alerts webhook",
  "alerts scramble",
  "alerts restore",
  "alerts test",
]);

/** What a caller of `SecretStore.get` can be doing with the value. */
export type ReadOperation = Exclude<
  typeof AlertOperation.Type,
  "overwrite" | "delete" | "trap rm" | `alerts ${string}`
>;

export const AlertKind = Schema.Literals([
  // A decoy value was handed out
  "read",
  // A decoy was overwritten, deleted or retired
  "change",
  // `trap rm` was given a name that is not a decoy
  "miss",
  // The alert settings are about to change
  "settings",
  "test",
]);

export const AlertEvent = Schema.Struct({
  at: Schema.String,
  context: Schema.NullOr(Schema.String),
  cwd: Schema.String,
  key: Schema.NullOr(Schema.String),
  kind: AlertKind,
  operation: AlertOperation,
  pid: Schema.Number,
  ppid: Schema.Number,
  processes: Schema.Array(Schema.String),
  /** Present when real secrets were being scrambled at that moment. */
  scrambled: Schema.optionalKey(Schema.Boolean),
});

export type AlertLogEntry = typeof AlertEvent.Type;

const summaries: Record<typeof AlertKind.Type, string> = {
  change: "A decoy was changed or removed",
  miss: "Someone tried to remove a decoy that does not exist",
  read: "A decoy was read",
  settings: "The alert settings are being changed",
  test: "Test alert",
};

/** One line for people. Never holds a value, an argument or a directory. */
export const describeAlert = (event: AlertLogEntry): string => {
  const target = [event.context, event.key].filter(Boolean).join("/");
  const scrambled = event.scrambled
    ? ". Real secrets are returned scrambled until you run envsec alerts restore"
    : "";
  return `${summaries[event.kind]}${target ? `: ${target}` : ""} (${event.operation})${scrambled}`;
};

// ── Settings ────────────────────────────────────────────────────────

export const desktopModes = ["window", "banner", "off"] as const;
export type DesktopMode = (typeof desktopModes)[number];

const isHttpsUrl = (value: string): boolean =>
  URL.canParse(value) && new URL(value).protocol === "https:";

export const WebhookUrl = Schema.String.check(
  Schema.makeFilter(
    (value: string) =>
      isHttpsUrl(value) || "The webhook must be an https:// URL"
  )
);

export const AlertSettings = Schema.Struct({
  desktop: Schema.Literals(desktopModes),
  /** Once a decoy is read, hand out wrong values for the real secrets too. */
  scramble: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(false))
  ),
  webhook: Schema.NullOr(WebhookUrl),
});

export type AlertSettingsShape = typeof AlertSettings.Type;

/** Used when nothing is stored, or what is stored cannot be read. */
export const defaultAlertSettings: AlertSettingsShape = {
  desktop: "window",
  scramble: false,
  webhook: null,
};
