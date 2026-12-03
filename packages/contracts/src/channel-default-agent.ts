import { CHANNEL_BINDING_HANDLE_PATTERN } from "./channel-bindings";

/** An Agent as a channel's tag-and-Agents step sees it. */
export interface ChannelAgentCandidate {
  readonly id: string;
  /** Its tag in the Studio, with or without the leading `@`; null without one. */
  readonly tag: string | null;
  /** The Owner's own Agent with an Agent credential: the only kind a channel maps to. */
  readonly routable: boolean;
}

/**
 * The Agent a channel being turned on starts with, and its tag as the
 * channel's tag: the default Agent. There is no default Agent on the server.
 * Zo Feed for Mac turns channels on (through `pronto agents list`, which
 * reports it as `channelDefault`); web and iOS Connections start a channel
 * that has no tag or Agents yet from the same rule:
 *
 * 1. Only the Owner's own Agents with a tag a channel can use count.
 * 2. The one that already answers first on the most of the Studio's channels
 *    wins, so a second channel answers like the first.
 * 3. Otherwise, and on a tie, the first in the Studio's order (as `agents`
 *    lists them).
 *
 * Null when there's no such Agent; the owner then types a tag, and the
 * channel's own runtimes, if its host has any (ADR 0068), answer until an Agent
 * is added (Add contact → Agent).
 */
export function channelDefaultAgent(
  agents: readonly ChannelAgentCandidate[],
  routes: readonly { readonly tagged: readonly { readonly id: string }[] }[],
): { readonly agentId: string; readonly tag: string } | null {
  const candidates = agents.flatMap((agent, index) => {
    if (!agent.routable || agent.tag === null) return [];
    const tag = agent.tag.startsWith("@") ? agent.tag : `@${agent.tag}`;
    return CHANNEL_BINDING_HANDLE_PATTERN.test(tag) ? [{ agentId: agent.id, tag, index }] : [];
  });
  const first = new Map<string, number>();
  for (const route of routes) {
    const id = route.tagged[0]?.id;
    if (id !== undefined) first.set(id, (first.get(id) ?? 0) + 1);
  }
  const [best] = [...candidates].sort(
    (a, b) => (first.get(b.agentId) ?? 0) - (first.get(a.agentId) ?? 0) || a.index - b.index,
  );
  return best === undefined ? null : { agentId: best.agentId, tag: best.tag };
}

/** Why a typed tag can't be a channel's tag. */
export type ChannelTagProblem = "empty" | "invalid";

/** What Zo Feed for Mac, web and iOS say about a tag they can't use (`RouteTag` in Swift). */
export const CHANNEL_TAG_PROBLEM_MESSAGES: Readonly<Record<ChannelTagProblem, string>> = {
  empty: "Enter a tag, like @dot.",
  invalid: "A tag starts with a letter or number, then up to 31 letters, numbers, dots, dashes or underscores.",
};

/**
 * A channel's tag as the Owner types it: trimmed, with `@` added when it's
 * missing, and checked against `CHANNEL_BINDING_HANDLE_PATTERN` before
 * `channel.settings.update` sees it. The server stores it lowercased.
 */
export function normalizeChannelTag(
  input: string,
): { readonly ok: true; readonly tag: string } | { readonly ok: false; readonly problem: ChannelTagProblem } {
  const trimmed = input.trim();
  const body = trimmed.startsWith("@") ? trimmed.slice(1) : trimmed;
  if (body === "") return { ok: false, problem: "empty" };
  const tag = `@${body}`;
  return CHANNEL_BINDING_HANDLE_PATTERN.test(tag) ? { ok: true, tag } : { ok: false, problem: "invalid" };
}

/**
 * What the Owner is told before saving a new tag for a channel (Zo Feed for
 * Mac, web and iOS say the same, `RouteTag.changeWarnings` in Swift): the old
 * tag stops working in existing chats, and a tag that was an alias stops
 * being one, taking its own Agents with it.
 */
export function channelTagChangeWarnings(previous: string | null, next: string, aliases: readonly string[]): string[] {
  const warnings: string[] = [];
  if (previous !== null && previous.toLowerCase() !== next.toLowerCase()) {
    warnings.push(`People in existing chats need to use ${next}; ${previous} will stop working.`);
  }
  if (aliases.some((alias) => alias.toLowerCase() === next.toLowerCase())) {
    warnings.push(
      `${next} is an alias of this channel now. Saving makes it the tag and removes the alias and its own Agents.`,
    );
  }
  return warnings;
}

/**
 * Why a channel's tag and Agents weren't all saved: the Agents may be saved
 * when only the tag failed, and the server's remediation says why when it
 * gives one (`ChannelSaveError.message` in Swift).
 */
export function channelSaveFailureMessage(failure: {
  readonly agentsSaved: boolean;
  readonly reason?: string | undefined;
}): string {
  if (failure.agentsSaved) return `The Agents were saved; the tag wasn’t. ${failure.reason ?? "Try again."}`;
  return failure.reason ?? "The tag and Agents couldn’t be saved. Try again.";
}
