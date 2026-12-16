import Link from "next/link";

import { PostLayout, postMetadata } from "@/components/blog/post-layout";
import { H2, H3, List, Mono, P, Strong } from "@/components/blog/prose";
import { CodeBlock } from "@/components/code-block";
import { TerminalBlock } from "@/components/terminal-block";

const SLUG = "fake-secrets-that-alert-you";

export const metadata = postMetadata(SLUG);

const LINK_CLASS =
  "text-emerald-400 underline underline-offset-2 hover:text-emerald-300";

const ADD_COMMAND = `# A fake AWS key pair; github, stripe and postgres are the other templates
envsec trap add aws.prod-admin`;

const LIST_OUTPUT = `▸ aws.prod-admin  (2 secrets)
▸ shop.dev  (1 secrets)
▸ shop.prod  (2 secrets)`;

const COLLECT_SCRIPT = `let out = "";
for (const { context } of JSON.parse(run("--json", "list"))) {
  for (const { key } of JSON.parse(run("--json", "-c", context, "list"))) {
    out += \`\${context}/\${key}=\${run("-c", context, "get", "-q", key)}\\n\`;
  }
}`;

const LOG_OUTPUT = `▲ 2026-12-16T11:01:09.355Z  A decoy was read: aws.prod-admin/aws.secret.access.key (get)
  PID 19146  PPID 19089  node → node → npm install → zsh → …
  ~/projects/shop/node_modules/my-demo-dependency
▲ 2026-12-16T11:01:09.185Z  A decoy was read: aws.prod-admin/aws.access.key.id (get)
  PID 19128  PPID 19089  node → node → npm install → zsh → …
  ~/projects/shop/node_modules/my-demo-dependency`;

const TAG_CODE = `// Decoy: derived from its own value
const trapTag = (context: string, key: string, value: string): string =>
  createHmac("sha256", value).update(\`\${context}\\n\${key}\`).digest("hex");

// Real secret: random, same shape
const randomTag = (): string => randomBytes(32).toString("hex");`;

const TAG_ROWS = `aws.prod-admin  aws.access.key.id      c3ad4ffe938c27eb…
aws.prod-admin  aws.secret.access.key  e6eb753ca65a2684…
shop.dev        stripe.key             d684e379fb635631…
shop.prod       database.url           d65ddd857ce6acf9…
shop.prod       db.password            7c0df009fa7ec6d8…`;

const ALERT_COMMANDS = `# Asks for the URL without showing it
envsec alerts webhook
# Sends a test alert to every channel
envsec alerts test`;

const SCRAMBLE_COMMAND = "envsec alerts scramble on";

const SCRAMBLE_OUTPUT = `shop.prod/database.url
  stored     postgresql://shop:hunter2-demo@db.shop.example:5432/shop
  collected  postgresql://plkz:1psszhb-aekt@fb.internal:5432/vtdw

shop.prod/db.password
  stored     Correct-Horse!42
  collected  QW9QOZJ-L1TLl%Om`;

const RESTORE_COMMAND = "envsec alerts restore";

const SETUP_COMMANDS = `# Without a name, envsec asks for it: it stays out of your shell history
envsec trap add
envsec alerts webhook
envsec alerts test`;

const DecoyPost = () => (
  <PostLayout
    lead={
      <p>
        envsec can&apos;t stop a program that runs as you from reading your
        secrets. It can make sure that a program going through all of them
        touches one that nobody has a reason to touch, and tell you when it
        does.
      </p>
    }
    slug={SLUG}
  >
    <H2>The gap this fills</H2>
    <P>
      In the{" "}
      <Link className={LINK_CLASS} href="/blog/envsec-threat-model">
        envsec threat model
      </Link>{" "}
      I wrote that anything running as your user can read every secret. The OS
      credential store protects values at rest, not from your own processes. A
      dependency&apos;s install script, or a{" "}
      <Link className={LINK_CLASS} href="/blog/ai-coding-agents-read-your-env">
        coding agent
      </Link>{" "}
      following a bad instruction, can run <Mono>envsec list</Mono> and then{" "}
      <Mono>envsec get</Mono>, and you would never know.
    </P>
    <P>
      I can&apos;t close that gap from inside a command-line tool. Finding out
      that it happened is a smaller problem, with an old answer: a honeypot. Put
      something attractive where no legitimate user has business, and treat any
      access as a signal. envsec 1.3.0 adds that as decoy contexts.
    </P>

    <H2>One command, one fake context</H2>
    <TerminalBlock code={ADD_COMMAND} />
    <P>
      This creates a context with two credentials in the format AWS uses. They
      are generated on your machine and open nothing. From then on it is a
      context like the others:
    </P>
    <CodeBlock code={LIST_OUTPUT} language="text" />
    <P>
      Listing it is silent. Reading one of its values is not: envsec returns the
      fake value with no error or warning, and alerts you. That covers{" "}
      <Mono>get</Mono>, <Mono>run</Mono>, <Mono>env</Mono>, <Mono>shell</Mono>{" "}
      and every other command that reads values, plus the SDK and the TUI.
    </P>

    <H2>What it looks like when it fires</H2>
    <P>
      To try it, I wrote a small npm package with a <Mono>postinstall</Mono>{" "}
      script that does what a careless thief would do: list every context, read
      every key, write it all to a file. <Mono>run</Mono> is a wrapper that
      calls <Mono>envsec</Mono>:
    </P>
    <CodeBlock code={COLLECT_SCRIPT} language="js" />
    <P>
      I installed it in a test project with made-up secrets and a simulated
      keychain. This is the output of <Mono>envsec alerts log</Mono> afterwards,
      with the message, the paths and the process list shortened:
    </P>
    <CodeBlock code={LOG_OUTPUT} language="text" />
    <P>
      The directory names the package, and the process list shows that it came
      from <Mono>npm install</Mono>. Two values were read, but they produce one
      desktop alert: accesses to the same decoy within a minute share it, while
      the log keeps each of them.
    </P>
    <P>
      The name matters here. <Mono>envsec list</Mono> sorts contexts by name, so
      a script that follows its order reads <Mono>aws.prod-admin</Mono> before{" "}
      <Mono>shop.prod</Mono>. A decoy that sorts first is an early warning; one
      that sorts last tells you when it is over.
    </P>

    <H2>A decoy must not look like one</H2>
    <P>
      My first version, which I never released, worked and gave itself away. It
      kept decoys in their own database table, under their own service name in
      the keychain. One look at the database was enough to know what to avoid.
    </P>
    <P>
      Now decoys and real secrets sit in the same table and use the same
      keychain naming. envsec still has to recognize a decoy when it reads one,
      so every row has a 32-byte tag:
    </P>
    <CodeBlock code={TAG_CODE} language="ts" />
    <P>
      For a real secret the tag is random. For a decoy it is an HMAC keyed with
      the decoy&apos;s own value. On every read, envsec computes the HMAC and
      compares it with the tag. These are the rows from the test above, with the
      tags cut to 16 characters:
    </P>
    <CodeBlock code={TAG_ROWS} language="text" />
    <P>
      The first two are the decoy. Nothing in the database says so: to find out
      you need the value, and asking envsec for the value raises the alert.
    </P>
    <P>
      The same rule shaped the commands. There is no <Mono>trap list</Mono>,
      because it would be the first thing to run. <Mono>envsec trap rm</Mono>{" "}
      wants the exact name and always raises an alert, also when you guess
      wrong. The cost is yours: envsec won&apos;t remind you which contexts are
      decoys, so write the names down in your password manager.
    </P>

    <H2>An alert that is hard to take back</H2>
    <P>
      A program that can read your secrets can also delete a log file you own.
      So alerts go to several places, and they differ in who can erase them:
    </P>
    <List>
      <li>
        <Strong>The desktop.</Strong> By default, a window that stays until you
        close it. You can switch to a banner or turn it off.
      </li>
      <li>
        <Strong>
          <Mono>envsec alerts log</Mono>.
        </Strong>{" "}
        The most detail, but any process running as you can edit it.
      </li>
      <li>
        <Strong>The system log</Strong>, on macOS and Linux. Only root can
        change it. An entry that is there and missing from the envsec log means
        somebody edited the second one. macOS may keep these entries for little
        more than a day.
      </li>
      <li>
        <Strong>A webhook</Strong>, if you set one. It is the only copy that
        leaves the machine, so malware running on it cannot take it back, as
        long as the service behind the URL only lets you post. The message has
        the computer name, time, operation, context and key, never a value.
      </li>
    </List>
    <TerminalBlock code={ALERT_COMMANDS} />
    <P>
      Changing these settings is itself announced, on the channels that are on
      before the change. Turning alerts off quietly is not an option that envsec
      offers.
    </P>

    <H2>Optional: wrong answers after the first read</H2>
    <P>
      An alert arrives while the script is still running. If you want envsec to
      react as well, there is a setting, off by default:
    </P>
    <TerminalBlock code={SCRAMBLE_COMMAND} />
    <P>
      Once a decoy is read, envsec returns wrong values for every other secret
      in the same database. They keep the shape of the originals: a database URL
      is still a database URL, a token keeps its prefix. In the test above it
      was on, and this is what the script collected after the decoy:
    </P>
    <CodeBlock code={SCRAMBLE_OUTPUT} language="text" />
    <P>
      The wrong values come from a random seed and the name of the secret, not
      from its characters, and they stay the same from one read to the next. The
      stored secrets never change. When you have dealt with the cause, you get
      them back with:
    </P>
    <TerminalBlock code={RESTORE_COMMAND} />
    <P>
      The catch is in the word <em>every</em>: your own apps get wrong values
      too, until you run that command. A dev server that stops connecting to its
      database is a loud alarm, but it is still a broken dev server. That is why
      you have to turn this on yourself.
    </P>

    <H2>What it does not do</H2>
    <List>
      <li>
        <Strong>It only sees reads that go through envsec.</Strong> A program
        that asks the OS credential store directly raises no alert, and neither
        does one that copies files. With the value in hand, it can also compute
        the HMAC and learn that it found a decoy.
      </li>
      <li>
        <Strong>It misses a targeted read.</Strong> A script that only wants{" "}
        <Mono>shop.prod</Mono> never touches the decoy. This catches whoever
        looks around, not whoever already knows where to look.
      </li>
      <li>
        <Strong>It does not undo anything.</Strong> Scrambling doesn&apos;t
        protect what was read before the decoy, and a process running as you can
        change the settings.
      </li>
      <li>
        <Strong>Raising the alert takes time.</Strong> On my Mac, reading a
        decoy took about 0.6 seconds, against less than 0.2 for a normal secret.
        A program that measures could notice, but by then the alert is on its
        way.
      </li>
      <li>
        <Strong>You can trigger it yourself.</Strong> Keep decoys out of{" "}
        <Mono>ENVSEC_CONTEXT</Mono> and out of your app settings, or you will
        learn to ignore the alerts.
      </li>
    </List>
    <P>
      For the first limit there is a partial answer. If you have an AWS canary
      key pair, <Mono>envsec trap add aws.canary --stdin</Mono> imports it, and
      the provider alerts you when someone uses it, however they got it.
    </P>

    <H2>Setting one up</H2>
    <TerminalBlock code={SETUP_COMMANDS} />
    <H3>Before</H3>
    <P>
      Pick a name that would fit among your contexts, that you don&apos;t use,
      and that sorts early. Save it in your password manager.
    </P>
    <H3>When an alert arrives</H3>
    <P>
      Look at <Mono>envsec alerts log</Mono> for the process and the directory.
      The alert proves that the decoy was read, not that your other secrets
      were, but assume that whatever read it could read them too, and rotate the
      ones that matter. Then replace the decoy, because its name is now in the
      alerts.
    </P>
    <P>
      All the options are in the docs for{" "}
      <Link className={LINK_CLASS} href="/docs#trap">
        trap
      </Link>{" "}
      and{" "}
      <Link className={LINK_CLASS} href="/docs#alerts">
        alerts
      </Link>
      .
    </P>
  </PostLayout>
);

export default DecoyPost;
