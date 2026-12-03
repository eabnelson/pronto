import type { StudioActionDefinition } from "./definition";
import { ACTION_IDS, actionDefinition, type ActionId } from "./definitions";
import { actionOutputSchema, actionResultSchema, actionResultSchemaFor } from "./schemas";

export { ACTION_CATALOG_VERSION } from "../version";

/**
 * Each action as the dispatcher, `describe_action` and the capability
 * manifest read it, built from its definition (./definitions).
 */
export const ACTION_REGISTRY = new Map<ActionId, StudioActionDefinition>(
  ACTION_IDS.map((id) => {
    const spec = actionDefinition(id);
    const outputSchema = spec.output ?? actionOutputSchema;
    const definition: StudioActionDefinition = {
      id,
      version: 1,
      description: spec.description,
      inputSchema: spec.input,
      outputSchema,
      resultSchema: outputSchema === actionOutputSchema ? actionResultSchema : actionResultSchemaFor(outputSchema),
      resource: spec.resource,
      operation: id,
      audience: spec.audience ?? "current-user",
      effect: spec.effect,
      openWorld: spec.openWorld === true,
      approval: spec.approval,
      execution: spec.execution ?? "synchronous",
      idempotency: spec.idempotency,
      disclosure: spec.resource.locator === "profile" ? "current-principal-only" : "non-disclosing",
      audit: spec.audit,
    };
    return [id, definition];
  }),
);

export function getActionDefinition(id: ActionId): StudioActionDefinition {
  const definition = ACTION_REGISTRY.get(id);
  if (definition === undefined) {
    throw new Error(`missing_action_definition:${id}`);
  }
  return definition;
}
