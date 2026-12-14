import { ACTION_IDS, CLOUD_ACTION_IDS, actionDefinition, type ActionId, type CloudActionId } from "../definitions";
import type {
  ActionEffect,
  ActionResourceKind,
  ApprovalPolicy,
  AuditSensitivity,
  ExecutionMode,
  IdempotencyPolicy,
} from "../definition";

// Every list here is read off the action definitions (../definitions). To
// change what one says about an action, change that action's entry.

function record<Id extends ActionId, Value>(ids: readonly Id[], value: (id: Id) => Value): Readonly<Record<Id, Value>> {
  return Object.fromEntries(ids.map((id) => [id, value(id)])) as Readonly<Record<Id, Value>>;
}

/** Each app-surface action's effect. */
export const CLOUD_ACTION_EFFECTS: Readonly<Record<CloudActionId, ActionEffect>> = record(
  CLOUD_ACTION_IDS,
  (id) => actionDefinition(id).effect,
);

/** Each action's effect, as its definition judges it from the handler. */
export const ACTION_EFFECTS: Readonly<Record<ActionId, ActionEffect>> = record(
  ACTION_IDS,
  (id) => actionDefinition(id).effect,
);

/** Whether each action's handler reaches a system outside Zo Feed. */
export const ACTION_OPEN_WORLD: Readonly<Record<ActionId, boolean>> = record(
  ACTION_IDS,
  (id) => actionDefinition(id).openWorld === true,
);

export interface ActionMetadata {
  readonly resourceKind: ActionResourceKind;
  readonly locator: "profile" | "studio" | "resourceId";
  readonly effect: ActionEffect;
  readonly openWorld: boolean;
  readonly approval: ApprovalPolicy;
  readonly execution: ExecutionMode;
  readonly idempotency: IdempotencyPolicy;
  readonly audience: "current-user" | "shareable" | "principal-bound";
  readonly audit: AuditSensitivity;
}

export const ACTION_METADATA: Readonly<Record<ActionId, ActionMetadata>> = record(ACTION_IDS, (id) => {
  const definition = actionDefinition(id);
  return {
    resourceKind: definition.resource.kind,
    locator: definition.resource.locator,
    effect: definition.effect,
    openWorld: definition.openWorld === true,
    approval: definition.approval,
    execution: definition.execution ?? "synchronous",
    idempotency: definition.idempotency,
    audience: definition.audience ?? "current-user",
    audit: definition.audit,
  };
});
