import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

import { Context, Effect } from "effect";

import type { TrapLogEntry } from "../domain/trap.js";

const execute = promisify(execFile);
const PROCESS_LIMIT = 5;
const PS_LINE = /^\s*(?<ppid>\d+)\s+(?<executable>.+)$/u;
const safeText = (value: string) =>
  value.replaceAll(/[\p{Cc}\p{Cf}]/gu, "?").slice(0, 512);

const ancestry = async () => {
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
        { timeout: 300 }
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

export const trapOrigin = async () => {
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

const runTool = async (executable: string, args: string[]) => {
  try {
    await execute(executable, args, { timeout: 2500, windowsHide: true });
    return true;
  } catch {
    return false;
  }
};

const desktop = (message: string) => {
  switch (process.platform) {
    case "darwin": {
      return runTool("/usr/bin/osascript", [
        "-e",
        "on run argv",
        "-e",
        'display notification (item 1 of argv) with title "envsec"',
        "-e",
        "end run",
        message,
      ]);
    }
    case "linux": {
      return runTool("/usr/bin/notify-send", ["envsec", message]);
    }
    case "win32": {
      return runTool("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Add-Type -AssemblyName System.Windows.Forms
        $icon = New-Object System.Windows.Forms.NotifyIcon
        $icon.Icon = [System.Drawing.SystemIcons]::Warning
        $icon.Visible = $true
        $icon.ShowBalloonTip(3000,'envsec','${message.replaceAll("'", "''")}','Warning')
        Start-Sleep -Milliseconds 600
        $icon.Dispose()`,
      ]);
    }
    default: {
      return Promise.resolve(false);
    }
  }
};

const sendAlert = async (event: TrapLogEntry, notify: boolean) => {
  const message =
    event.kind === "test"
      ? "Test alert. Check envsec trap log."
      : `Decoy ${event.kind === "read" ? "read" : "management"} (${event.operation})${event.context ? ` in ${event.context}` : ""}. Check envsec trap log.`;
  const [notification, systemLog] = await Promise.all([
    notify && desktop(message),
    process.platform !== "win32" &&
      runTool("/usr/bin/logger", ["-t", "envsec", message]),
  ]);
  return { notification, systemLog };
};

// Tests supply an in-memory delivery function instead of notifying a real user.
export const TrapAlerts = Context.Reference<typeof sendAlert>(
  "envsec/TrapAlerts",
  {
    defaultValue: () => sendAlert,
  }
);

export const deliverTrapAlert = Effect.fn("deliverTrapAlert")(
  function* deliverTrapAlert(event: TrapLogEntry, notify: boolean) {
    const send = yield* TrapAlerts;
    return yield* Effect.tryPromise(() => send(event, notify)).pipe(
      Effect.orElseSucceed(() => ({ notification: false, systemLog: false }))
    );
  }
);
