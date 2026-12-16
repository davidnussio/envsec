import { execFileSync, spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import path from "node:path";

import { ShellNotFoundError, stderrUi } from "@envsec/core";
import { Console, Effect } from "effect";
import { Command, Flag as Options } from "effect/cli";

import { startSession } from "../session/session.js";
import { exitCodeForSignal } from "./execute-command.js";
import { filesForShell } from "./file.js";
import { fetchContextSecrets } from "./inject-secrets.js";
import { requireContext } from "./root.js";

const shellOption = Options.String("shell").pipe(
  Options.withAlias("s"),
  Options.withDescription(
    "Shell to spawn (bash, zsh, fish, powershell). Default: auto-detect"
  ),
  Options.optional
);

const noInheritOption = Options.Boolean("no-inherit").pipe(
  Options.withDescription("Do not inherit parent environment variables"),
  Options.withDefault(false)
);

const quietOption = Options.Boolean("quiet").pipe(
  Options.withAlias("q"),
  Options.withDescription("Suppress startup/exit banner"),
  Options.withDefault(false)
);

const noFilesOption = Options.Boolean("no-files").pipe(
  Options.withDescription(
    "Leave out the files of the context (see envsec file)"
  ),
  Options.withDefault(false)
);

const resolveShell = (name: string): { bin: string; args: string[] } => {
  switch (name) {
    case "bash": {
      return { args: ["--norc", "--noprofile"], bin: "bash" };
    }
    case "zsh": {
      return { args: ["--no-rcs"], bin: "zsh" };
    }
    case "fish": {
      return { args: [], bin: "fish" };
    }
    case "powershell":
    case "pwsh": {
      return { args: ["-NoExit", "-NoProfile"], bin: "pwsh" };
    }
    default: {
      return { args: [], bin: name };
    }
  }
};

const detectShell = (override?: string): { bin: string; args: string[] } => {
  if (override) {
    return resolveShell(override);
  }
  if (process.env.SHELL) {
    const shellPath = process.env.SHELL;
    const name = path.basename(shellPath);
    const resolved = resolveShell(name);
    // Use the full path from $SHELL instead of just the name
    return { args: resolved.args, bin: shellPath };
  }
  if (process.platform === "win32") {
    return { args: ["-NoExit"], bin: "powershell.exe" };
  }
  return { args: [], bin: "/bin/sh" };
};

const shellExists = (bin: string): Effect.Effect<void, ShellNotFoundError> =>
  Effect.try({
    catch: () =>
      new ShellNotFoundError({
        message: `Shell "${bin}" not found in PATH.`,
        shell: bin,
      }),
    try: () => {
      if (path.isAbsolute(bin)) {
        accessSync(bin, constants.X_OK);
      } else {
        execFileSync("which", [bin], { stdio: "ignore" });
      }
    },
  });

const buildChildEnv = (
  ctx: string,
  secretEnv: Record<string, string>,
  sessionEnv: Record<string, string>,
  bin: string,
  inherit: boolean
): Record<string, string> => {
  const parentEnv = inherit
    ? { ...process.env }
    : { PATH: process.env.PATH ?? "" };

  const childEnv: Record<string, string> = {
    ...(parentEnv as Record<string, string>),
    ...secretEnv,
    ...sessionEnv,
    ENVSEC_CONTEXT: ctx,
  };

  const shellName = path.basename(bin);
  if (shellName === "bash" || shellName === "zsh") {
    childEnv.PS1 = `(envsec:${ctx}) ${process.env.PS1 ?? "\\u@\\h:\\w\\$ "}`;
  }

  return childEnv;
};

export const shellCommand = Command.make(
  "shell",
  // oxlint-disable-next-line sort-keys -- key order sets the flag order in --help
  {
    shell: shellOption,
    noInherit: noInheritOption,
    noFiles: noFilesOption,
    quiet: quietOption,
  },
  ({ shell: shellOpt, noInherit, noFiles, quiet }) =>
    Effect.gen(function* shellHandler() {
      const ctx = yield* requireContext;

      const existingCtx = process.env.ENVSEC_CONTEXT;
      if (existingCtx) {
        yield* Console.error(
          `${stderrUi.icons.warning} Already inside an envsec shell (context: ${stderrUi.bold(existingCtx)}). Nesting is allowed but may cause confusion.`
        );
      }

      const secretEnv = yield* fetchContextSecrets(ctx, "shell");

      const { bin, args } = detectShell(
        shellOpt._tag === "Some" ? shellOpt.value : undefined
      );
      yield* shellExists(bin);

      const { files, withheld } = noFiles
        ? { files: [], withheld: false }
        : yield* filesForShell(ctx);
      if (withheld) {
        yield* Console.error(
          `${stderrUi.icons.warning} The files of this context are not available while secrets are scrambled. See: envsec alerts restore`
        );
      }

      const session =
        files.length === 0
          ? null
          : yield* Effect.acquireRelease(
              Effect.tryPromise({
                catch: (error) =>
                  new Error(
                    `Cannot prepare the files: ${error instanceof Error ? error.message : String(error)}`
                  ),
                try: () => startSession(files),
              }),
              (opened) => Effect.sync(() => opened.close())
            );

      const childEnv = buildChildEnv(
        ctx,
        secretEnv,
        session?.env ?? {},
        bin,
        !noInherit
      );

      const count = Object.keys(secretEnv).length;
      if (!quiet) {
        yield* Console.error(
          `${stderrUi.icons.shell} envsec shell ${stderrUi.dim("—")} context: ${stderrUi.bold(ctx)} (${stderrUi.badge(count, "secret")} loaded)`
        );
        if (files.length > 0) {
          yield* Console.error(
            `${stderrUi.icons.file} ${stderrUi.badge(files.length, "file")}: ${files.map(({ name }) => name).join(", ")} ${stderrUi.dim("(experimental)")}`
          );
        }
        yield* Console.error(
          `${stderrUi.dim("Type 'exit' or press Ctrl+D to leave the session.")}`
        );
      }

      const command = session?.command({ args, bin }) ?? { args, bin };

      yield* Effect.callback(
        (resume: (result: Effect.Effect<void, ShellNotFoundError>) => void) => {
          const child = spawn(command.bin, command.args, {
            env: childEnv,
            stdio: "inherit",
          });

          child.on("error", (error) => {
            resume(
              Effect.fail(
                new ShellNotFoundError({
                  message: `Cannot start the shell: ${error.message}`,
                  shell: bin,
                })
              )
            );
          });

          child.on("spawn", async () => {
            const warnings =
              (await session
                ?.onStarted(child.pid ?? 0)
                .catch((error: unknown) => [
                  `SSH keys were not loaded: ${String(error)}`,
                ])) ?? [];
            for (const warning of warnings) {
              process.stderr.write(`${stderrUi.icons.warning} ${warning}\n`);
            }
          });

          child.on("close", (code, signal) => {
            if (!quiet) {
              const summary = session?.summary();
              if (summary) {
                process.stderr.write(`${stderrUi.icons.info} ${summary}\n`);
              }
              process.stderr.write(
                `${stderrUi.icons.arrow} Exiting envsec shell ${stderrUi.dim("—")} secrets cleared.\n`
              );
            }
            process.exitCode = code ?? exitCodeForSignal(signal);
            resume(Effect.void);
          });

          // envsec is being stopped: the files go away, so the shell does too.
          return Effect.sync(() => {
            if (session) {
              child.kill("SIGHUP");
            }
          });
        }
      );
    }).pipe(Effect.scoped)
).pipe(
  Command.withDescription("Start a shell with the secrets in its environment")
);
