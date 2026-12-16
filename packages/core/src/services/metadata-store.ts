import { Context } from "effect";
import type { Effect } from "effect";

import type { AlertLogEntry } from "../domain/alert.js";
import type {
  CommandNotFoundError,
  MetadataStoreError,
  SecretNotFoundError,
} from "../errors.js";

export interface SecretMetadata {
  readonly created_at: string;
  readonly expires_at: string | null;
  readonly key: string;
  readonly updated_at: string;
}

export interface ScrambleState {
  readonly seed: string;
  readonly since: string;
}

/** What decoys and alerts need from the metadata store. */
export interface AlertRepository {
  /** Recorded events, newest first. */
  readonly log: () => Effect.Effect<AlertLogEntry[], MetadataStoreError>;
  /**
   * Store an event. `notify` is false when another event for the same context
   * was already notified after `quietSince`.
   */
  readonly record: (
    event: AlertLogEntry,
    quietSince: string | null
  ) => Effect.Effect<{ readonly notify: boolean }, MetadataStoreError>;
  /** When real secrets started to be returned scrambled, if they are. */
  readonly scrambling: () => Effect.Effect<
    ScrambleState | null,
    MetadataStoreError
  >;
  /** Start scrambling. Keeps the current state when it is already on. */
  readonly startScrambling: (
    state: ScrambleState
  ) => Effect.Effect<void, MetadataStoreError>;
  readonly stopScrambling: () => Effect.Effect<void, MetadataStoreError>;
  readonly tag: (
    context: string,
    key: string
  ) => Effect.Effect<string | null, MetadataStoreError>;
}

export class MetadataStore extends Context.Service<
  MetadataStore,
  {
    /** Absent in adapters that only store ordinary secrets. */
    readonly alerts?: AlertRepository;
    readonly upsert: (
      env: string,
      key: string,
      expiresAt?: string | null,
      tag?: string
    ) => Effect.Effect<void, MetadataStoreError>;
    readonly get: (
      env: string,
      key: string
    ) => Effect.Effect<
      SecretMetadata,
      SecretNotFoundError | MetadataStoreError
    >;
    readonly remove: (
      env: string,
      key: string
    ) => Effect.Effect<void, MetadataStoreError>;
    readonly search: (
      env: string,
      pattern: string
    ) => Effect.Effect<{ key: string }[], MetadataStoreError>;
    readonly list: (
      env: string
    ) => Effect.Effect<
      { key: string; updated_at: string; expires_at: string | null }[],
      MetadataStoreError
    >;
    readonly searchContexts: (
      pattern: string
    ) => Effect.Effect<
      { context: string; count: number }[],
      MetadataStoreError
    >;
    readonly listContexts: () => Effect.Effect<
      { context: string; count: number }[],
      MetadataStoreError
    >;
    readonly saveCommand: (
      name: string,
      command: string,
      context: string
    ) => Effect.Effect<void, MetadataStoreError>;
    readonly getCommand: (
      name: string
    ) => Effect.Effect<
      CommandMetadata,
      CommandNotFoundError | MetadataStoreError
    >;
    readonly searchCommands: (
      pattern: string,
      field: "name" | "command" | "all"
    ) => Effect.Effect<CommandMetadata[], MetadataStoreError>;
    readonly listCommands: () => Effect.Effect<
      CommandMetadata[],
      MetadataStoreError
    >;
    readonly removeCommand: (
      name: string
    ) => Effect.Effect<void, CommandNotFoundError | MetadataStoreError>;
    readonly beginBatch: () => Effect.Effect<void, MetadataStoreError>;
    readonly endBatch: () => Effect.Effect<void, MetadataStoreError>;
    readonly listExpiring: (
      env: string,
      withinMs: number
    ) => Effect.Effect<SecretMetadata[], MetadataStoreError>;
    readonly listAllExpiring: (
      withinMs: number
    ) => Effect.Effect<
      (SecretMetadata & { env: string })[],
      MetadataStoreError
    >;
    readonly trackEnvFileExport: (
      context: string,
      path: string
    ) => Effect.Effect<void, MetadataStoreError>;
    readonly listEnvFileExports: () => Effect.Effect<
      EnvFileExport[],
      MetadataStoreError
    >;
    readonly removeEnvFileExport: (
      path: string
    ) => Effect.Effect<void, MetadataStoreError>;
  }
>()("envsec/MetadataStore") {}

export interface CommandMetadata {
  readonly command: string;
  readonly context: string;
  readonly created_at: string;
  readonly name: string;
}

export interface EnvFileExport {
  readonly context: string;
  readonly created_at: string;
  readonly path: string;
}
