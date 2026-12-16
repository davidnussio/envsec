import { randomBytes } from "node:crypto";

import { Effect, Schema } from "effect";

import { AlertSettings, defaultAlertSettings } from "../domain/alert.js";
import type {
  AlertLogEntry,
  AlertSettingsShape,
  DesktopMode,
} from "../domain/alert.js";
import { decodeValue, encodeValue } from "../domain/encoded-value.js";
import { InvalidKeyError, MetadataStoreError } from "../errors.js";
import { AlertChannels, alertOrigin } from "./alert-channels.js";
import type { KeychainAccess } from "./keychain-access.js";
import type { AlertRepository } from "./metadata-store.js";

/** Contexts are stored under `envsec.<context>`, so no secret can land here. */
const SETTINGS_SERVICE = "envsec";
const SETTINGS_ACCOUNT = "alerts";

/** Accesses to one decoy context within this time share a single notification. */
const QUIET_PERIOD_MS = 60_000;

const SEED_BYTES = 32;

const SettingsJson = Schema.fromJsonString(AlertSettings);

export type DeliveryStatus = "sent" | "failed" | "off";

export interface AlertDelivery {
  readonly desktop: DeliveryStatus;
  readonly systemLog: DeliveryStatus;
  readonly webhook: DeliveryStatus;
}

export interface LoadedAlertSettings {
  /** False when the stored settings cannot be read and defaults are used. */
  readonly readable: boolean;
  readonly settings: AlertSettingsShape;
}

const attempt = (send: () => Promise<boolean>) =>
  Effect.tryPromise(send).pipe(
    Effect.orElseSucceed(() => false),
    Effect.map((sent): DeliveryStatus => (sent ? "sent" : "failed"))
  );

const switchedOff = Effect.succeed<DeliveryStatus>("off");

export const makeAlerts = (
  keychain: KeychainAccess["Service"],
  repo: AlertRepository | undefined
) => {
  // Missing or broken settings must never silence the local alerts.
  const load = Effect.fn("Alerts.load")(function* load() {
    const loaded = yield* keychain.get(SETTINGS_SERVICE, SETTINGS_ACCOUNT).pipe(
      Effect.flatMap((raw) =>
        Schema.decodeUnknownEffect(SettingsJson)(decodeValue(raw))
      ),
      Effect.map((settings): LoadedAlertSettings => ({
        readable: true,
        settings,
      })),
      Effect.catchTag("SecretNotFoundError", () =>
        Effect.succeed<LoadedAlertSettings>({
          readable: true,
          settings: defaultAlertSettings,
        })
      ),
      Effect.orElseSucceed((): LoadedAlertSettings => ({
        readable: false,
        settings: defaultAlertSettings,
      }))
    );
    return loaded;
  });

  /**
   * Record an event and tell the user. Never fails: an error here would tell
   * whoever triggered the alert that there is one.
   */
  const report = Effect.fn("Alerts.report")(function* report(
    details: Pick<AlertLogEntry, "kind" | "operation"> &
      Partial<Pick<AlertLogEntry, "context" | "key">>
  ) {
    const now = Date.now();
    const { settings } = yield* load();
    // First of all: other commands may be reading real secrets right now.
    if (repo && details.kind === "read" && settings.scramble) {
      yield* repo
        .startScrambling({
          seed: randomBytes(SEED_BYTES).toString("hex"),
          since: new Date(now).toISOString(),
        })
        .pipe(Effect.ignore);
    }
    const scrambled = repo
      ? yield* repo.scrambling().pipe(
          Effect.map((state) => state !== null),
          Effect.orElseSucceed(() => false)
        )
      : false;
    const event: AlertLogEntry = {
      at: new Date(now).toISOString(),
      context: details.context ?? null,
      key: details.key ?? null,
      kind: details.kind,
      operation: details.operation,
      ...(yield* Effect.promise(alertOrigin)),
      ...(scrambled ? { scrambled } : {}),
    };
    // Retiring a decoy always notifies, even right after a read.
    const canShare =
      event.kind === "read" ||
      (event.kind === "change" && event.operation !== "trap rm");
    const quietSince = canShare
      ? new Date(now - QUIET_PERIOD_MS).toISOString()
      : null;
    const notify = repo
      ? yield* repo.record(event, quietSince).pipe(
          Effect.map((recorded) => recorded.notify),
          Effect.orElseSucceed(() => true)
        )
      : true;

    const channels = yield* AlertChannels;
    const { desktop, webhook } = settings;
    return yield* Effect.all(
      {
        desktop:
          notify && desktop !== "off"
            ? attempt(() => channels.desktop(event, desktop))
            : switchedOff,
        systemLog: attempt(() => channels.systemLog(event)),
        webhook:
          notify && webhook !== null
            ? attempt(() => channels.webhook(webhook, event))
            : switchedOff,
      },
      { concurrency: "unbounded" }
    ) satisfies Effect.Effect<AlertDelivery>;
  });

  /** Announce a change through the current channels, then store it. */
  const change = Effect.fn("Alerts.change")(function* change(
    operation: "alerts desktop" | "alerts scramble" | "alerts webhook",
    patch: Partial<AlertSettingsShape>
  ) {
    const { settings: current } = yield* load();
    const next = yield* Schema.decodeUnknownEffect(AlertSettings)({
      ...current,
      ...patch,
    }).pipe(
      Effect.mapError(
        () =>
          new InvalidKeyError({
            key: operation,
            message: "The webhook must be a valid https:// URL",
          })
      )
    );
    yield* report({ kind: "settings", operation });
    yield* keychain.set(
      SETTINGS_SERVICE,
      SETTINGS_ACCOUNT,
      encodeValue(JSON.stringify(next))
    );
    return next;
  });

  /** Return the real values again. False when they were not scrambled. */
  const restore = Effect.fn("Alerts.restore")(function* restore() {
    if (!(repo && (yield* repo.scrambling()))) {
      return false;
    }
    yield* report({ kind: "settings", operation: "alerts restore" });
    yield* repo.stopScrambling();
    return true;
  });

  return {
    load,
    log: () =>
      repo
        ? repo.log()
        : Effect.fail(
            new MetadataStoreError({
              message: "This metadata store does not keep alert events",
              operation: "list alert events",
            })
          ),
    report,
    restore,
    scrambling: () => (repo ? repo.scrambling() : Effect.succeed(null)),
    setDesktop: (desktop: DesktopMode) => change("alerts desktop", { desktop }),
    setScramble: (scramble: boolean) => change("alerts scramble", { scramble }),
    setWebhook: (webhook: string | null) =>
      change("alerts webhook", { webhook }),
    test: () => report({ kind: "test", operation: "alerts test" }),
  };
};

export type Alerts = ReturnType<typeof makeAlerts>;
