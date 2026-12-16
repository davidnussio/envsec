"use client";

import { CodeBlock } from "./code-block";
import { OptionsList } from "./options-list";
import { TerminalBlock } from "./terminal-block";

const Section = ({
  id,
  children,
}: {
  id: string;
  children: React.ReactNode;
}) => (
  <section className="mb-16 scroll-mt-20" id={id}>
    {children}
  </section>
);

const H2 = ({ children }: { children: React.ReactNode }) => (
  <h2 className="mb-4 text-2xl font-bold tracking-tight">{children}</h2>
);

const H3 = ({ children }: { children: React.ReactNode }) => (
  <h3 className="mt-8 mb-3 text-lg font-semibold">{children}</h3>
);

const P = ({ children }: { children: React.ReactNode }) => (
  <p className="text-muted-foreground mb-4 leading-relaxed">{children}</p>
);

const Mono = ({ children }: { children: React.ReactNode }) => (
  <code className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-sm text-emerald-400">
    {children}
  </code>
);

export const DocsContent = () => (
  <article className="max-w-3xl">
    <h1 className="mb-2 text-4xl font-bold tracking-tight">Documentation</h1>
    <p className="text-muted-foreground mb-12 text-lg">
      Everything you need to manage secrets with envsec.
    </p>

    {/* Getting Started */}
    <Section id="installation">
      <H2>Installation</H2>
      <H3>Homebrew (macOS / Linux)</H3>
      <CodeBlock
        code={"brew tap davidnussio/homebrew-tap\nbrew install envsec"}
      />
      <H3>npm</H3>
      <P>Requires Node.js 22.13 or later.</P>
      <CodeBlock code="npm install -g envsec" />
      <P>Or run directly without installing:</P>
      <CodeBlock code="npx envsec" />
      <H3>mise</H3>
      <CodeBlock code="mise use -g npm:envsec" />
    </Section>

    {/* Why envsec? */}
    <Section id="why-envsec">
      <H2>Why envsec?</H2>
      <P>
        After the Shai-Hulud npm attack (September 2025), I audited my old
        client projects and found 97 <Mono>.env</Mono> files with live
        credentials. Side projects, POCs, test apps, course exercises. Just
        files parked on disk, in plaintext, surviving every reboot.
      </P>
      <P>Your OS already has a vault. envsec uses it.</P>
      <P>
        <Mono>envsec rescue ~/projects</Mono> finds them all, and{" "}
        <Mono>--import</Mono> moves them into the keychain: see{" "}
        <a
          className="text-emerald-400 underline underline-offset-2 hover:text-emerald-300"
          href="#rescue"
        >
          envsec rescue
        </a>
        .
      </P>
    </Section>

    <Section id="quick-start">
      <H2>Quick Start</H2>
      <P>
        Store your first secret. The <Mono>-c</Mono> flag sets the context — a
        label for grouping related secrets.
      </P>
      <TerminalBlock
        code={`# Store a secret
envsec -c myapp.dev add api.key -v "sk-abc123"

# Retrieve it
envsec -c myapp.dev get api.key

# List all secrets in the context
envsec -c myapp.dev list

# Run a command with secret interpolation
envsec -c myapp.dev run 'curl -H "Auth: {api.key}" https://api.example.com'`}
      />
      <div className="mt-4 flex items-center gap-3 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-4 py-3">
        <span aria-hidden="true" className="shrink-0 text-emerald-400">
          ℹ
        </span>
        <p className="text-muted-foreground text-sm leading-relaxed">
          Set up{" "}
          <a
            className="text-emerald-400 underline underline-offset-2 hover:text-emerald-300"
            href="#shell-completions"
          >
            shell completions
          </a>{" "}
          and unlock the full power of tab. It&apos;s over 9000 times better —
          trust us, your fingers will thank you.
        </p>
      </div>
    </Section>

    <Section id="requirements">
      <H2>Requirements</H2>
      <H3>macOS</H3>
      <P>
        No extra dependencies. Uses the built-in Keychain via the security CLI
        tool.
      </P>
      <H3>Linux</H3>
      <P>
        Requires <Mono>libsecret-tools</Mono> (provides the{" "}
        <Mono>secret-tool</Mono> command), which talks to GNOME Keyring, KDE
        Wallet, or any Secret Service API provider via D-Bus.
      </P>
      <TerminalBlock
        code={`# Debian / Ubuntu
sudo apt install libsecret-tools

# Fedora
sudo dnf install libsecret

# Arch
sudo pacman -S libsecret`}
      />
      <H3>Windows</H3>
      <P>
        No extra dependencies. Uses the built-in Windows Credential Manager,
        calling the Win32 CredWriteW / CredReadW / CredDeleteW APIs from
        PowerShell.
      </P>
    </Section>

    {/* Commands */}
    <Section id="add">
      <H2>envsec add</H2>
      <P>Store a secret in the OS credential store.</P>
      <OptionsList
        options={[
          {
            description: "Secret key name (e.g. api.key, db.password)",
            name: "<key>",
          },
          {
            description: "Value to store (omit for interactive masked prompt)",
            name: "--value, -v",
          },
          {
            description: "Expiry duration (e.g. 30m, 2h, 7d, 4w, 3mo, 1y)",
            name: "--expires, -e",
          },
        ]}
      />
      <TerminalBlock
        code={`# Inline value
envsec -c myapp.dev add api.key --value "sk-abc123"

# Interactive masked prompt (omit --value)
envsec -c myapp.dev add api.key

# With expiry duration
envsec -c myapp.dev add api.key -v "sk-abc123" --expires 30d

# Supported units: m (minutes), h (hours), d (days),
# w (weeks), mo (months = 30 days), y (years = 365 days)
# Combinable: 1y6mo, 2w3d, 1d12h
envsec -c myapp.dev add api.key -v "sk-abc123" -e 6mo`}
      />
    </Section>

    <Section id="get">
      <H2>envsec get</H2>
      <P>Retrieve a single secret value.</P>
      <OptionsList
        options={[
          { description: "Secret key name to retrieve", name: "<key>" },
          {
            description:
              "Print only the raw value (no warnings or extra output)",
            name: "--quiet, -q",
          },
          {
            description:
              "Output in JSON format (includes context, key, value, expires_at)",
            name: "--json",
          },
        ]}
      />
      <TerminalBlock
        code={`envsec -c myapp.dev get api.key

# Print only the raw value (no warnings or extra output)
envsec -c myapp.dev get api.key --quiet
envsec -c myapp.dev get api.key -q`}
      />
      <P>
        Use <Mono>--quiet</Mono> (<Mono>-q</Mono>) for scripting — it suppresses
        expiry warnings and outputs only the secret value.
      </P>
    </Section>

    <Section id="delete">
      <H2>envsec delete</H2>
      <P>Remove a secret from the credential store.</P>
      <OptionsList
        options={[
          {
            description:
              "Secret key name to delete (optional if --all is used)",
            name: "<key>",
          },
          { description: "Skip confirmation prompt", name: "--yes, -y" },
          { description: "Delete all secrets in the context", name: "--all" },
        ]}
      />
      <TerminalBlock
        code={`envsec -c myapp.dev delete api.key

# Skip confirmation prompt
envsec -c myapp.dev delete api.key --yes

# Alias
envsec -c myapp.dev del api.key`}
      />
    </Section>

    <Section id="rename">
      <H2>envsec rename</H2>
      <P>
        Rename a secret key within the same context. The value and expiry
        metadata are preserved.
      </P>
      <OptionsList
        options={[
          { description: "Current secret key name", name: "<old-key>" },
          { description: "New secret key name", name: "<new-key>" },
          {
            description: "Overwrite target if it already exists",
            name: "--force, -f",
          },
        ]}
      />
      <TerminalBlock
        code={`# Rename a key
envsec -c myapp.dev rename old.key new.key

# Overwrite target if it already exists
envsec -c myapp.dev rename old.key existing.key --force`}
      />
    </Section>

    <Section id="list">
      <H2>envsec list</H2>
      <P>List all secrets in a context, or list all contexts.</P>
      <OptionsList
        options={[{ description: "Output in JSON format", name: "--json" }]}
      />
      <TerminalBlock
        code={`# List secrets in a context
envsec -c myapp.dev list

# List all contexts (without -c)
envsec list`}
      />
    </Section>

    <Section id="search">
      <H2>envsec search</H2>
      <P>Search secrets or contexts with glob patterns.</P>
      <OptionsList
        options={[
          {
            description: "Glob pattern to search for (e.g. api.*, myapp.*)",
            name: "<pattern>",
          },
          { description: "Output in JSON format", name: "--json" },
        ]}
      />
      <TerminalBlock
        code={`# Search secrets within a context
envsec -c myapp.dev search "api.*"

# Search contexts by pattern
envsec search "myapp.*"`}
      />
    </Section>

    <Section id="move">
      <H2>envsec move</H2>
      <P>
        Move secrets from one context to another. The source secrets are removed
        after moving.
      </P>
      <OptionsList
        options={[
          {
            description:
              "Glob pattern or exact key to move (optional if --all is used)",
            name: "<pattern>",
          },
          {
            description: "Target context to move secrets to",
            name: "--to, -t",
          },
          {
            description: "Move all secrets from source context",
            name: "--all",
          },
          {
            description: "Overwrite existing secrets in the target context",
            name: "--force, -f",
          },
          { description: "Skip confirmation prompt", name: "--yes, -y" },
        ]}
      />
      <TerminalBlock
        code={`# Move a single secret
envsec -c myapp.dev move api.token --to myapp.prod

# Move secrets matching a glob pattern
envsec -c myapp.dev move "redis.*" --to myapp.prod -y

# Move all secrets from one context to another
envsec -c myapp.dev move --all --to myapp.prod -y

# Overwrite existing secrets in the target context
envsec -c myapp.dev move "redis.*" --to myapp.prod --force -y`}
      />
    </Section>

    <Section id="copy">
      <H2>envsec copy</H2>
      <P>
        Copy secrets from one context to another. The source secrets remain
        intact.
      </P>
      <OptionsList
        options={[
          {
            description:
              "Glob pattern or exact key to copy (optional if --all is used)",
            name: "<pattern>",
          },
          {
            description: "Target context to copy secrets to",
            name: "--to, -t",
          },
          {
            description: "Copy all secrets from source context",
            name: "--all",
          },
          {
            description: "Overwrite existing secrets in the target context",
            name: "--force, -f",
          },
          { description: "Skip confirmation prompt", name: "--yes, -y" },
        ]}
      />
      <TerminalBlock
        code={`# Copy a single secret
envsec -c myapp.dev copy api.token --to myapp.staging

# Copy secrets matching a glob pattern
envsec -c myapp.dev copy "redis.*" --to myapp.staging -y

# Copy all secrets from one context to another
envsec -c myapp.dev copy --all --to myapp.staging -y

# Overwrite existing secrets in the target context
envsec -c myapp.dev copy "redis.*" --to myapp.staging --force -y`}
      />
    </Section>

    <Section id="run">
      <H2>envsec run</H2>
      <P>
        Execute a command with secret interpolation. Placeholders like{" "}
        <Mono>{"{key}"}</Mono> are resolved and injected as environment
        variables — values never appear in <Mono>ps</Mono> output.
      </P>
      <OptionsList
        options={[
          {
            description:
              "Command to execute. Use {key} placeholders for secret interpolation",
            name: "<command>",
          },
          {
            description:
              "Inject all context secrets as environment variables (KEY.NAME → KEY_NAME)",
            name: "--inject, -i",
          },
          {
            description: "Save this command for later use",
            name: "--save, -s",
          },
          {
            description:
              "Name for the saved command (prompted interactively if omitted with --save)",
            name: "--name, -n",
          },
        ]}
      />
      <TerminalBlock
        code={`# Run with secret interpolation
envsec -c myapp.dev run 'curl {api.url} -H "Authorization: Bearer {api.token}"'

# Inject ALL context secrets as environment variables
envsec -c myapp.dev run --inject 'node server.js'
envsec -c myapp.dev run -i 'docker compose up'

# Combine --inject with placeholders
envsec -c myapp.dev run --inject 'curl {api.url} -H "Authorization: Bearer $API_TOKEN"'

# Save the command for later
envsec -c myapp.dev run --save --name deploy 'kubectl apply -f - <<< {k8s.manifest}'`}
      />
      <P>
        With <Mono>--inject</Mono> (<Mono>-i</Mono>), every secret in the
        context is exported as an environment variable using UPPER_SNAKE_CASE
        (e.g. <Mono>db.password</Mono> → <Mono>DB_PASSWORD</Mono>). Explicit{" "}
        <Mono>{"{key}"}</Mono> placeholders take precedence over injected
        variables.
      </P>
    </Section>

    <Section id="cmd">
      <H2>envsec cmd</H2>
      <P>Manage saved commands.</P>
      <H3>cmd list</H3>
      <P>List all saved commands.</P>
      <TerminalBlock code="envsec cmd list" />
      <H3>cmd run</H3>
      <P>
        Run a saved command. It runs in the context it was saved with, unless
        you pass <Mono>--context</Mono> / <Mono>-c</Mono> explicitly (envsec
        then warns, showing both contexts). <Mono>ENVSEC_CONTEXT</Mono> is
        ignored here, so a saved command never silently runs against another
        context.
      </P>
      <OptionsList
        options={[
          {
            description: "Name of the saved command to execute",
            name: "<name>",
          },
          {
            description:
              "Suppress informational output (print only command output)",
            name: "--quiet, -q",
          },
          {
            description: "Inject all context secrets as environment variables",
            name: "--inject, -i",
          },
        ]}
      />
      <TerminalBlock
        code={`envsec cmd run deploy

# Run quietly (suppress informational output)
envsec cmd run deploy --quiet
envsec cmd run deploy -q

# Inject all context secrets as env vars
envsec cmd run deploy --inject
envsec cmd run deploy -i

# Run in a different context than the one it was saved with
envsec -c myapp.prod cmd run deploy`}
      />
      <H3>cmd search</H3>
      <P>Search saved commands by name or command string.</P>
      <OptionsList
        options={[
          { description: "Search pattern", name: "<pattern>" },
          { description: "Search only in command names", name: "--name, -n" },
          {
            description: "Search only in command strings",
            name: "--command, -m",
          },
        ]}
      />
      <TerminalBlock code="envsec cmd search psql" />
      <H3>cmd delete</H3>
      <P>Delete a saved command.</P>
      <OptionsList
        options={[
          { description: "Name of the command to delete", name: "<name>" },
        ]}
      />
      <TerminalBlock code="envsec cmd delete deploy" />
    </Section>

    <Section id="env-file">
      <H2>envsec env-file</H2>
      <P>Export secrets to a .env or JSON file.</P>
      <OptionsList
        options={[
          {
            description:
              "Output file path (default: .env, or secrets.json with --format json)",
            name: "--output, -o",
          },
          {
            description: "dotenv (default) or json",
            name: "--format",
          },
        ]}
      />
      <TerminalBlock
        code={`# Default output: .env
envsec -c myapp.dev env-file

# Custom output path
envsec -c myapp.dev env-file --output .env.local

# JSON with the keys as stored: load reads it back exactly
envsec -c myapp.dev env-file --format json
envsec -c other.ctx load --input secrets.json`}
      />
      <P>
        Dotenv names follow the rule described under <Mono>envsec env</Mono>,
        which does not round-trip (<Mono>API_KEY</Mono> is loaded back as{" "}
        <Mono>api.key</Mono>). JSON keeps every key as it is.
      </P>
    </Section>

    <Section id="env">
      <H2>envsec env</H2>
      <P>Export secrets as shell environment variable statements.</P>
      <OptionsList
        options={[
          {
            description:
              "Target shell syntax: bash (default), zsh, fish, powershell",
            name: "--shell, -s",
          },
          {
            description: "Output unset/remove commands instead of export",
            name: "--unset, -u",
          },
        ]}
      />
      <TerminalBlock
        code={`# bash/zsh
eval "$(envsec -c myapp.dev env)"

# fish
envsec -c myapp.dev env --shell fish

# powershell
envsec -c myapp.dev env --shell powershell

# Unset exported variables
eval "$(envsec -c myapp.dev env --unset)"`}
      />
      <P>
        Keys become variable names a shell accepts: uppercase, with dots and
        hyphens turned into underscores and a <Mono>_</Mono> in front of a
        leading digit (<Mono>api.token</Mono> → <Mono>API_TOKEN</Mono>,{" "}
        <Mono>api-key</Mono> → <Mono>API_KEY</Mono>, <Mono>1pw.token</Mono> →{" "}
        <Mono>_1PW_TOKEN</Mono>). If two keys of the context end up with the
        same name, the command fails and names them. The same rule applies to{" "}
        <Mono>env-file</Mono>, <Mono>shell</Mono>, <Mono>run --inject</Mono> and{" "}
        <Mono>share</Mono>.
      </P>
    </Section>

    <Section id="shell">
      <H2>envsec shell</H2>
      <P>
        Spawn a new shell with all secrets from a context injected as
        environment variables. The parent environment is inherited by default.
        Type <Mono>exit</Mono> or press <Mono>Ctrl+D</Mono> to leave — secrets
        are cleared when the session ends.
      </P>
      <OptionsList
        options={[
          {
            description:
              "Shell to spawn (bash, zsh, fish, powershell). Default: auto-detect",
            name: "--shell, -s",
          },
          {
            description: "Do not inherit parent environment variables",
            name: "--no-inherit",
          },
          {
            description: "Suppress startup/exit banner",
            name: "--quiet, -q",
          },
        ]}
      />
      <TerminalBlock
        code={`# Start a shell with secrets loaded
envsec -c myapp.dev shell

# Use a specific shell
envsec -c myapp.dev shell --shell fish

# Don't inherit parent environment variables
envsec -c myapp.dev shell --no-inherit

# Suppress startup/exit banner
envsec -c myapp.dev shell --quiet`}
      />
      <P>
        Keys are converted to UPPER_SNAKE_CASE (e.g. <Mono>api.token</Mono> →{" "}
        <Mono>API_TOKEN</Mono>). On bash and zsh the prompt is prefixed with{" "}
        <Mono>(envsec:context)</Mono> so you know you&apos;re inside an envsec
        session.
      </P>
      <P>
        Supported shells: <Mono>bash</Mono>, <Mono>zsh</Mono>, <Mono>fish</Mono>
        , <Mono>powershell</Mono> / <Mono>pwsh</Mono>. When no{" "}
        <Mono>--shell</Mono> flag is given, envsec auto-detects from the{" "}
        <Mono>$SHELL</Mono> environment variable.
      </P>
    </Section>

    <Section id="load">
      <H2>envsec load</H2>
      <P>Import secrets from a .env or JSON file into a context.</P>
      <OptionsList
        options={[
          {
            description:
              "Input file path, or - to read from stdin (default: .env)",
            name: "--input, -i",
          },
          {
            description:
              "auto (default: JSON when the content starts with {), dotenv or json",
            name: "--format",
          },
          {
            description: "Overwrite existing secrets without prompting",
            name: "--force, -f",
          },
        ]}
      />
      <TerminalBlock
        code={`# Import from .env
envsec -c myapp.dev load

# Custom input file
envsec -c myapp.dev load --input .env.local

# Overwrite existing secrets
envsec -c myapp.dev load --force

# JSON: { "api.token": "abc123", "db": { "password": "s3cret" } }
envsec -c myapp.dev load --input secrets.json

# From stdin
vault kv get -format=json -field=data secret/myapp | envsec -c myapp.dev load --input -`}
      />
      <P>
        Dotenv names are converted to dotted lowercase (<Mono>API_TOKEN</Mono>{" "}
        becomes <Mono>api.token</Mono>). JSON keys are used as written, and
        nested objects are flattened with dots. Every key is checked before
        anything is written.
      </P>
    </Section>

    <Section id="rescue">
      <H2>envsec rescue</H2>
      <P>
        Scan a directory tree for plaintext <Mono>.env</Mono> files and move
        their secrets into the OS keychain. By default it only reports what it
        found: run it again with <Mono>--import</Mono>, then{" "}
        <Mono>--remove-plaintext</Mono> when you are ready. Files are grouped by
        project (the nearest directory with a <Mono>.git</Mono>,{" "}
        <Mono>package.json</Mono>, <Mono>pyproject.toml</Mono>,{" "}
        <Mono>go.mod</Mono>…) and each gets a proposed context such as{" "}
        <Mono>shop.dev</Mono> or <Mono>shop.prod</Mono>. Templates like{" "}
        <Mono>.env.example</Mono> and folders like <Mono>node_modules</Mono> are
        skipped.
      </P>
      <OptionsList
        options={[
          {
            description:
              "Import the secrets into the keychain (without it, rescue only reports)",
            name: "--import, -i",
          },
          {
            description:
              "Delete each .env file whose secrets are all verified in the keychain",
            name: "--remove-plaintext",
          },
          {
            description:
              "With --import, overwrite secrets already in the keychain with a different value",
            name: "--force, -f",
          },
          {
            description: "Do not add the .env files to .gitignore",
            name: "--no-gitignore",
          },
          {
            description: "Maximum directory depth to scan (default: 8)",
            name: "--depth",
          },
        ]}
      />
      <TerminalBlock
        code={`# Report what is there (changes nothing)
envsec rescue ~/projects

# Import the secrets into the keychain
envsec rescue ~/projects --import

# Delete the plaintext files once their secrets are verified
envsec rescue ~/projects --remove-plaintext`}
      />
      <ul className="text-muted-foreground mb-4 list-inside list-disc space-y-1">
        <li>
          <Mono>.env</Mono> and <Mono>.env.local</Mono> map to{" "}
          <Mono>&lt;project&gt;.dev</Mono>, <Mono>.env.production</Mono> to{" "}
          <Mono>&lt;project&gt;.prod</Mono>; files of the same mode are layered
          like Vite and Next.js do.
        </li>
        <li>
          Values reused across projects are reported by name (never by value),
          and files committed to git are flagged so you can rotate them.
        </li>
        <li>
          With <Mono>--import</Mono> the files are added to{" "}
          <Mono>.gitignore</Mono>. Running <Mono>rescue</Mono> again is safe:
          identical secrets count as secured, different ones are kept unless you
          pass <Mono>--force</Mono>.
        </li>
        <li>
          Files are deleted only with <Mono>--remove-plaintext</Mono>, and only
          when every value in them is read back from the keychain unchanged.
        </li>
      </ul>
    </Section>

    <Section id="share">
      <H2>envsec share</H2>
      <P>Encrypt secrets with GPG for team sharing.</P>
      <OptionsList
        options={[
          {
            description:
              "GPG recipient key (email, key ID, or fingerprint) to encrypt for",
            name: "--encrypt-to",
          },
          {
            description:
              "Output file path (default: stdout). Use - for stdout explicitly",
            name: "--output, -o",
          },
          {
            description:
              "Use JSON format inside the encrypted payload (default: .env format)",
            name: "--json",
          },
        ]}
      />
      <TerminalBlock
        code={`# Encrypt for a team member
envsec -c myapp.dev share --encrypt-to [email]

# Save to file
envsec -c myapp.dev share --encrypt-to [email] -o secrets.enc

# JSON format inside encrypted payload
envsec -c myapp.dev --json share --encrypt-to [email] -o secrets.enc`}
      />
      <P>
        The recipient decrypts with <Mono>gpg --decrypt secrets.enc</Mono>. To
        import the payload (either format), pipe it to <Mono>load</Mono>:{" "}
        <Mono>
          gpg --decrypt secrets.enc | envsec -c myapp.dev load --input -
        </Mono>
      </P>
    </Section>

    <Section id="audit">
      <H2>envsec audit</H2>
      <P>Check for expired or expiring secrets.</P>
      <OptionsList
        options={[
          {
            description:
              "Show secrets expiring within this duration (default: 30d). Use 0d for only already-expired",
            name: "--within, -w",
          },
          { description: "Output in JSON format", name: "--json" },
        ]}
      />
      <TerminalBlock
        code={`# Default window: 30 days
envsec -c myapp.dev audit

# Custom window
envsec -c myapp.dev audit --within 7d

# Only already-expired
envsec -c myapp.dev audit --within 0d

# Audit all contexts
envsec audit

# JSON output
envsec -c myapp.dev audit --json`}
      />
    </Section>

    <Section id="trap">
      <H2>envsec trap</H2>
      <P>
        Create a decoy: a context with fake credentials that nobody has a reason
        to read. When somebody reads it, envsec returns the fake value as if
        nothing had happened and{" "}
        <a
          className="text-emerald-400 underline underline-offset-2 hover:text-emerald-300"
          href="#alerts"
        >
          alerts you
        </a>
        .
      </P>
      <H3>trap add</H3>
      <OptionsList
        options={[
          {
            description:
              "Name of the decoy context. It must be unused. Omit it to be asked, which keeps it out of your shell history",
            name: "<name>",
          },
          {
            description:
              "Kind of fake credentials: aws (default), github, stripe or postgres",
            name: "--template",
          },
          {
            description:
              "Read an AWS canary pair as JSON from stdin instead of generating one",
            name: "--stdin",
          },
        ]}
      />
      <TerminalBlock
        code={`# Fake AWS key pair
envsec trap add aws.prod-admin

# Fake GitHub token
envsec trap add github.private --template github

# Asks for the name
envsec trap add

# Import an AWS canary pair: {"AWS_ACCESS_KEY_ID": "…", "AWS_SECRET_ACCESS_KEY": "…"}
envsec trap add aws.canary --stdin < canary.json`}
      />
      <P>
        Write the name down, for example in your password manager. A decoy looks
        like any other context in <Mono>list</Mono>, <Mono>search</Mono>, shell
        completions and the TUI, and no command tells you which contexts are
        decoys.
      </P>
      <H3>trap rm</H3>
      <P>
        Remove a decoy by its exact name. This always raises an alert. If the
        name is not a decoy, nothing is deleted and you get an alert too.
      </P>
      <TerminalBlock code="envsec trap rm aws.prod-admin" />
      <H3>What raises an alert</H3>
      <ul className="text-muted-foreground mb-4 list-inside list-disc space-y-1">
        <li>
          Reading a decoy value through the CLI, the SDK or the TUI:{" "}
          <Mono>get</Mono>, <Mono>run</Mono>, <Mono>env</Mono>,{" "}
          <Mono>shell</Mono>, <Mono>copy</Mono> and so on. Your own reads count
          too.
        </li>
        <li>Overwriting or deleting a decoy.</li>
        <li>
          Not listing its keys, and not <Mono>envsec doctor</Mono>.
        </li>
      </ul>
      <P>
        Keep decoys out of <Mono>ENVSEC_CONTEXT</Mono>, application settings and
        SDK context lists. After a decoy has been read, its name is in the
        alerts: replace it with a new one. With <Mono>--stdin</Mono>, envsec
        only checks the format and cannot tell a real key from a canary, so
        never pass real credentials.
      </P>
    </Section>

    <Section id="alerts">
      <H2>envsec alerts</H2>
      <P>
        Show and change how envsec tells you that a decoy was touched. Without a
        subcommand, it prints the current settings.
      </P>
      <OptionsList
        options={[
          {
            description:
              "window (default) stays until you close it, banner disappears by itself, off shows nothing",
            name: "desktop",
          },
          {
            description:
              "Ask for an HTTPS URL without showing it, and post alerts there. --remove stops it",
            name: "webhook",
          },
          {
            description:
              "on or off (default): return wrong values for real secrets once a decoy is read",
            name: "scramble",
          },
          {
            description: "Return the real values again, after a confirmation",
            name: "restore",
          },
          { description: "Send a test alert to every channel", name: "test" },
          {
            description: "Show the last 500 alerts, newest first",
            name: "log",
          },
        ]}
      />
      <TerminalBlock
        code={`# Show the settings
envsec alerts

# Choose how alerts appear on this computer
envsec alerts desktop banner

# Also send them to a webhook, then check every channel
envsec alerts webhook
envsec alerts test

# See what happened
envsec alerts log`}
      />
      <H3>Where alerts go</H3>
      <ul className="text-muted-foreground mb-4 list-inside list-disc space-y-1">
        <li>
          <Mono>Desktop</Mono>: a window or a banner. Linux needs{" "}
          <Mono>notify-send</Mono> and a desktop session.
        </li>
        <li>
          <Mono>Webhook</Mono>: a JSON body with a <Mono>text</Mono> field, the
          format of Slack incoming webhooks. It holds the computer name, time,
          operation, context and key, never values, directories or process
          names.
        </li>
        <li>
          <Mono>System log</Mono>: always on for macOS and Linux, where only
          root can change it. Not available on Windows.
        </li>
        <li>
          <Mono>envsec alerts log</Mono>: always on, with the directory and up
          to five parent processes. Any process running as you can edit it.
        </li>
      </ul>
      <P>
        Accesses to the same decoy within a minute share one desktop alert and
        one webhook message; both logs record each of them. A change to the
        settings is announced on the current channels before it applies.
      </P>
      <H3>alerts scramble</H3>
      <P>
        With <Mono>scramble on</Mono>, reading a decoy also changes what envsec
        returns for every other secret in the same database: wrong values in the
        same format. The stored secrets do not change. This applies to the CLI,
        the SDK and the TUI, so your own apps get wrong values too until you run{" "}
        <Mono>envsec alerts restore</Mono>.
      </P>
      <TerminalBlock
        code={`envsec alerts scramble on

# When you are safe
envsec alerts restore`}
      />
      <P>
        While secrets are scrambled, do not import back a file written by{" "}
        <Mono>env-file</Mono>: it holds the wrong values. <Mono>copy</Mono>,{" "}
        <Mono>move</Mono> and <Mono>rename</Mono> keep the real ones.
      </P>
    </Section>

    <Section id="secret">
      <H2>envsec secret</H2>
      <P>
        Generate a cryptographically secure random secret. With a key name, the
        value is stored in the context. Without a key, it works as a standalone
        password generator that prints the raw value to stdout.
      </P>
      <OptionsList
        options={[
          {
            description:
              "Secret key name (optional; omit for standalone password generation)",
            name: "<key>",
          },
          {
            description: "Length of the generated secret (default: 32)",
            name: "--length, -l",
          },
          {
            description:
              'Prefix to prepend to the generated secret (e.g. "sk_")',
            name: "--prefix, -p",
          },
          {
            description: "Expiry duration (e.g. 30m, 2h, 7d, 4w, 3mo, 1y)",
            name: "--expires, -e",
          },
          {
            description:
              "Use only alphanumeric characters [a-zA-Z0-9] (default)",
            name: "--alphanumeric, -a",
          },
          {
            description:
              "Include common special characters [a-zA-Z0-9!@#$%^&*]",
            name: "--special, -s",
          },
          {
            description:
              "Use 93 printable ASCII characters: letters, digits and all punctuation except backslash (no space)",
            name: "--all-chars, -A",
          },
          {
            description: "Also print the generated value when it is stored",
            name: "--show",
          },
        ]}
      />
      <TerminalBlock
        code={`# Generate and store a 32-char alphanumeric secret
envsec -c myapp.dev secret api.key

# Custom length and prefix
envsec -c myapp.dev secret api.key --prefix "sk_" --length 48

# Character sets:
#   --alphanumeric (-a)  [a-zA-Z0-9] (default)
#   --special (-s)       [a-zA-Z0-9] + !@#$%^&*
#   --all-chars (-A)     printable ASCII except space and backslash (93 chars)
envsec -c myapp.dev secret db.password --special --length 64

# With expiry
envsec -c myapp.dev secret api.key --prefix "sk_" -l 48 --expires 90d

# Standalone password generator (no store, just print)
envsec secret --length 32
envsec secret --special --length 64 --prefix "pk_"`}
      />
      <P>
        With a key, the value is stored and not printed: read it back with{" "}
        <Mono>envsec get</Mono>, or pass <Mono>--show</Mono> to print it once. A
        key without a context is an error. Without a key nothing is stored: the
        raw value goes to stdout, ready for <Mono>pbcopy</Mono>,{" "}
        <Mono>xclip</Mono> or a pipe.
      </P>
    </Section>

    <Section id="doctor">
      <H2>envsec doctor</H2>
      <P>
        Run a suite of health checks to verify your envsec installation and
        environment. Useful when troubleshooting setup issues.
      </P>
      <OptionsList
        options={[
          {
            description: "Output in JSON format for scripting",
            name: "--json",
          },
        ]}
      />
      <TerminalBlock
        code={`# Run all health checks
envsec doctor

# JSON output
envsec --json doctor`}
      />
      <P>Checks performed:</P>
      <ul className="text-muted-foreground mb-4 list-inside list-disc space-y-1">
        <li>
          <Mono>Version</Mono> — currently installed envsec version
        </li>
        <li>
          <Mono>Platform</Mono> — OS and kernel version, confirms it is
          supported
        </li>
        <li>
          <Mono>Node.js</Mono> — runtime version (22.13+ required)
        </li>
        <li>
          <Mono>Shell</Mono> — active shell detected from the environment
        </li>
        <li>
          <Mono>Environment</Mono> — detects <Mono>ENVSEC_DB</Mono> and{" "}
          <Mono>ENVSEC_CONTEXT</Mono> overrides
        </li>
        <li>
          <Mono>Credential store</Mono> — verifies the OS credential backend is
          accessible (Keychain, Secret Service, or Credential Manager)
        </li>
        <li>
          <Mono>Keychain read/write</Mono> — writes, reads back, and deletes a
          probe secret to confirm full access
        </li>
        <li>
          <Mono>Database</Mono> — checks that the metadata directory and SQLite
          file exist and have correct permissions
        </li>
        <li>
          <Mono>Database integrity</Mono> — queries the schema to confirm the
          database is not corrupted
        </li>
        <li>
          <Mono>Orphaned secrets</Mono> — detects keys present in metadata but
          missing from the keychain
        </li>
        <li>
          <Mono>Expired secrets</Mono> — flags secrets whose expiry date has
          already passed
        </li>
      </ul>
      <P>
        A summary line at the end shows how many checks passed and how many
        failed. Use the <Mono>--json</Mono> flag to get structured output
        suitable for scripting or CI diagnostics.
      </P>
    </Section>

    {/* Interactive TUI */}
    <Section id="tui-overview">
      <H2>Interactive TUI</H2>
      <P>
        envsec includes a full-screen terminal UI for managing secrets without
        memorizing commands. Launch it with <Mono>envsec tui</Mono> or
        optionally pass a context to start in.
      </P>
      <TerminalBlock
        code={`# Launch the TUI
envsec tui

# Launch with a pre-selected context
envsec -c myapp.dev tui`}
      />
      <P>
        The TUI uses raw ANSI escape sequences with zero external dependencies.
        It runs in an alternate screen buffer so your terminal history stays
        clean.
      </P>
    </Section>

    <Section id="tui-views">
      <H2>Views &amp; Screens</H2>
      <P>
        The main menu provides access to nine screens, each covering a core
        envsec workflow.
      </P>
      <H3>Contexts</H3>
      <P>
        Browse all contexts with their secret counts. Press <Mono>s</Mono> to
        set the selected context as the active context for the session,{" "}
        <Mono>x</Mono> to clear the active context, <Mono>Enter</Mono> to view
        its secrets, or <Mono>d</Mono> to delete all secrets in a context (with
        confirmation).
      </P>
      <H3>Secrets</H3>
      <P>
        Lists all secrets in the current context as a table with key, last
        updated, and expiry columns. Press <Mono>Enter</Mono> to reveal a secret
        value, <Mono>a</Mono> to add a new secret, or <Mono>d</Mono> to delete
        the selected secret.
      </P>
      <H3>Add Secret</H3>
      <P>
        Interactive form to store a new secret. Prompts for key, value (masked
        input), and an optional expiry duration (e.g. <Mono>30d</Mono>,{" "}
        <Mono>1y</Mono>, <Mono>6mo</Mono>).
      </P>
      <H3>Search</H3>
      <P>
        Glob pattern search. With a context selected, searches secret keys.
        Without a context, searches context names.
      </P>
      <H3>Saved Commands</H3>
      <P>
        Lists all saved commands in a table with name, command template, and
        context. Press <Mono>d</Mono> to delete a command.
      </P>
      <H3>Audit</H3>
      <P>
        Scans for secrets expiring within 30 days. Shows expired vs. expiring
        status with time distance. Also lists tracked <Mono>.env</Mono> file
        exports and cleans up stale records for files that no longer exist on
        disk.
      </P>
      <H3>Alerts</H3>
      <P>
        Shows and changes the alert settings: <Mono>d</Mono> for the desktop
        alert, <Mono>w</Mono> to set the webhook and <Mono>x</Mono> to remove
        it, <Mono>s</Mono> to turn scrambling on or off. Press <Mono>t</Mono> to
        send a test, <Mono>l</Mono> for the log, and <Mono>r</Mono> to return
        the real values when secrets are scrambled.
      </P>
      <H3>Import .env</H3>
      <P>
        Prompts for a file path (defaults to <Mono>.env</Mono>) and imports all
        key-value pairs into the current context. Keys are converted from{" "}
        <Mono>UPPER_SNAKE_CASE</Mono> to <Mono>dotted.lowercase</Mono>.
      </P>
      <H3>Export .env</H3>
      <P>
        Prompts for an output path (defaults to <Mono>.env</Mono>) and writes
        all secrets from the current context. The export is tracked in metadata
        for the audit view.
      </P>
    </Section>

    <Section id="tui-keyboard">
      <H2>Keyboard Shortcuts</H2>
      <div className="mb-6 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="text-muted-foreground border-b border-white/10">
              <th className="py-2 pr-4 font-medium">Key</th>
              <th className="py-2 font-medium">Action</th>
            </tr>
          </thead>
          <tbody className="text-muted-foreground">
            <tr className="border-b border-white/5">
              <td className="py-2 pr-4">
                <Mono>↑ / ↓</Mono>
              </td>
              <td className="py-2">Navigate menu items and table rows</td>
            </tr>
            <tr className="border-b border-white/5">
              <td className="py-2 pr-4">
                <Mono>Enter</Mono>
              </td>
              <td className="py-2">Select / confirm</td>
            </tr>
            <tr className="border-b border-white/5">
              <td className="py-2 pr-4">
                <Mono>c</Mono>
              </td>
              <td className="py-2">Open contexts view (main menu)</td>
            </tr>
            <tr className="border-b border-white/5">
              <td className="py-2 pr-4">
                <Mono>s</Mono>
              </td>
              <td className="py-2">
                Set selected as active context (contexts view)
              </td>
            </tr>
            <tr className="border-b border-white/5">
              <td className="py-2 pr-4">
                <Mono>x</Mono>
              </td>
              <td className="py-2">Clear active context (contexts view)</td>
            </tr>
            <tr className="border-b border-white/5">
              <td className="py-2 pr-4">
                <Mono>a</Mono>
              </td>
              <td className="py-2">Add a new secret (secrets view)</td>
            </tr>
            <tr className="border-b border-white/5">
              <td className="py-2 pr-4">
                <Mono>d</Mono>
              </td>
              <td className="py-2">Delete selected item</td>
            </tr>
            <tr className="border-b border-white/5">
              <td className="py-2 pr-4">
                <Mono>r</Mono>
              </td>
              <td className="py-2">Reveal secret value (detail view)</td>
            </tr>
            <tr className="border-b border-white/5">
              <td className="py-2 pr-4">
                <Mono>d / w / x / s</Mono>
              </td>
              <td className="py-2">
                Change desktop, webhook or scramble (alerts view)
              </td>
            </tr>
            <tr className="border-b border-white/5">
              <td className="py-2 pr-4">
                <Mono>t / l / r</Mono>
              </td>
              <td className="py-2">Test, log, restore (alerts view)</td>
            </tr>
            <tr className="border-b border-white/5">
              <td className="py-2 pr-4">
                <Mono>Esc</Mono>
              </td>
              <td className="py-2">Go back / cancel</td>
            </tr>
            <tr className="border-b border-white/5">
              <td className="py-2 pr-4">
                <Mono>q</Mono>
              </td>
              <td className="py-2">Quit the TUI</td>
            </tr>
            <tr className="border-b border-white/5">
              <td className="py-2 pr-4">
                <Mono>Ctrl+C</Mono>
              </td>
              <td className="py-2">Quit the TUI</td>
            </tr>
          </tbody>
        </table>
      </div>
    </Section>

    {/* Configuration */}
    <Section id="contexts">
      <H2>Contexts</H2>
      <P>
        A context is a free-form label for grouping secrets — e.g.{" "}
        <Mono>myapp.dev</Mono>, <Mono>stripe-api.prod</Mono>,{" "}
        <Mono>work.staging</Mono>. Most commands require a context specified
        with <Mono>--context</Mono> (or <Mono>-c</Mono>).
      </P>
      <P>
        Keys are one or more dot-separated segments (e.g. <Mono>token</Mono>,{" "}
        <Mono>api.key</Mono>, <Mono>db.prod.password</Mono>), up to 256
        characters. Each segment starts with a letter or digit and may contain
        letters, digits, hyphens and underscores. The last segment becomes the
        credential store&apos;s account; the context and any earlier segments
        form the service.
      </P>
    </Section>

    <Section id="database">
      <H2>Custom Database Path</H2>
      <P>
        By default, metadata is stored at <Mono>~/.envsec/store.sqlite</Mono>.
        Override with <Mono>--db</Mono> or the <Mono>ENVSEC_DB</Mono>{" "}
        environment variable.
      </P>
      <TerminalBlock
        code={`# Project-local database
envsec --db ./local-store.sqlite -c myapp.dev list

# Via environment variable
export ENVSEC_DB=/shared/team/envsec.sqlite
envsec -c myapp.dev list`}
      />
    </Section>

    <Section id="shell-completions">
      <H2>Shell Completions</H2>
      <P>Tab completion for bash, zsh, and fish.</P>
      <div className="mb-4 flex items-center gap-3 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-4 py-3">
        <span aria-hidden="true" className="shrink-0 text-emerald-400">
          ℹ
        </span>
        <p className="text-muted-foreground text-sm leading-relaxed">
          Installed via Homebrew? Shell completions are configured automatically
          — you&apos;re already good to go.
        </p>
      </div>
      <TerminalBlock
        code={`# Bash (add to ~/.bashrc)
eval "$(envsec --completions bash)"

# Zsh: save the script on your fpath, then in ~/.zshrc add
#   fpath=(~/.zfunc $fpath)
# before compinit runs
mkdir -p ~/.zfunc
envsec --completions zsh > ~/.zfunc/_envsec

# Fish (add to ~/.config/fish/config.fish)
envsec --completions fish | source`}
      />
    </Section>

    {/* SDK */}
    <Section id="sdk-overview">
      <H2>SDK Overview</H2>
      <P>
        <Mono>@envsec/sdk</Mono> is a Node.js / Bun SDK that gives your
        applications programmatic access to envsec secrets. Load secrets at
        startup, inject them into <Mono>process.env</Mono>, or manage them with
        a full lifecycle client — no CLI needed.
      </P>
      <P>
        Two API styles are available: a functional one-shot API (
        <Mono>loadSecrets</Mono>, <Mono>withSecrets</Mono>) for simple use
        cases, and a class-based API (<Mono>EnvsecClient</Mono>) for
        multi-operation workflows.
      </P>
    </Section>

    <Section id="sdk-installation">
      <H2>SDK Installation</H2>
      <P>
        Requires Node.js &ge; 22 and a working envsec setup (OS credential store
        accessible).
      </P>
      <CodeBlock code={"npm install @envsec/sdk\n# or\npnpm add @envsec/sdk"} />
    </Section>

    <Section id="sdk-functional-api">
      <H2>Functional API</H2>
      <P>
        One-shot functions for the most common use cases. No lifecycle
        management needed — the client is created and closed automatically.
      </P>
      <H3>loadSecrets</H3>
      <P>
        Load all secrets from one or more contexts. Optionally inject them into{" "}
        <Mono>process.env</Mono>.
      </P>
      <CodeBlock
        code={`import { loadSecrets } from "@envsec/sdk"

// Load only
const secrets = await loadSecrets({ context: "myapp.dev" })
console.log(secrets["api.key"])

// Load and inject into process.env
await loadSecrets({ context: "myapp.prod", inject: true })
// process.env.API_KEY is now set`}
      />
      <H3>withSecrets</H3>
      <P>
        Run a callback with secrets available. When <Mono>inject: true</Mono>,{" "}
        <Mono>process.env</Mono> is automatically restored after the callback
        completes.
      </P>
      <CodeBlock
        code={`import { withSecrets } from "@envsec/sdk"

const result = await withSecrets(
  { context: "myapp.dev", inject: true },
  async (secrets) => {
    // process.env.API_TOKEN is set here
    return fetch(secrets["api.url"])
  }
)
// process.env is restored to its original state`}
      />
    </Section>

    <Section id="sdk-client-api">
      <H2>Client API</H2>
      <P>
        Full lifecycle client for multi-operation workflows. Supports get, set,
        delete, and bulk loading.
      </P>
      <CodeBlock
        code={`import { EnvsecClient } from "@envsec/sdk"

const client = await EnvsecClient.create({ context: "myapp.dev" })

// Read
const apiKey = await client.get("api.key")      // string | null
const dbUrl = await client.require("db.url")     // string (throws if missing)

// Write
await client.set("api.key", "sk-new-value")
await client.set("api.key", "sk-new-value", { expires: "30d" })

// Delete
await client.delete("api.key")

// Bulk
const all = await client.loadAll()               // Record<string, string>
await client.injectEnv()                         // inject all into process.env

// Always close when done
await client.close()`}
      />
    </Section>

    <Section id="sdk-multi-context">
      <H2>Multi-Context</H2>
      <P>
        Pass an array of contexts to merge secrets from multiple sources. Later
        contexts override earlier ones (left-to-right merge).
      </P>
      <CodeBlock
        code={`const client = await EnvsecClient.create({
  context: ["myapp.defaults", "myapp.dev"],
})

// "myapp.dev" values win over "myapp.defaults"
const secrets = await client.loadAll()
await client.close()`}
      />
      <P>
        Write operations (<Mono>set</Mono>, <Mono>delete</Mono>) target the last
        (primary) context.
      </P>
    </Section>

    <Section id="sdk-options">
      <H2>Options Reference</H2>
      <H3>EnvsecClientOptions</H3>
      <div className="mb-6 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="text-muted-foreground border-b border-white/10">
              <th className="py-2 pr-4 font-medium">Option</th>
              <th className="py-2 pr-4 font-medium">Type</th>
              <th className="py-2 font-medium">Description</th>
            </tr>
          </thead>
          <tbody className="text-muted-foreground">
            <tr className="border-b border-white/5">
              <td className="py-2 pr-4">
                <Mono>context</Mono>
              </td>
              <td className="py-2 pr-4">
                <Mono>string | string[]</Mono>
              </td>
              <td className="py-2">
                Context(s) to operate on. Array enables multi-context merge.
              </td>
            </tr>
            <tr className="border-b border-white/5">
              <td className="py-2 pr-4">
                <Mono>dbPath</Mono>
              </td>
              <td className="py-2 pr-4">
                <Mono>string</Mono>
              </td>
              <td className="py-2">
                Override default SQLite path (
                <Mono>~/.envsec/store.sqlite</Mono>).
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <H3>LoadSecretsOptions / WithSecretsOptions</H3>
      <P>
        Extends <Mono>EnvsecClientOptions</Mono> with:
      </P>
      <div className="mb-6 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="text-muted-foreground border-b border-white/10">
              <th className="py-2 pr-4 font-medium">Option</th>
              <th className="py-2 pr-4 font-medium">Type</th>
              <th className="py-2 pr-4 font-medium">Default</th>
              <th className="py-2 font-medium">Description</th>
            </tr>
          </thead>
          <tbody className="text-muted-foreground">
            <tr className="border-b border-white/5">
              <td className="py-2 pr-4">
                <Mono>inject</Mono>
              </td>
              <td className="py-2 pr-4">
                <Mono>boolean</Mono>
              </td>
              <td className="py-2 pr-4">
                <Mono>false</Mono>
              </td>
              <td className="py-2">
                Inject secrets into <Mono>process.env</Mono> after loading.
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <H3>Key Transformation</H3>
      <P>
        When injecting into <Mono>process.env</Mono>, keys are converted to
        UPPER_SNAKE_CASE:
      </P>
      <div className="mb-6 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="text-muted-foreground border-b border-white/10">
              <th className="py-2 pr-4 font-medium">Secret Key</th>
              <th className="py-2 font-medium">Environment Variable</th>
            </tr>
          </thead>
          <tbody className="text-muted-foreground">
            <tr className="border-b border-white/5">
              <td className="py-2 pr-4">
                <Mono>api.token</Mono>
              </td>
              <td className="py-2">
                <Mono>API_TOKEN</Mono>
              </td>
            </tr>
            <tr className="border-b border-white/5">
              <td className="py-2 pr-4">
                <Mono>db.connection</Mono>
              </td>
              <td className="py-2">
                <Mono>DB_CONNECTION</Mono>
              </td>
            </tr>
            <tr className="border-b border-white/5">
              <td className="py-2 pr-4">
                <Mono>redis.cache-url</Mono>
              </td>
              <td className="py-2">
                <Mono>REDIS_CACHE_URL</Mono>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </Section>

    {/* Security */}
    <Section id="security-model">
      <H2>Security Model</H2>
      <P>
        envsec delegates encryption to your OS native credential store. It never
        invents its own crypto. Secret values go straight from your terminal
        into the OS credential store — they are never written to config files,
        logs, or intermediate storage.
      </P>
      <P>
        The <Mono>list</Mono> and <Mono>search</Mono> commands display key names
        only — values are never printed. The <Mono>run</Mono> command injects
        secrets as environment variables of the child process rather than
        interpolating them into the command string, keeping values out of{" "}
        <Mono>ps</Mono> output and shell history.
      </P>
      <P>
        The metadata directory (<Mono>~/.envsec/</Mono>) is created with 0700
        permissions and the SQLite database with 0600, limiting access to the
        owning user.
      </P>
      <P>
        Decoy contexts (<Mono>envsec trap</Mono>) tell you when somebody goes
        through your secrets with envsec. Decoys and real secrets are stored the
        same way: each row in the database has a 32-byte tag that is random for
        a real secret and derived from the value for a decoy, so telling them
        apart takes the value itself.
      </P>
    </Section>

    <Section id="limitations">
      <H2>Known Limitations</H2>
      <ul className="text-muted-foreground list-inside list-disc space-y-3">
        <li>
          The SQLite database stores key names, context names, and timestamps —
          never secret values, but enough to reveal what secrets exist. It also
          keeps the alert log.
        </li>
        <li>
          The <Mono>env-file</Mono> command writes secret values to a .env file
          on disk. Treat the output file accordingly.
        </li>
        <li>
          The <Mono>run</Mono> command passes templates through /bin/sh. Only
          run templates you wrote or trust.
        </li>
        <li>
          Any process running as your OS user can read all secrets across all
          contexts.
        </li>
        <li>
          On Linux, envsec depends on an active D-Bus session and a keyring
          daemon.
        </li>
        <li>
          Decoys only notice reads that go through envsec. A program that reads
          the OS credential store directly raises no alert, and with the value
          it can check whether a secret is a decoy.
        </li>
        <li>
          Decoys block nothing by themselves. Scrambling does not protect what
          was read before the decoy, and a process running as you can change the
          alert settings.
        </li>
      </ul>
    </Section>
  </article>
);
