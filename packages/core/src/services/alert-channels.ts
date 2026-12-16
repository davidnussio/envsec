import { execFile, spawn } from "node:child_process";
import { hostname } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { Context } from "effect";

import { describeAlert } from "../domain/alert.js";
import type { AlertLogEntry, DesktopMode } from "../domain/alert.js";

const execute = promisify(execFile);

// ── Who triggered the alert ─────────────────────────────────────────

const PROCESS_LIMIT = 5;
const PS_TIMEOUT_MS = 300;
const PS_LINE = /^\s*(?<ppid>\d+)\s+(?<executable>.+)$/u;
const MAX_TEXT_LENGTH = 512;

const safeText = (value: string) =>
  value.replaceAll(/[\p{Cc}\p{Cf}]/gu, "?").slice(0, MAX_TEXT_LENGTH);

const ancestry = async (): Promise<string[]> => {
  const processes = [safeText(path.basename(process.execPath))];
  let pid = process.ppid;
  // Only executable names. Arguments may contain credentials.
  while (
    process.platform !== "win32" &&
    pid > 1 &&
    processes.length < PROCESS_LIMIT
  ) {
    let match;
    try {
      // oxlint-disable-next-line no-await-in-loop -- each parent ID comes from the previous result
      const { stdout } = await execute(
        "/bin/ps",
        ["-p", String(pid), "-o", "ppid=", "-o", "comm="],
        { timeout: PS_TIMEOUT_MS }
      );
      match = PS_LINE.exec(stdout.trimEnd());
    } catch {
      break;
    }
    if (!match?.groups?.executable) {
      break;
    }
    processes.push(safeText(path.basename(match.groups.executable.trim())));
    pid = Number(match.groups.ppid);
  }
  return processes;
};

export const alertOrigin = async () => {
  let cwd = "";
  try {
    cwd = safeText(process.cwd());
  } catch {
    // The invoking directory may already have been deleted.
  }
  return {
    cwd,
    pid: process.pid,
    ppid: process.ppid,
    processes: await ancestry(),
  };
};

// ── Desktop ─────────────────────────────────────────────────────────

const TITLE = "envsec";
const HINT = "Run envsec alerts log for details.";
const TOOL_TIMEOUT_MS = 2500;
/** How long to wait for a window's process to fail before trusting it. */
const WINDOW_STARTUP_MS = 400;

const runTool = async (executable: string, args: string[]) => {
  try {
    await execute(executable, args, {
      timeout: TOOL_TIMEOUT_MS,
      windowsHide: true,
    });
    return true;
  } catch {
    return false;
  }
};

/**
 * Start a program that outlives this one: the window stays open until the
 * user closes it, while the command that raised the alert carries on.
 */
const startWindow = (executable: string, args: string[]): Promise<boolean> =>
  // oxlint-disable-next-line promise/avoid-new -- bridges the child's events
  new Promise((resolve) => {
    const child = spawn(executable, args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    const timer = setTimeout(() => resolve(true), WINDOW_STARTUP_MS);
    const settle = (shown: boolean) => {
      clearTimeout(timer);
      resolve(shown);
    };
    child.once("error", () => settle(false));
    child.once("exit", (code) => settle(code === 0));
    child.unref();
  });

const osascript = (statement: string, message: string) => [
  "-e",
  "on run argv",
  "-e",
  statement,
  "-e",
  "end run",
  message,
];

const powershell = (script: string) => [
  "-NoProfile",
  "-NonInteractive",
  "-Command",
  `Add-Type -AssemblyName System.Windows.Forms\n${script}`,
];

const quotePowershell = (text: string) => `'${text.replaceAll("'", "''")}'`;

const showWindow = (message: string): Promise<boolean> => {
  switch (process.platform) {
    case "darwin": {
      return startWindow(
        "/usr/bin/osascript",
        osascript(
          `display alert "${TITLE}" message (item 1 of argv) as critical`,
          message
        )
      );
    }
    case "linux": {
      // Critical notifications stay on screen until they are dismissed.
      return runTool("/usr/bin/notify-send", [
        "--urgency=critical",
        TITLE,
        message,
      ]);
    }
    case "win32": {
      return startWindow(
        "powershell.exe",
        powershell(
          `$owner = New-Object System.Windows.Forms.Form -Property @{TopMost=$true}
          [System.Windows.Forms.MessageBox]::Show($owner,${quotePowershell(message)},'${TITLE}','OK','Warning')`
        )
      );
    }
    default: {
      return Promise.resolve(false);
    }
  }
};

const showBanner = (message: string): Promise<boolean> => {
  switch (process.platform) {
    case "darwin": {
      return runTool(
        "/usr/bin/osascript",
        osascript(
          `display notification (item 1 of argv) with title "${TITLE}"`,
          message
        )
      );
    }
    case "linux": {
      return runTool("/usr/bin/notify-send", [TITLE, message]);
    }
    case "win32": {
      return runTool(
        "powershell.exe",
        powershell(
          `$icon = New-Object System.Windows.Forms.NotifyIcon
          $icon.Icon = [System.Drawing.SystemIcons]::Warning
          $icon.Visible = $true
          $icon.ShowBalloonTip(3000,'${TITLE}',${quotePowershell(message)},'Warning')
          Start-Sleep -Milliseconds 600
          $icon.Dispose()`
        )
      );
    }
    default: {
      return Promise.resolve(false);
    }
  }
};

// ── System log ──────────────────────────────────────────────────────

/** macOS and Linux keep this log where only root can change it. */
const writeSystemLog = (event: AlertLogEntry): Promise<boolean> =>
  process.platform === "win32"
    ? Promise.resolve(false)
    : runTool("/usr/bin/logger", [
        "-t",
        TITLE,
        // macOS drops the tag, so the text names envsec as well.
        `${TITLE}: ${describeAlert(event)} pid=${event.pid} ppid=${event.ppid}`,
      ]);

// ── Webhook ─────────────────────────────────────────────────────────

const WEBHOOK_TIMEOUT_MS = 3000;

/** Slack's format: `{ "text": … }`. Leaves out the directory and processes. */
const postWebhook = async (
  url: string,
  event: AlertLogEntry
): Promise<boolean> => {
  try {
    const response = await fetch(url, {
      body: JSON.stringify({
        text: `${TITLE} on ${hostname()}: ${describeAlert(event)} at ${event.at}`,
      }),
      headers: { "content-type": "application/json" },
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
};

// ── Service ─────────────────────────────────────────────────────────

export interface AlertChannelsShape {
  readonly desktop: (
    event: AlertLogEntry,
    mode: Exclude<DesktopMode, "off">
  ) => Promise<boolean>;
  readonly systemLog: (event: AlertLogEntry) => Promise<boolean>;
  readonly webhook: (url: string, event: AlertLogEntry) => Promise<boolean>;
}

/** The real channels. Tests replace them to avoid notifying a real user. */
export const AlertChannels = Context.Reference<AlertChannelsShape>(
  "envsec/AlertChannels",
  {
    defaultValue: () => ({
      desktop: (event, mode) => {
        const message = `${describeAlert(event)}. ${HINT}`;
        return mode === "window" ? showWindow(message) : showBanner(message);
      },
      systemLog: writeSystemLog,
      webhook: postWebhook,
    }),
  }
);
