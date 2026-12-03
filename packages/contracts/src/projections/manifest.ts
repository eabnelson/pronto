import { ACTION_IDS, STUDIO_ACTION_ALIASES, type ActionId, type Audience } from "../actions/definitions";
import { z } from "zod";

import type { StudioActionDefinition } from "../actions/definition";

export interface CapabilityManifest {
  readonly studioId: string;
  readonly principalId: string;
  readonly audience: Audience;
  readonly grantRevision: number;
  readonly catalogVersion: string;
  readonly expiresAt: string;
  readonly actions: readonly ProjectedAction[];
}

export interface ProjectedAction {
  readonly id: ActionId;
  readonly version: 1;
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
  readonly outputSchema: Readonly<Record<string, unknown>>;
  readonly resource: StudioActionDefinition["resource"];
  readonly audience: StudioActionDefinition["audience"];
  readonly effect: StudioActionDefinition["effect"];
  readonly openWorld: StudioActionDefinition["openWorld"];
  readonly approval: StudioActionDefinition["approval"];
  readonly execution: StudioActionDefinition["execution"];
  readonly idempotency: StudioActionDefinition["idempotency"];
  readonly disclosure: StudioActionDefinition["disclosure"];
  readonly audit: StudioActionDefinition["audit"];
}

export function projectAction(definition: StudioActionDefinition): ProjectedAction {
  return {
    id: definition.id,
    version: definition.version,
    description: definition.description,
    inputSchema: z.toJSONSchema(definition.inputSchema) as Readonly<Record<string, unknown>>,
    outputSchema: z.toJSONSchema(definition.resultSchema) as Readonly<Record<string, unknown>>,
    resource: definition.resource,
    audience: definition.audience,
    effect: definition.effect,
    openWorld: definition.openWorld,
    approval: definition.approval,
    execution: definition.execution,
    idempotency: definition.idempotency,
    disclosure: definition.disclosure,
    audit: definition.audit,
  };
}

export function toMcpToolName(id: ActionId): string {
  return id.replaceAll(".", "_");
}

// MCP tool names are snake_case only. The dotted ActionId spelling was
// accepted for a while and retired once a release logged no caller using it
// (ticket 20).
const MCP_TOOL_NAME_TO_ACTION_ID: ReadonlyMap<string, ActionId> = new Map(
  ACTION_IDS.map((id): readonly [string, ActionId] => [toMcpToolName(id), id]).concat(
    // Studio-named aliases of the cloud.* actions (ticket 21).
    [...STUDIO_ACTION_ALIASES].map(([name, id]) => [name.replaceAll(".", "_"), id] as const),
  ),
);

export function fromMcpToolName(name: string): ActionId | undefined {
  return MCP_TOOL_NAME_TO_ACTION_ID.get(name);
}

export function projectMcpTools(manifest: CapabilityManifest) {
  return manifest.actions.map((action) => ({
    name: toMcpToolName(action.id),
    description: action.description,
    inputSchema: action.inputSchema,
    outputSchema: action.outputSchema,
    annotations: {
      readOnlyHint: action.effect === "read",
      destructiveHint: action.effect === "destructive",
      openWorldHint: action.openWorld,
    },
  }));
}
