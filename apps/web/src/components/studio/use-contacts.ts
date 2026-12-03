"use client";
import { useCallback, useMemo } from "react";
import type { PeopleGraph } from "@zo-feed/contracts";
import type { ChatContact } from "./ui/messaging";
import type { ContactActions, ContactIdentifier } from "./ui/contact-dialog";
import type { AgentContactActions } from "./ui/agent-contact-fields";
import type { AgentSetupLink, CreatedAgentContact } from "../../shared/agent-contact-setup";
import type { AppContactActions } from "./use-app-contact";
import type { StudioActions } from "./use-studio-actions";
import type { ZoSetupApi } from "./zo-setup-client";

/**
 * The Contact seam of the Studio app (ADR 0029): the People directory's
 * graph, adding Contacts and their identifiers, making agents,
 * and who a new chat can be with.
 */
export function useContacts(actions: StudioActions, isOwner: boolean, zo?: ZoSetupApi) {
  /** Who a new chat can be with: Contacts that have a chat (ADR 0029). */
  const chatContacts = useCallback(async (): Promise<ChatContact[]> => {
    const graph = (
      (await actions("person.list", { includeRelationships: true, includeAgents: true })).data as { graph: PeopleGraph }
    ).graph;
    return graph.people.flatMap((person) =>
      person.chatId
        ? [
            {
              chatId: person.chatId,
              name: person.name,
              avatarUrl: person.avatarUrl ?? null,
              detail:
                person.kind === "agent"
                  ? person.agent?.yours
                    ? "Your agent"
                    : `${person.agent?.ownerName ?? "Someone"}’s agent`
                  : person.tag
                    ? `@${person.tag}`
                    : "Contact",
            },
          ]
        : [],
    );
  }, [actions]);
  const loadPeople = useCallback(async () => {
    const result = await actions("person.list", { includeRelationships: true, includeAgents: true });
    return (result.data as { graph: PeopleGraph }).graph;
  }, [actions]);
  // Adding Contacts and their phone numbers and emails; the owner's alone.
  const contactActions = useMemo<ContactActions>(
    () => ({
      create: async (payload) => ((await actions("person.create", { payload })).data as { personId: string }).personId,
      identifiers: async (personId) =>
        (
          (await actions("person.read", { payload: { personId } })).data as {
            person: { identifiers: (ContactIdentifier & { status?: string })[] };
          }
        ).person.identifiers.filter((identifier) => identifier.status === undefined || identifier.status === "active"),
      assign: async (personId, identifier) => {
        await actions("person.identifier.assign", { payload: { personId, ...identifier } });
      },
      remove: async (personId, identifierId) => {
        await actions("person.identifier.remove", { payload: { personId, identifierId } });
      },
      archive: async (personId) => {
        await actions("person.archive", { payload: { personId } });
      },
    }),
    [actions],
  );
  // Making agents (ADR 0029); the owner's alone.
  const agentActions = useMemo<AgentContactActions | undefined>(
    () =>
      !isOwner
        ? undefined
        : {
            create: async (input) =>
              (await actions("studio.agent.create", { ...input, setup: true })).data as CreatedAgentContact,
            setup: async (agentId) =>
              ((await actions("studio.agent.setup", { agentId })).data as { setupLink: AgentSetupLink }).setupLink,
            connect: async (agentId) =>
              (
                (await actions("studio.agent.setup", { agentId, connect: "oauth", explicitCompletion: true })).data as {
                  pending: { createdAt: string; expiresAt: string };
                }
              ).pending,
            cancel: async (agentId) => {
              await actions("agent.setup.cancel", { agentId });
            },
            revoke: async (agentId) => {
              await actions("agent.credential.revoke", { agentId });
            },
            update: async (agentId) => (await actions("agent.update.request", { agentId })).data as { sent: boolean },
            // The Agent's model and access on the Device that runs it (ADR 0065), from its Edit contact page.
            device: (actionId, input) => actions(actionId, input),
            ...(zo ? { zo } : {}),
          },
    [actions, isOwner, zo],
  );
  const appActions = useCallback<AppContactActions>(
    async (actionId, payload) => (await actions(actionId, payload ? { payload } : {})).data as Record<string, unknown>,
    [actions],
  );
  return { chatContacts, loadPeople, contactActions, agentActions, appActions };
}
