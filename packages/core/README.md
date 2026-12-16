# @envsec/core

Core secrets management engine for [envsec](https://github.com/davidnussio/envsec) — native OS credential store adapters and SQLite metadata database.

## Overview

This package provides the foundational services used by the `envsec` CLI and `@envsec/sdk`:

- **KeychainAccess** — platform-specific credential store adapters (macOS Keychain, Linux Secret Service, Windows Credential Manager)
- **MetadataStore** — SQLite-based metadata tracking (key names, timestamps, expiry)
- **SecretStore** — high-level facade combining keychain operations with metadata
- **Domain types** — validated schemas for context names, secret keys, and durations

## Installation

```bash
npm install @envsec/core
# or
pnpm add @envsec/core
```

> Most users should use `envsec` (CLI) or `@envsec/sdk` (programmatic API) instead of this package directly.

## Architecture

Built with [Effect 4](https://effect.website) (`effect@4.0.0`) using the layered service pattern.

1. **Services** define interfaces as `Context.Service`
2. **Implementations** provide concrete `Layer` instances
3. **SecretStore** composes `KeychainAccess` + `MetadataStore` into a single facade

## Decoys and alerts

A decoy is an ordinary secret with a synthetic value. Every row of the metadata store has a `tag`: random for real secrets, an HMAC keyed by the value for decoys, so the database alone does not tell them apart. `SecretStore.get`, `set` and `remove` check the tag and report through `store.alerts`. Use `SecretStore.isStored` for health checks: it raises no alert and returns no value.

With the `scramble` setting on, reading a decoy stores a random seed, and `get` then returns `scramble(seed, name, value)` for ordinary secrets. Writing such a value back in the same process stores the real one. `store.alerts.restore()` removes the seed.

`AlertChannels` is a `Context.Reference` with the desktop, system log and webhook channels. Replace it in tests so they do not alert a real user. Custom metadata stores without the optional `alerts` repository keep working with ordinary secrets only.

## Supported Platforms

| OS | Backend | Tool / API |
| --- | --- | --- |
| macOS | Keychain | `security` CLI |
| Linux | Secret Service API (D-Bus) | `secret-tool` (libsecret) |
| Windows | Credential Manager | PowerShell P/Invoke (advapi32 `CredWriteW` / `CredReadW` / `CredDeleteW`) |

## License

MIT
