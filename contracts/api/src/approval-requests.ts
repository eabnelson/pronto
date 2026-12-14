import { actionDefinition, isActionId } from "./actions/definitions";

/**
 * The one sentence a Person reads before allowing an agent's request
 * (ADR 0022). Every surface shows the same words: the approval card on web and
 * iOS, the approval page, and the agent's awaiting_approval message.
 */
export function describeApprovalRequest(input: {
  readonly actionId: string;
  readonly summary: Readonly<Record<string, unknown>>;
  readonly agentName?: string | undefined;
}): string {
  const agent = input.agentName ?? "Your agent";
  return `${agent} wants to ${approvalRequestPredicate(input.actionId, input.summary)}.`;
}

function approvalRequestPredicate(actionId: string, summary: Readonly<Record<string, unknown>>): string {
  const text = (key: string) => {
    const value = summary[key];
    return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
  };
  const person = text("personName") ?? "someone";
  const target = text("targetPersonName") ?? "someone else";
  const space = text("spaceName") ?? "a space";
  const artifact = text("artifactName") ?? "an item";
  switch (actionId) {
    case "grant.create": {
      const role = text("role");
      return `share ${text("resourceName") ?? "something"} with ${text("recipientEmail") ?? "someone new"}${role === undefined ? "" : ` as ${roleLabel(role)}`}`;
    }
    case "person.access.set": {
      const role = roleLabel(text("role") ?? "viewer");
      return text("currentRole") === undefined
        ? `add ${person} to ${space} as ${role}`
        : `make ${person} ${role} of ${space}`;
    }
    case "artifact.link.create":
      return `publish a link to ${artifact}`;
    case "artifact.access.update":
      return `make ${artifact} public, so anyone with its link can open it`;
    case "cloud.space.create":
      return `create a public space called ${text("name") ?? "New space"}`;
    case "cloud.space.update":
      return `make ${text("actorName") ?? text("name") ?? "a space"} public`;
    case "cloud.space.delete":
      return `permanently delete ${text("actorName") ?? "a space"} and everything in it`;
    case "cloud.profile.update":
      return "make your profile public";
    case "person.identifier.reassign":
      return `move ${text("maskedValue") ?? "a contact detail"} from ${person} to ${target}`;
    case "person.merge":
      return `permanently merge ${person} into ${target}`;
    case "person.link": {
      const account = text("account");
      return `link ${person} to ${account === undefined ? "a Zo Feed account" : `the Zo Feed account ${account}`} and give it ${person === "someone" ? "their" : `${person}'s`} access`;
    }
    case "person.archive":
      return `permanently archive ${person} and remove their access`;
    case "schedule.create":
    case "schedule.update":
      return `turn on the schedule ${text("name") ?? ""}`.trimEnd();
    default:
      return "make a change in your Studio";
  }
}

/** Access roles read as the words the Permissions dialog uses. */
function roleLabel(role: string): string {
  return role === "collaborator" || role === "editor" ? "an editor" : "a viewer";
}

/**
 * What "Always allow" covers for an action (ADR 0022). Only sharing and
 * publishing can be trusted ahead of time; anything that can't be undone
 * always asks.
 */
export type AgentTrustCategory = "share" | "publish";

/** The kind of request an action's definition files it under (`agentTrust`), if any. */
export function agentTrustCategory(actionId: string): AgentTrustCategory | undefined {
  return isActionId(actionId) ? actionDefinition(actionId).agentTrust : undefined;
}

/** How a trusted permission reads in settings: "Claude Code can share with people without asking". */
export const AGENT_TRUST_LABELS: Readonly<Record<AgentTrustCategory, string>> = {
  share: "Share with people without asking",
  publish: "Make things public without asking",
};

/** One agent the Person lets act without asking, as settings list it. */
export interface AgentTrust {
  agentKey: string;
  agentName: string;
  category: AgentTrustCategory;
  createdAt: string;
}
