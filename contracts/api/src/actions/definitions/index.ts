import type { z } from "zod";

import { AGENT_ACTIONS } from "./agents";
import { APP_ACTIONS } from "./apps";
import { APPROVAL_ACTIONS } from "./approvals";
import { ARTIFACT_ACTIONS } from "./artifacts";
import { AUDIT_ACTIONS } from "./audit";
import { CHANNEL_ACTIONS } from "./channels";
import { CHAT_ACTIONS } from "./chat";
import type { AppActionSpec, CatalogActionSpec, DefinedAction } from "./define";
import { GRANT_ACTIONS } from "./grants";
import { NOTIFICATION_ACTIONS } from "./notifications";
import { PEOPLE_ACTIONS } from "./people";
import { PROFILE_ACTIONS } from "./profile";
import { REMINDER_ACTIONS } from "./reminders";
import { SCHEDULE_ACTIONS } from "./schedules";
import { SPACE_ACTIONS } from "./spaces";
import { STUDIO_APP_ACTIONS } from "./studio-app";
import { STUDIO_ACTIONS } from "./studios";
import { WORK_ACTIONS } from "./work";

export * from "./define";

/**
 * Every action, one entry each, in catalog order: the order MCP listings and
 * capability manifests show them in. An area's actions stay together, and a
 * new action goes at the end of its area's file.
 */
export const ACTION_DEFINITIONS = {
  ...STUDIO_APP_ACTIONS,
  ...AGENT_ACTIONS,
  ...CHAT_ACTIONS,
  ...PROFILE_ACTIONS,
  ...STUDIO_ACTIONS,
  ...SPACE_ACTIONS,
  ...ARTIFACT_ACTIONS,
  ...APP_ACTIONS,
  ...GRANT_ACTIONS,
  ...WORK_ACTIONS,
  ...CHANNEL_ACTIONS,
  ...PEOPLE_ACTIONS,
  ...SCHEDULE_ACTIONS,
  ...REMINDER_ACTIONS,
  ...NOTIFICATION_ACTIONS,
  ...AUDIT_ACTIONS,
  ...APPROVAL_ACTIONS,
};

export type ActionId = keyof typeof ACTION_DEFINITIONS;

/** An action of the Studio app's own surface: one defined with `defineAppActions`. */
export type CloudActionId = {
  [Id in ActionId]: (typeof ACTION_DEFINITIONS)[Id] extends { readonly surface: "app" } ? Id : never;
}[ActionId];

/** An action's definition as written, with its own schemas and literal fields. */
export type ActionDefinitionOf<Id extends ActionId> = (typeof ACTION_DEFINITIONS)[Id];

/** What an action's handler receives: its input as the dispatcher parsed it. */
export type ActionInputOf<Id extends ActionId> = z.output<ActionDefinitionOf<Id>["input"]>;

/** Any action's definition, for code that reads fields across the catalog. */
export type AnyActionDefinition =
  DefinedAction<ActionId, CatalogActionSpec, "catalog"> | DefinedAction<ActionId, AppActionSpec, "app">;

export const ACTION_IDS = Object.keys(ACTION_DEFINITIONS) as readonly ActionId[];

/** The definition of an action, typed for reading across the catalog. */
export function actionDefinition(id: ActionId): AnyActionDefinition {
  return ACTION_DEFINITIONS[id];
}

const ACTION_ID_SET = new Set<string>(ACTION_IDS);

export function isActionId(value: string): value is ActionId {
  return ACTION_ID_SET.has(value);
}

/** The app-surface actions, in catalog order. */
export const CLOUD_ACTION_IDS = ACTION_IDS.filter(
  (id): id is CloudActionId => ACTION_DEFINITIONS[id].surface === "app",
);

const CLOUD_ACTION_ID_SET = new Set<string>(CLOUD_ACTION_IDS);

export function isCloudAction(id: string): id is CloudActionId {
  return CLOUD_ACTION_ID_SET.has(id);
}

/**
 * Studio-named aliases for the `cloud.*` action ids (ticket 21): `cloud.x`
 * is also `studio.x`, except where its definition gives another `studioName`
 * (`cloud.bootstrap`, whose Studio name would be the MCP orientation action
 * `studio.bootstrap`). The `cloud.*` ids stay canonical (catalog, approvals,
 * schedules, activity, MCP listings); the aliases are accepted wherever a
 * client names an action, and the web and iOS apps send them. Old `cloud.*`
 * ids from shipped clients are logged so they can retire once no supported
 * client sends them.
 */
export type LegacyCloudActionId = Extract<CloudActionId, `cloud.${string}`>;

export function studioActionName(id: LegacyCloudActionId): string {
  const definition: AnyActionDefinition = ACTION_DEFINITIONS[id];
  return (definition.surface === "app" ? definition.studioName : undefined) ?? `studio.${id.slice("cloud.".length)}`;
}

export const STUDIO_ACTION_ALIASES: ReadonlyMap<string, LegacyCloudActionId> = new Map(
  CLOUD_ACTION_IDS.filter((id): id is LegacyCloudActionId => id.startsWith("cloud.")).map(
    (id) => [studioActionName(id), id] as const,
  ),
);

/** The canonical `cloud.*` id a Studio-named alias stands for. */
export function cloudActionIdForStudioName(name: string): LegacyCloudActionId | undefined {
  return STUDIO_ACTION_ALIASES.get(name);
}

/** True for an old `cloud.*` id, which shipped clients still send. */
export function isLegacyCloudActionId(id: string): id is LegacyCloudActionId {
  return id.startsWith("cloud.") && isCloudAction(id);
}

/** An action id, or the canonical id of its Studio-named alias (ticket 21). */
export function resolveActionId(value: string): ActionId | undefined {
  return isActionId(value) ? value : cloudActionIdForStudioName(value);
}
