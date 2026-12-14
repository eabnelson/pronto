import type { z } from "zod";

import type { ActionId } from "./definitions";
import type {
  ActionEffect,
  ActionResourceKind,
  ApprovalPolicy,
  Audience,
  AuditSensitivity,
  ExecutionMode,
  IdempotencyPolicy,
} from "./definitions/define";

export type {
  ActionEffect,
  ActionResourceKind,
  ApprovalPolicy,
  AuditSensitivity,
  ExecutionMode,
  IdempotencyPolicy,
} from "./definitions/define";
export type DisclosurePolicy = "non-disclosing" | "current-principal-only";

export interface StudioActionDefinition<TInput extends z.ZodType = z.ZodType, TOutput extends z.ZodType = z.ZodType> {
  readonly id: ActionId;
  readonly version: 1;
  readonly description: string;
  readonly inputSchema: TInput;
  readonly outputSchema: TOutput;
  readonly resultSchema: z.ZodType;
  readonly resource: {
    readonly kind: ActionResourceKind;
    readonly locator: "profile" | "studio" | "resourceId";
  };
  readonly operation: ActionId;
  readonly audience: "current-user" | "shareable" | "principal-bound";
  readonly effect: ActionEffect;
  readonly openWorld: boolean;
  readonly approval: ApprovalPolicy;
  readonly execution: ExecutionMode;
  readonly idempotency: IdempotencyPolicy;
  readonly disclosure: DisclosurePolicy;
  readonly audit: AuditSensitivity;
}

/** Agent products Zo Feed can name when one acts through MCP or the `pronto` command. */
export const AGENT_CLIENTS = {
  "claude-code": "Claude Code",
  codex: "Codex",
  chatgpt: "ChatGPT",
  claude: "Claude",
  gemini: "Gemini",
  cursor: "Cursor",
  muse: "Muse",
  zo: "Zo",
} as const;
export type AgentClient = keyof typeof AGENT_CLIENTS;

export function parseAgentClient(value: unknown): AgentClient | undefined {
  return typeof value === "string" && Object.hasOwn(AGENT_CLIENTS, value) ? (value as AgentClient) : undefined;
}

/**
 * Recognizes a known agent from a self-reported client name. Names are
 * untrusted: anything unrecognized stays anonymous rather than displayed.
 */
export function agentClientFromName(name: string | null | undefined): AgentClient | undefined {
  const value = name?.toLowerCase() ?? "";
  if (/claude[\s-]*code/u.test(value)) return "claude-code";
  if (/\bcodex\b/u.test(value)) return "codex";
  if (/chatgpt|openai/u.test(value)) return "chatgpt";
  if (/\bclaude\b/u.test(value)) return "claude";
  if (/\bgemini\b/u.test(value)) return "gemini";
  if (/\bcursor\b/u.test(value)) return "cursor";
  if (/\bmuse\b/u.test(value)) return "muse";
  if (/\bzo\b/u.test(value)) return "zo";
  return undefined;
}

/**
 * Who is acting. Only the signed-in Person's own web or iOS request is
 * "person"; every other caller acts for them as an "agent" (the default).
 */
export type ActionActor = { readonly kind: "person" } | { readonly kind: "agent" };

export interface ActionExecutionContext {
  readonly actor?: ActionActor;
  readonly surface?: "mcp" | "cli" | "hosted" | "channel" | "schedule";
  /**
   * Which of the Person's own apps sent a "hosted" request, from its
   * User-Agent, for Post attribution only. Set only by the app's action route.
   */
  readonly appClient?: "web" | "ios";
  /** The agent product acting, when known, for activity attribution only. */
  readonly agentClient?: AgentClient;
  /**
   * The agent's server-verified identity (its Mac runner or hosted
   * connection), which "Always allow" trusts. Never derived from a self-reported name.
   */
  readonly agentKey?: string;
  /**
   * The Person decided an agent's request in their agent app's own
   * confirmation prompt (MCP elicitation), not in Zo Feed (ADR 0022).
   * Recorded in the audit only; set only by the MCP adapter from an
   * elicitation answer on the request it asked.
   */
  readonly decidedVia?: { readonly surface: "mcp-elicitation"; readonly agentClient?: AgentClient };
  /** Server-derived requester for audit; authorization and approvals still use principalId. */
  readonly auditPrincipalId?: string;
  readonly principalId: string;
  readonly studioId: string;
  readonly audience: Audience;
  readonly grantRevision: number;
  readonly catalogVersion: string;
  readonly idempotencyKey?: string;
  readonly approvalId?: string;
  readonly approvalSessionId?: string;
  readonly channelConnectionId?: string;
  readonly channelConversationId?: string;
  readonly channelEventId?: string;
  readonly channelSessionId?: string;
  /**
   * The Agent behind a channel action made with its channel Mention credential.
   * Set only by the channel adapter, from the credential. Its absence on a
   * channel action means the Channel Host's own runtime made it.
   */
  readonly channelMentionAgentId?: string;
  readonly channelConversationSpaceId?: string;
  /** Trusted chat origin; unlike channelConversationSpaceId, this does not restrict authority. */
  readonly channelOriginSpaceId?: string;
  readonly scheduleOccurrenceId?: string;
  readonly scheduleLeaseToken?: string;
  readonly channelDeliveryAudience?: Audience;
  readonly measuredCostMicros?: number;
  readonly retryOfActionAttemptId?: string;
}

export type ActionInput<T extends StudioActionDefinition> = z.output<T["inputSchema"]>;

export type ActionOutput<T extends StudioActionDefinition> = z.output<T["outputSchema"]>;
