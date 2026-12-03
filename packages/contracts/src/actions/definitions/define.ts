import type { z } from "zod";

import type { AgentTrustCategory } from "../../approval-requests";

export type HumanRole = "owner" | "collaborator" | "viewer";

export type Audience =
  | { readonly kind: "current-user" }
  | { readonly kind: "public" }
  | { readonly kind: "principals"; readonly principalIds: readonly string[] };

export type ActionResourceKind =
  | "profile"
  | "studio"
  | "instruction"
  | "space"
  | "artifact"
  | "resource"
  | "secret"
  | "work"
  | "schedule"
  | "approval";

/**
 * "ask": an agent must get the Person's Allow first when the request shares
 * with someone new or cannot be undone. The Person acting directly never asks.
 */
export type ApprovalPolicy = "never" | "ask" | "activation";
export type ActionEffect = "read" | "write" | "destructive";
export type ExecutionMode = "synchronous" | "durable";
export type IdempotencyPolicy = "none" | "required";
export type AuditSensitivity = "standard" | "security" | "secret";

/**
 * Everything the contract says about one action. Each action is one entry in
 * its area's file in this directory, and every list of actions anywhere (the
 * registry, role bundles, what asks for approval, the MCP tools) is derived
 * from these entries. To add an action, write its entry; see "Adding an
 * action" in apps/web/AGENTS.md for the rest.
 *
 * What a wrong default could expose has none: approval, audit sensitivity and
 * who may call it are stated on every action.
 */
interface ActionSpec {
  /** What the action does, as `describe_action` and the MCP tool list show it. */
  readonly description: string;
  /** The request. The dispatcher validates it, and the handler receives its parsed value. */
  readonly input: z.ZodType;
  /** The handler's result. Left out: the plain `{ resourceId, status, data }` envelope. */
  readonly output?: z.ZodType;
  readonly resource: {
    /** The kind of thing the action is about, recorded with it when the handler names nothing else. */
    readonly kind: ActionResourceKind;
    /**
     * What it is authorized against: the caller's own profile, the Studio, or
     * the `resourceId` in its input.
     */
    readonly locator: "profile" | "studio" | "resourceId";
  };
  /**
   * "destructive" only for what cannot be undone or removes access. A soft
   * delete is a "write". Judged from the handler, not from `idempotency`:
   * `studio.bootstrap` makes a Studio row and is a write though it takes no key.
   */
  readonly effect: ActionEffect;
  /** True only when the handler reaches a system outside Zo Feed (a provider's API or its OAuth flow). */
  readonly openWorld?: true;
  /**
   * "ask": an agent asks the Person first, because the request shares with
   * someone new or cannot be undone (ADR 0022); the dispatcher asks only when
   * the request widens exposure now. Narrowing (revoking access or a link,
   * lowering a role) never asks. "activation": a Schedule being made or resumed.
   */
  readonly approval: ApprovalPolicy;
  /** The "Always allow" a Person can give an agent for this kind of request. */
  readonly agentTrust?: AgentTrustCategory;
  /** "durable": the result is accepted work that finishes later. Left out: it finishes in the request. */
  readonly execution?: "durable";
  /** "required": a change, which takes an idempotency key. "none": a read, or setup that is safe to repeat. */
  readonly idempotency: IdempotencyPolicy;
  /** Who the result may be shown to. Left out: the caller only. */
  readonly audience?: "shareable" | "principal-bound";
  /** "security": the audit marks it as changing who can see or do what. */
  readonly audit: AuditSensitivity;
  /** Anyone can do this in a public Space, signed in or not. */
  readonly publicSpace?: true;
  /** In a Space, only the Studio's Owner (or a service acting for them) does this, whatever role a person holds there. */
  readonly ownerOnlyInSpace?: true;
}

/** An action reached through the role a person holds on its Space or Artifact. */
export interface CatalogActionSpec extends ActionSpec {
  /**
   * The least role whose bundle holds the action; each higher role holds it
   * too. "none": no role does, and only a service principal given the action
   * by name can call it.
   */
  readonly role: HumanRole | "none";
  /** Sharing: a grant also needs `canShare` to do this. */
  readonly share?: true;
}

/**
 * An action of the Studio app's own surface (the feed, Posts, Chat, Agents),
 * routed by `executeCloudAction` and also named `studio.*` (ticket 21). The
 * Owner has all of them.
 */
export interface AppActionSpec extends ActionSpec {
  /** The least access to a Space that reaches the action: View, Edit, or only the Owner. */
  readonly spaceAccess: "view" | "edit" | "owner";
  /** Its Studio-named alias when that isn't `studio.` in place of `cloud.`. */
  readonly studioName?: string;
}

export type DefinedAction<Id extends string, Spec, Surface extends "catalog" | "app"> = Spec & {
  readonly id: Id;
  readonly surface: Surface;
};

/** One area's actions, in catalog order: the order MCP listings and capability manifests show them in. */
export function defineActions<Specs extends Readonly<Record<string, CatalogActionSpec>>>(
  specs: Specs,
): { readonly [Id in keyof Specs & string]: DefinedAction<Id, Specs[Id], "catalog"> } {
  return withIds(specs, "catalog");
}

/** One area's app-surface actions, in catalog order. */
export function defineAppActions<Specs extends Readonly<Record<string, AppActionSpec>>>(
  specs: Specs,
): { readonly [Id in keyof Specs & string]: DefinedAction<Id, Specs[Id], "app"> } {
  return withIds(specs, "app");
}

function withIds<Specs extends Readonly<Record<string, object>>, Surface extends "catalog" | "app">(
  specs: Specs,
  surface: Surface,
): { readonly [Id in keyof Specs & string]: DefinedAction<Id, Specs[Id], Surface> } {
  return Object.fromEntries(Object.entries(specs).map(([id, spec]) => [id, { ...spec, id, surface }])) as {
    readonly [Id in keyof Specs & string]: DefinedAction<Id, Specs[Id], Surface>;
  };
}
