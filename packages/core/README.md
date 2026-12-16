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

## Local decoys

The SQLite implementation supplies a decoy registry and a bounded local event log. `SecretStore.listContexts()` excludes decoys from routine maintenance. Pass `"cli"` to include visible decoys. Hidden decoys remain accessible by explicit name. Explicit `SecretStore.get` calls on decoys record read events. Values are kept in a separate credential-store service. Direct reads through a native adapter cannot be monitored. Custom metadata stores without the optional `traps` repository continue to support ordinary secrets.

## Supported Platforms

| OS | Backend | Tool / API |
| --- | --- | --- |
| macOS | Keychain | `security` CLI |
| Linux | Secret Service API (D-Bus) | `secret-tool` (libsecret) |
| Windows | Credential Manager | PowerShell P/Invoke (advapi32 `CredWriteW` / `CredReadW` / `CredDeleteW`) |

## License

MIT
