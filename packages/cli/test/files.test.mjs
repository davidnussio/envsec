import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  decryptFile,
  encryptFile,
  newFileKey,
  parseEncryptedFile,
} from "../dist/files/file-secret.js";
import { answerRequest, startBroker } from "../dist/session/broker.js";
import {
  requestCredential,
  requestedVersion,
} from "../dist/session/credential-helper.js";
import { checkUsers, splitKubeconfig } from "../dist/session/kubeconfig.js";

const CLI = fileURLToPath(new URL("e2e-main.mjs", import.meta.url));
const MAIN = fileURLToPath(new URL("../dist/main.js", import.meta.url));
const CONTEXT = "test.files";
const TOKEN = "fake-token-for-tests";
const PASSPHRASE = "it's a fake 'passphrase'";
const SHELL_TIMEOUT_MS = 60_000;
const skip = process.platform === "win32" ? "not supported on Windows" : false;

const base64 = (text) => Buffer.from(text).toString("base64");

const kubeconfig = {
  apiVersion: "v1",
  clusters: [{ cluster: { server: "https://127.0.0.1:1" }, name: "c" }],
  contexts: [{ context: { cluster: "c", user: "token user" }, name: "x" }],
  "current-context": "x",
  kind: "Config",
  users: [
    { name: "token user", user: { token: TOKEN } },
    {
      name: "cert",
      user: {
        "client-certificate-data": base64("CERT"),
        "client-key-data": base64("KEY"),
      },
    },
    { name: "cloud", user: { exec: { command: "aws" } } },
  ],
};

// ── Pure parts ──────────────────────────────────────────────────────

const encrypted = () => {
  const key = newFileKey();
  const secret = { key: "PRIVATE ★", passphrase: null, type: "ssh" };
  const text = encryptFile({
    addedAt: "2026-01-01T00:00:00.000Z",
    context: "a",
    id: "1",
    key,
    name: "n",
    secret,
  });
  return { file: parseEncryptedFile(text), key, secret, text };
};

test("an encrypted file opens only with its key, context and name", () => {
  const { file, key, secret, text } = encrypted();
  assert.ok(!text.includes("PRIVATE"));
  assert.deepEqual(decryptFile({ context: "a", file, key, name: "n" }), secret);

  const broken = Buffer.from(file.data, "base64");
  // oxlint-disable-next-line no-bitwise -- flip one bit
  broken[0] ^= 1;
  const attempts = [
    { context: "b", file, key, name: "n" },
    { context: "a", file, key, name: "other" },
    { context: "a", file, key: newFileKey(), name: "n" },
    {
      context: "a",
      file: { ...file, data: broken.toString("base64") },
      key,
      name: "n",
    },
  ];
  for (const attempt of attempts) {
    assert.throws(() => decryptFile(attempt));
  }
  assert.equal(parseEncryptedFile("{}"), null);
});

test("the kubeconfig of the shell holds no credential", () => {
  const { config, credentials } = splitKubeconfig(kubeconfig, {
    args: ["main.js", "__credential"],
    command: "node",
  });
  const text = JSON.stringify(config);
  for (const secret of [TOKEN, base64("CERT"), base64("KEY")]) {
    assert.ok(!text.includes(secret));
  }
  assert.deepEqual(config.users[0].user.exec.args, [
    "main.js",
    "__credential",
    "token user",
  ]);
  assert.deepEqual(config.users[2], kubeconfig.users[2]);
  assert.deepEqual(credentials.get("token user"), { token: TOKEN });
  assert.deepEqual(credentials.get("cert"), {
    clientCertificateData: "CERT",
    clientKeyData: "KEY",
  });
  assert.equal(config["current-context"], "x");
});

test("users that cannot be passed on are rejected", () => {
  assert.equal(checkUsers(kubeconfig).ok, true);
  assert.equal(checkUsers({ users: null }).ok, false);
  assert.equal(
    checkUsers({ users: [{ name: "a", user: { password: "x" } }] }).ok,
    false
  );
  // The token would stay in clear in that file, also next to a `token`.
  const tokenFile = checkUsers({
    users: [{ name: "a", user: { token: "x", tokenFile: "/tmp/token" } }],
  });
  assert.equal(tokenFile.ok, false);
  assert.match(tokenFile.message, /tokenFile/u);
});

test("only a request with the token of the shell gets the credential", () => {
  const credentials = new Map([["dev", { token: TOKEN }]]);
  const ask = (token, user = "dev") =>
    answerRequest({ token, user }, "secret", credentials);
  assert.deepEqual(ask("secret"), { status: { token: TOKEN } });
  for (const token of ["", "other", "secre", "secret "]) {
    assert.match(ask(token).refused, /only works inside/u);
  }
  assert.match(ask("secret", "nobody").refused, /no credential/u);
});

test(
  "the broker answers on its socket until it is closed",
  { skip },
  async () => {
    const directory = mkdtempSync(path.join(tmpdir(), "evs-broker-"));
    const socketPath = path.join(directory, "kube");
    const broker = await startBroker({
      credentials: new Map([["dev", { token: TOKEN }]]),
      socketPath,
      token: "secret",
    });
    const ask = (env) => requestCredential(socketPath, "dev", env);
    try {
      const answer = await ask({ ENVSEC_SESSION_TOKEN: "secret" });
      assert.equal(JSON.parse(answer).status.token, TOKEN);
      await assert.rejects(ask({}), /only works inside/u);
      await assert.rejects(
        ask({ ENVSEC_SESSION_TOKEN: "other" }),
        /only works inside/u
      );
      assert.deepEqual(broker.stats, { granted: 1, refused: 2 });
    } finally {
      broker.close();
    }
    await assert.rejects(ask({ ENVSEC_SESSION_TOKEN: "secret" }), /is closed/u);
    rmSync(directory, { force: true, recursive: true });
  }
);

const execInfo = (version) =>
  JSON.stringify({ apiVersion: `client.authentication.k8s.io/${version}` });

test("the answer uses the version kubectl asks for", () => {
  assert.match(requestedVersion(), /\/v1$/u);
  assert.match(requestedVersion(execInfo("v1beta1")), /\/v1beta1$/u);
  assert.throws(() => requestedVersion(execInfo("v9")));
});

// ── Commands and shell, with an isolated keychain ───────────────────

const succeed = (result) => {
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
};

const withSandbox = async (run, config = kubeconfig) => {
  const directory = realpathSync(mkdtempSync(path.join(tmpdir(), "evs-test-")));
  const temporary = path.join(directory, "tmp");
  const tools = path.join(directory, "tools");
  const programs = path.join(directory, "programs");
  for (const folder of [temporary, tools, programs]) {
    mkdirSync(folder);
  }
  // `file add` calls this one: it prints the kubeconfig as JSON.
  writeFileSync(
    path.join(tools, "kubectl"),
    `#!/bin/sh\ncat <<'END'\n${JSON.stringify(config)}\nEND\n`,
    { mode: 0o755 }
  );
  // In the shell kubectl is a real executable (Node) that runs the plugin of
  // the first user, like the real one does.
  symlinkSync(process.execPath, path.join(programs, "kubectl"));
  writeFileSync(
    path.join(directory, "plugin.mjs"),
    `import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
const { users } = JSON.parse(readFileSync(process.env.KUBECONFIG, "utf-8"));
const { args, command } = users[0].user.exec;
process.exitCode = spawnSync(command, args, { stdio: "inherit" }).status;
`
  );
  writeFileSync(path.join(directory, "config"), "apiVersion: v1\n");

  const envWith = (folder) => {
    const env = {
      ...process.env,
      ENVSEC_DB: path.join(directory, "store.sqlite"),
      ENVSEC_E2E_KEYCHAIN: path.join(directory, "keychain.json"),
      PATH: `${folder}${path.delimiter}${process.env.PATH}`,
      TMPDIR: temporary,
    };
    delete env.ENVSEC_CONTEXT;
    delete env.KUBECONFIG;
    delete env.SSH_AUTH_SOCK;
    return env;
  };
  const cli = (...args) =>
    spawnSync(process.execPath, [CLI, "-c", CONTEXT, ...args], {
      encoding: "utf-8",
      env: envWith(tools),
      input: `${PASSPHRASE}\n`,
    });
  const shell = (script, ...args) =>
    spawnSync(
      process.execPath,
      [CLI, "-c", CONTEXT, "shell", "--shell", "bash", ...args],
      {
        encoding: "utf-8",
        env: envWith(programs),
        input: script,
        timeout: SHELL_TIMEOUT_MS,
      }
    );
  const openShell = () =>
    spawn(
      process.execPath,
      [CLI, "-c", CONTEXT, "shell", "--shell", "bash", "--quiet"],
      { env: envWith(programs), stdio: ["pipe", "pipe", "inherit"] }
    );
  try {
    await run({ cli, directory, openShell, shell, temporary });
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
};

test("file commands store, list, export and delete", { skip }, async () => {
  await withSandbox(({ cli, directory }) => {
    const source = path.join(directory, "config");
    succeed(cli("file", "add", source));
    assert.notEqual(cli("file", "add", source).status, 0);
    succeed(cli("file", "add", source, "--force"));

    // Replacing works when the previous version cannot be opened any more.
    writeFileSync(path.join(directory, "keychain.json"), "{}");
    succeed(cli("file", "add", source, "--force"));

    const [file] = JSON.parse(succeed(cli("--json", "file", "list")));
    assert.equal(file.name, "kubeconfig");
    assert.equal(file.type, "kube");

    const stored = path.join(
      directory,
      "store.sqlite.files",
      CONTEXT,
      "kubeconfig.enc"
    );
    assert.ok(!readFileSync(stored, "utf-8").includes(TOKEN));
    // oxlint-disable-next-line no-bitwise -- permission bits
    assert.equal(statSync(stored).mode & 0o777, 0o600);
    // Replacing the file also replaced its key.
    const keychain = readFileSync(
      path.join(directory, "keychain.json"),
      "utf-8"
    );
    assert.equal(Object.keys(JSON.parse(keychain)).length, 1);

    const output = path.join(directory, "exported");
    succeed(cli("file", "export", "kubeconfig", "--output", output));
    assert.deepEqual(JSON.parse(readFileSync(output, "utf-8")), kubeconfig);
    assert.notEqual(
      cli("file", "export", "kubeconfig", "--output", output).status,
      0
    );

    // The shell completions get the names without opening anything.
    const names = spawnSync(
      process.execPath,
      [MAIN, "__complete", "files", CONTEXT],
      {
        encoding: "utf-8",
        env: {
          ...process.env,
          ENVSEC_DB: path.join(directory, "store.sqlite"),
        },
      }
    );
    assert.equal(names.stdout, "kubeconfig\n");

    // A file is not a secret: it never becomes a variable.
    assert.ok(!succeed(cli("env")).includes("KUBECONFIG"));

    succeed(cli("file", "rm", "kubeconfig", "--yes"));
    assert.equal(succeed(cli("--json", "file", "list")).trim(), "[]");
    assert.notEqual(cli("file", "rm", "nothing", "--yes").status, 0);
  });
});

test(
  "--remove-plaintext deletes the original only once it is stored",
  { skip },
  async () => {
    await withSandbox(({ cli, directory }) => {
      const source = path.join(directory, "config");
      // One context of a file: the others would be lost with it.
      const partial = cli(
        "file",
        "add",
        source,
        "--kube-context",
        "x",
        "--remove-plaintext"
      );
      assert.notEqual(partial.status, 0);
      assert.match(partial.stderr, /--kube-context/u);
      assert.ok(existsSync(source));
      assert.equal(succeed(cli("--json", "file", "list")).trim(), "[]");

      const kept = succeed(cli("file", "add", source, "--kube-context", "x"));
      assert.match(kept, /is unchanged/u);
      assert.match(kept, /delete-context x$/mu);
      assert.match(kept, /delete-user 'token user'$/mu);

      // An add that fails keeps the original.
      const refused = cli("file", "add", source, "--remove-plaintext");
      assert.notEqual(refused.status, 0);
      assert.ok(existsSync(source));

      const removed = succeed(
        cli("file", "add", source, "--force", "--remove-plaintext")
      );
      assert.match(removed, /config removed/u);
      assert.match(removed, /file export kubeconfig/u);
      assert.ok(!existsSync(source));
      const output = path.join(directory, "back");
      succeed(cli("file", "export", "kubeconfig", "--output", output));
      assert.deepEqual(JSON.parse(readFileSync(output, "utf-8")), kubeconfig);
    });
  }
);

test(
  "--remove-plaintext names the key files a kubeconfig points to",
  { skip },
  async () => {
    const keyFile = path.join(tmpdir(), `evs-client-${process.pid}.key`);
    writeFileSync(keyFile, "KEY");
    const user = {
      "client-certificate-data": base64("CERT"),
      "client-key": keyFile,
      "client-key-data": base64("KEY"),
    };
    try {
      await withSandbox(
        ({ cli, directory }) => {
          const source = path.join(directory, "config");
          const removed = succeed(
            cli("file", "add", source, "--remove-plaintext")
          );
          assert.ok(!existsSync(source));
          assert.ok(removed.includes(`still on disk: ${keyFile}`), removed);
          assert.ok(existsSync(keyFile));
        },
        { ...kubeconfig, users: [{ name: "cert", user }] }
      );
    } finally {
      rmSync(keyFile, { force: true });
    }
  }
);

test(
  "kubectl gets its credential in the shell, and only with its token",
  { skip },
  async () => {
    await withSandbox(({ cli, directory, shell, temporary }) => {
      succeed(cli("file", "add", path.join(directory, "config")));
      const result = shell(`
ask() { kubectl "${directory}/plugin.mjs"; }
echo "secrets in files: $(grep -rl -e ${TOKEN} -e "$ENVSEC_SESSION_TOKEN" "$(dirname "$KUBECONFIG")" | wc -l | tr -d ' ')"
echo "kubectl: $(ask)"
echo "no token: $(env -u ENVSEC_SESSION_TOKEN "${process.execPath}" "${MAIN}" __credential kube "$(dirname "$KUBECONFIG")/kube" "token user" 2>&1)"
for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do ask > "$TMPDIR/answer.$i" 2>&1 & done; wait
echo "parallel: $(grep -l ${TOKEN} "$TMPDIR"/answer.* | wc -l | tr -d ' ')"
exit 7
`);
      assert.equal(result.status, 7, result.stderr);
      assert.match(result.stdout, /^secrets in files: 0$/mu);
      const [, answer] = /^kubectl: (?<answer>.+)$/mu.exec(result.stdout) ?? [];
      assert.deepEqual(JSON.parse(answer ?? "null"), {
        apiVersion: "client.authentication.k8s.io/v1",
        kind: "ExecCredential",
        status: { token: TOKEN },
      });
      assert.match(result.stdout, /^no token: envsec: .*only works inside/mu);
      assert.match(result.stdout, /^parallel: 20$/mu);
      assert.match(result.stderr, /given 21 times, refused 1 time$/mu);
      assert.deepEqual(
        readdirSync(temporary).filter((entry) => entry.startsWith("envsec-")),
        []
      );
    });
  }
);

test("the credential stops at the border of the shell", { skip }, async () => {
  await withSandbox(async ({ cli, directory, openShell, temporary }) => {
    succeed(cli("file", "add", path.join(directory, "config")));
    const child = openShell();
    let output = "";
    child.stdout.setEncoding("utf-8");
    const closed = once(child, "close");
    child.stdin.write('echo "$KUBECONFIG"\n');
    for await (const chunk of child.stdout.iterator({
      destroyOnReturn: false,
    })) {
      output += chunk;
      if (output.includes("\n")) {
        break;
      }
    }
    assert.ok(output.trim(), "Shell closed before printing KUBECONFIG");
    // Kept, to ask again once the session has removed its own.
    const config = path.join(directory, "kept");
    writeFileSync(config, readFileSync(output.trim()));
    const askFromHere = () =>
      spawnSync(
        path.join(directory, "programs", "kubectl"),
        [path.join(directory, "plugin.mjs")],
        { encoding: "utf-8", env: { ...process.env, KUBECONFIG: config } }
      );

    const outside = askFromHere();
    assert.equal(outside.status, 1);
    assert.equal(outside.stdout, "");
    assert.match(outside.stderr, /only works inside the envsec shell/u);

    child.kill("SIGTERM");
    await closed;
    const after = askFromHere();
    assert.equal(after.status, 1);
    assert.match(after.stderr, /is closed/u);
    assert.deepEqual(
      readdirSync(temporary).filter((entry) => entry.startsWith("envsec-")),
      []
    );
  });
});

test(
  "SSH keys are in an agent that ends with the shell",
  { skip },
  async () => {
    await withSandbox(({ cli, directory, shell, temporary }) => {
      const fingerprints = ["plain", "locked"].map((name) => {
        const file = path.join(directory, name);
        const passphrase = name === "plain" ? "" : PASSPHRASE;
        execFileSync("ssh-keygen", [
          "-q",
          "-t",
          "ed25519",
          "-C",
          name,
          "-N",
          passphrase,
          "-f",
          file,
        ]);
        // The public key is written again when it is missing.
        const publicKey = readFileSync(`${file}.pub`, "utf-8");
        if (name === "locked") {
          rmSync(`${file}.pub`);
        }
        const added = succeed(cli("file", "add", file, "--remove-plaintext"));
        assert.match(added, /removed/u);
        assert.ok(!existsSync(file));
        assert.equal(readFileSync(`${file}.pub`, "utf-8"), publicKey);
        const listing = execFileSync("ssh-keygen", ["-lf", `${file}.pub`]);
        return listing.toString().split(" ")[1];
      });
      const result = shell(`
ssh-add -l
echo "agent: $SSH_AUTH_SOCK"
echo "tmp: $TMPDIR"
echo message > "$TMPDIR/message"
ssh-keygen -q -Y sign -f ${directory}/locked.pub -n test "$TMPDIR/message" 2>/dev/null
exit 3
`);
      assert.equal(result.status, 3, result.stderr);
      for (const fingerprint of fingerprints) {
        assert.ok(result.stdout.includes(fingerprint), result.stderr);
      }
      assert.ok(existsSync(path.join(directory, "tmp", "message.sig")));
      const [, socket] = /^agent: (?<socket>.+)$/mu.exec(result.stdout) ?? [];
      assert.ok(socket && !existsSync(socket));
      // Where ssh-agent is setgid, a shell started through it would lose this.
      assert.ok(result.stdout.includes(`tmp: ${temporary}\n`), result.stdout);

      assert.match(
        shell("ssh-add -l 2>&1; true\n", "--no-files").stdout,
        /Could not open|Error connecting/u
      );
    });
  }
);
