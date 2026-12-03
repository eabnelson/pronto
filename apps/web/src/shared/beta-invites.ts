export interface BetaInvite {
  readonly id: string;
  readonly label: string;
  readonly code: string | null;
  readonly maxUses: number;
  readonly useCount: number;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly status: "active" | "exhausted" | "expired" | "revoked";
}
