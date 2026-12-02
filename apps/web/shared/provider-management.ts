import type { CredentialField, UsageProvider } from "@quota/core";

export type CredentialFieldMeta = CredentialField;

export interface ProviderMeta {
  provider: string;
  label: string;
  enabled: boolean;
  /** Brand colour from the provider descriptor; drives the 3px accent strip. */
  accentColor?: string | null;
  credentialFields: CredentialFieldMeta[];
}

export interface CredentialMeta {
  accountId?: string;
  provider: string;
  configuredKeys: string[];
  updatedAt: string;
  fetchedAt: string | null;
  fetchError: string | null;
}

export interface AccountMeta {
  id: string;
  provider: UsageProvider;
  alias: string;
  groupName: string;
  enabled: boolean;
  createdAt: string;
}

export type CredentialStatusKey = "unconfigured" | "error" | "fetched" | "waiting";

/** Credential state as a dictionary key (`status.<key>`) plus a tone for colour. */
export function credentialStatus(credential?: CredentialMeta): { key: CredentialStatusKey; tone: "muted" | "error" | "success" } {
  if (!credential) return { key: "unconfigured", tone: "muted" };
  if (credential.fetchError) return { key: "error", tone: "error" };
  if (credential.fetchedAt) return { key: "fetched", tone: "success" };
  return { key: "waiting", tone: "muted" };
}
