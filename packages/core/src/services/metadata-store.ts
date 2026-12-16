import { Context } from "effect";
import type { Effect } from "effect";

import type { Trap, TrapLogEntry } from "../domain/trap.js";
import type {
  CommandNotFoundError,
  MetadataStoreError,
  SecretNotFoundError,
} from "../errors.js";

export type ContextScope = "ordinary" | "cli" | "all";

type Query<A> = Effect.Effect<A, MetadataStoreError>;

export interface TrapRepository {
  readonly add: (
    trap: Trap,
    fingerprints: Record<string, string>
  ) => Query<void>;
  readonly containsFingerprint: (digest: string) => Query<boolean>;
  readonly find: (context: string) => Query<Trap | null>;
  readonly list: () => Query<Trap[]>;
  readonly log: () => Query<TrapLogEntry[]>;
  readonly record: (event: TrapLogEntry) => Query<void>;
  readonly remove: (trap: Trap) => Query<void>;
}

export interface SecretMetadata {
  readonly created_at: string;
  readonly expires_at: string | null;
  readonly key: string;
  readonly updated_at: string;
}

export class MetadataStore extends Context.Service<
  MetadataStore,
  {
    readonly traps?: TrapRepository;
    readonly upsert: (
      env: string,
      key: string,
      expiresAt?: string | null
    ) => Effect.Effect<void, MetadataStoreError>;
    readonly get: (
      env: string,
      key: string,
      scope?: "ordinary" | "all"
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
      pattern: string,
      scope?: ContextScope
    ) => Effect.Effect<
      { context: string; count: number }[],
      MetadataStoreError
    >;
    readonly listContexts: (
      scope?: ContextScope
    ) => Effect.Effect<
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
