/**
 * `@envsec/core` — Platform-agnostic secrets management engine.
 * Used by both the envsec CLI and @envsec/sdk.
 * Zero CLI coupling — no yargs, no chalk, no ora.
 */

export type { ContextName as ContextNameType } from "./domain/context-name.js";

// ── Domain ──────────────────────────────────────────────────────────
export { trapTemplates } from "./domain/trap.js";
export type { TrapTemplateName, ReadOperation } from "./domain/trap.js";
export { TrapAlerts } from "./services/trap-alerts.js";
export { ContextName } from "./domain/context-name.js";
export {
  expiresAtFromNow,
  formatLocalDateTime,
  formatTimeDistance,
  parseDuration,
} from "./domain/duration.js";
export type { EnvNameCollision } from "./domain/env-name.js";
export { findEnvNameCollisions, toEnvName } from "./domain/env-name.js";
export type { ParsedKey } from "./domain/secret-key.js";
export { parse as parseSecretKey } from "./domain/secret-key.js";
// ── Errors ──────────────────────────────────────────────────────────
export {
  AbortedError,
  CommandExecutionError,
  CommandNotFoundError,
  EmptyValueError,
  ExpiredSecretError,
  FileAccessError,
  GPGEncryptionError,
  InvalidDurationError,
  InvalidKeyError,
  KeychainError,
  MetadataStoreError,
  MissingSecretsError,
  SecretNotFoundError,
  ShellNotFoundError,
  UnsupportedPlatformError,
} from "./errors.js";
export { LinuxSecretServiceAccessLive } from "./implementations/linux-secret-service-access.js";
export { MacOsKeychainAccessLive } from "./implementations/mac-os-keychain-access.js";
export { writePrivateFile } from "./private-file.js";
// ── Implementations ─────────────────────────────────────────────────
export { PlatformKeychainAccessLive } from "./implementations/platform-keychain-access.js";
export { SqliteMetadataStoreLive } from "./implementations/sqlite-metadata-store.js";
export { WindowsCredentialManagerAccessLive } from "./implementations/windows-credential-manager-access.js";
export { refreshCache } from "./services/completion-cache.js";
export {
  DatabaseConfig,
  DatabaseConfigDefault,
  DatabaseConfigFrom,
  type DatabaseConfigShape,
} from "./services/database-config.js";
export { KeychainAccess } from "./services/keychain-access.js";
export {
  type CommandMetadata,
  type EnvFileExport,
  MetadataStore,
  type SecretMetadata,
} from "./services/metadata-store.js";
// ── Services ────────────────────────────────────────────────────────
export { SecretStore } from "./services/secret-store.js";

// ── UI ──────────────────────────────────────────────────────────────
export {
  badge,
  blue,
  bold,
  cyan,
  dim,
  green,
  icons,
  indent,
  isColorEnabled,
  label,
  magenta,
  red,
  separator,
  stderrUi,
  white,
  yellow,
} from "./ui.js";
