import {
  bold,
  describeAlert,
  desktopModes,
  dim,
  icons,
  label,
  SecretStore,
  stderrUi,
} from "@envsec/core";
import type {
  AlertLogEntry,
  AlertSettingsShape,
  DeliveryStatus,
} from "@envsec/core";
import { Console, Effect } from "effect";
import { Argument, Command, Flag } from "effect/cli";

import { readLine, readSecret } from "./prompt.js";
import { isJsonOutput } from "./root.js";

const hasSystemLog = process.platform !== "win32";

/** A webhook URL works like a password: show where it goes, not all of it. */
const webhookHost = ({ webhook }: AlertSettingsShape): string | null =>
  webhook === null ? null : new URL(webhook).host;

const showSettings = Effect.fn("showSettings")(function* showSettings() {
  const { alerts } = yield* SecretStore;
  const { readable, settings } = yield* alerts.load();
  const host = webhookHost(settings);
  const scrambling = yield* alerts.scrambling();
  const scrambledSince = scrambling?.since ?? null;
  if (yield* isJsonOutput) {
    yield* Console.log(
      // oxlint-disable-next-line sort-keys -- key order is part of the --json output
      JSON.stringify({
        desktop: settings.desktop,
        webhook: host,
        scramble: settings.scramble,
        scrambledSince,
        readable,
      })
    );
    return;
  }
  if (!readable) {
    yield* Console.error(
      `${stderrUi.icons.warning} The stored alert settings cannot be read: the defaults are in use`
    );
  }
  yield* Console.log(
    [
      `${icons.shield} ${bold("Alerts")}`,
      `  ${label("desktop", settings.desktop)}`,
      `  ${label("webhook", host ?? "not set")}`,
      `  ${label("scramble secrets after a decoy is read", settings.scramble ? "on" : "off")}`,
      `  ${label("system log", hasSystemLog ? "always on" : "not available on Windows")}`,
      `  ${label("envsec alerts log", "always on")}`,
      ...(scrambledSince === null
        ? []
        : [
            `\n${icons.warning} ${bold("Real secrets are returned scrambled")} since ${scrambledSince}\n  When you are safe, run: envsec alerts restore`,
          ]),
    ].join("\n")
  );
});

const desktopCommand = Command.make(
  "desktop",
  {
    mode: Argument.Literals("mode", [...desktopModes]).pipe(
      Argument.withDescription(
        "window stays open until you close it, banner disappears by itself"
      )
    ),
  },
  ({ mode }) =>
    Effect.gen(function* setDesktop() {
      const { alerts } = yield* SecretStore;
      yield* alerts.setDesktop(mode);
      yield* Console.log(`${icons.success} Desktop alerts: ${bold(mode)}`);
    })
).pipe(Command.withDescription("Choose how alerts appear on this computer"));

const webhookCommand = Command.make(
  "webhook",
  {
    remove: Flag.Boolean("remove").pipe(
      Flag.withDescription("Stop sending alerts to the webhook"),
      Flag.withDefault(false)
    ),
  },
  ({ remove }) =>
    Effect.gen(function* setWebhook() {
      const { alerts } = yield* SecretStore;
      if (remove) {
        yield* alerts.setWebhook(null);
        yield* Console.log(`${icons.trash} Webhook removed`);
        return;
      }
      const url = yield* readSecret(`${icons.key} Webhook URL (https): `);
      const settings = yield* alerts.setWebhook(url.trim());
      yield* Console.log(
        `${icons.success} Alerts are also sent to ${bold(webhookHost(settings) ?? "")}\n${dim("  Check it with: envsec alerts test")}`
      );
    })
).pipe(
  Command.withDescription(
    "Send alerts to a webhook that accepts Slack's JSON format"
  )
);

const scrambleCommand = Command.make(
  "scramble",
  {
    mode: Argument.Literals("mode", ["on", "off"]).pipe(
      Argument.withDescription(
        "on: once a decoy is read, real secrets come back with wrong values"
      )
    ),
  },
  ({ mode }) =>
    Effect.gen(function* setScramble() {
      const { alerts } = yield* SecretStore;
      yield* alerts.setScramble(mode === "on");
      yield* Console.log(
        mode === "on"
          ? `${icons.success} Once a decoy is read, real secrets are returned ${bold("scrambled")}\n${dim("  This includes your own apps, until you run: envsec alerts restore")}`
          : `${icons.success} Reading a decoy no longer scrambles real secrets`
      );
      if (mode === "off" && (yield* alerts.scrambling())) {
        yield* Console.error(
          `${stderrUi.icons.warning} Secrets are still scrambled from before. Run: envsec alerts restore`
        );
      }
    })
).pipe(
  Command.withDescription(
    "Choose whether reading a decoy scrambles the real secrets"
  )
);

const restoreCommand = Command.make("restore", {}, () =>
  Effect.gen(function* restore() {
    const { alerts } = yield* SecretStore;
    if (!(yield* alerts.scrambling())) {
      yield* Console.log(`${icons.info} Secrets are not scrambled`);
      return;
    }
    const answer = yield* readLine(
      `${icons.warning} Whoever read the decoy may still be running. Return the real values again? [y/N] `
    );
    if (answer.toLowerCase() !== "y") {
      yield* Console.log(`${icons.cancel} Cancelled.`);
      return;
    }
    yield* alerts.restore();
    yield* Console.log(`${icons.success} Real values are returned again`);
  })
).pipe(Command.withDescription("Stop scrambling the real secrets"));

const statusText: Record<DeliveryStatus, string> = {
  failed: `${icons.error} failed`,
  off: `${icons.cancel} off`,
  sent: `${icons.success} sent`,
};

const testCommand = Command.make("test", {}, () =>
  Effect.gen(function* testAlerts() {
    const { alerts } = yield* SecretStore;
    const delivery = yield* alerts.test();
    if (yield* isJsonOutput) {
      yield* Console.log(JSON.stringify(delivery));
      return;
    }
    yield* Console.log(
      [
        `  ${label("desktop", statusText[delivery.desktop])}`,
        `  ${label("webhook", statusText[delivery.webhook])}`,
        `  ${label("system log", hasSystemLog ? statusText[delivery.systemLog] : "not available on Windows")}`,
        dim("  Sent means accepted: check that you can see each one."),
      ].join("\n")
    );
  })
).pipe(Command.withDescription("Send a test alert through every channel"));

const formatEvent = (event: AlertLogEntry): string => {
  const icon =
    event.kind === "test" || event.kind === "settings"
      ? icons.clock
      : icons.warning;
  const origin = event.processes.join(` ${icons.arrow} `);
  return `${icon} ${event.at}  ${bold(describeAlert(event))}\n  ${dim(`PID ${event.pid}  PPID ${event.ppid}`)}  ${origin}\n  ${dim(event.cwd)}`;
};

const logCommand = Command.make("log", {}, () =>
  Effect.gen(function* showLog() {
    const { alerts } = yield* SecretStore;
    const events = yield* alerts.log();
    if (yield* isJsonOutput) {
      yield* Console.log(JSON.stringify(events));
      return;
    }
    if (events.length === 0) {
      yield* Console.log(`${icons.empty} No alerts`);
      return;
    }
    for (const event of events) {
      yield* Console.log(formatEvent(event));
    }
  })
).pipe(Command.withDescription("Show the last 500 alerts, newest first"));

export const alertsCommand = Command.make("alerts", {}, showSettings).pipe(
  Command.withDescription("Show and change how envsec alerts you"),
  Command.withSubcommands([
    desktopCommand,
    webhookCommand,
    scrambleCommand,
    restoreCommand,
    testCommand,
    logCommand,
  ])
);
