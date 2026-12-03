/**
 * What a channel's row says in Connections on web and iOS and in the hub of
 * Zo Feed for Mac (pronto-hub ticket 18), word for word.
 * `apps/ios/scripts/generate-status-words.ts` writes every string here into
 * the shared Swift package (`ChannelCopy.swift` in ProntoKit), and `check:ios`
 * fails when the Swift copy drifts. `{tags}` and `{name}` are filled by
 * `fillDeviceCopy` here and `ChannelCopy.fill` there.
 *
 * Who answers is worked out by `channelAnswerLines` below; iOS and the Mac
 * mirror it in `ChannelAnswers.swift`, and both are tested on the same cases.
 */
export const CHANNEL_COPY = {
  heading: "Channels",
  description:
    "Chats outside the app where people message this Studio, like an iMessage group, a WhatsApp chat or a Slack channel.",
  /** After a channel's name, when the Owner has more than one Device. */
  onDevice: "on {name}",
  edit: "Edit",
  editorTitle: "Tag and Agents",
  whenTagged: "When tagged {tags}",
  /** In place of `whenTagged` while the channel has no tag. */
  noTag: "No tag yet",
  withoutTag: "Without a tag",
  /** The Mac's own Codex or Claude Code, the last to answer. */
  thisMac: "This Mac",
  /** No Agents, and no runtime on its Mac. */
  nobodyAnswers: "Nobody answers yet",
  repliesWhenMentioned: "Replies when mentioned",
  alwaysOn: "Always on",
  notOn: "Not on yet",
  download: "Download Zo Feed to turn this on",
  /** The Owner already has a Mac with Zo Feed: the channel is turned on there. */
  turnOnInMac: "Turn on in Zo Feed for Mac",
  none: "No channels yet.",
  closing: "Zo Feed for Mac runs these channels on your Mac.",
} as const;

/** The arrow between Agents in the order they answer: "Zo Feed → Claude → This Mac". */
export const CHANNEL_ANSWER_ARROW = " → ";

interface AnswerAgent {
  readonly name: string;
}
interface AnswerRoute {
  readonly tagged: readonly AnswerAgent[];
  readonly untagged: readonly AnswerAgent[];
  readonly aliases?: readonly { readonly tag: string; readonly agents: readonly AnswerAgent[] }[] | undefined;
}

/** One labelled row of a channel's summary: when it applies, and who answers, in order. */
export interface ChannelAnswerLine {
  readonly key: string;
  readonly label: string;
  /** Names in the order they answer, the Mac last. Empty: nobody answers yet. */
  readonly answers: readonly string[];
}

/**
 * Who answers a channel, as labelled rows: tagged messages first (an alias
 * with Agents of its own gets its own row), then messages without a tag. A
 * tagged message falls back to the untagged Agents when the tag has none.
 * `thisMac` is whether the channel's Mac has a runtime of its own to answer
 * last; a channel on a Mac without one simply has no "This Mac" entry.
 */
export function channelAnswerLines(
  channel: {
    readonly handle: string | null;
    readonly triggerAliases?: readonly string[] | undefined;
    readonly hasLocalRuntime?: boolean | undefined;
  },
  route: AnswerRoute,
  options: { readonly thisMac?: boolean } = {},
): readonly ChannelAnswerLine[] {
  const last = (options.thisMac ?? channel.hasLocalRuntime) === false ? [] : [CHANNEL_COPY.thisMac];
  const chain = (agents: readonly AnswerAgent[]) => [...agents.map(({ name }) => name), ...last];
  const aliases = channel.triggerAliases ?? [];
  const own = aliases.flatMap((alias) => {
    const agents = route.aliases?.find(({ tag }) => tag.toLowerCase() === alias.toLowerCase())?.agents ?? [];
    return agents.length > 0 ? [{ tag: alias, agents }] : [];
  });
  const ownTags = new Set(own.map(({ tag }) => tag.toLowerCase()));
  const shared =
    channel.handle === null
      ? null
      : [channel.handle, ...aliases.filter((alias) => !ownTags.has(alias.toLowerCase()))].join(", ");
  const tagged = (tags: string) => CHANNEL_COPY.whenTagged.replace("{tags}", tags);
  return [
    {
      key: "tagged",
      label: shared === null ? CHANNEL_COPY.noTag : tagged(shared),
      answers: chain(route.tagged.length > 0 ? route.tagged : route.untagged),
    },
    ...own.map(({ tag, agents }) => ({
      key: `alias:${tag.toLowerCase()}`,
      label: tagged(tag),
      answers: chain(agents),
    })),
    { key: "untagged", label: CHANNEL_COPY.withoutTag, answers: chain(route.untagged) },
  ];
}

/** A summary row's value as plain text: "Zo Feed → Claude → This Mac", or "Nobody answers yet". */
export function channelAnswersText(line: Pick<ChannelAnswerLine, "answers">): string {
  return line.answers.length === 0 ? CHANNEL_COPY.nobodyAnswers : line.answers.join(CHANNEL_ANSWER_ARROW);
}

/** A channel's one muted line of rules: when it replies, and who may use it. */
export function channelRulesLine(channel: {
  readonly activationMode: string;
  readonly accessLabel?: string | null | undefined;
}): string {
  const activation = channel.activationMode === "always_on" ? CHANNEL_COPY.alwaysOn : CHANNEL_COPY.repliesWhenMentioned;
  return [activation, channel.accessLabel?.trim()].filter(Boolean).join(" · ");
}
