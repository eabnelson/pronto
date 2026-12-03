"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CHANNEL_ANSWER_ARROW,
  CHANNEL_COPY,
  CHANNEL_STATUS_LABELS,
  CHANNEL_TAG_PROBLEM_MESSAGES,
  channelAnswerLines,
  channelDefaultAgent,
  channelProviderLabel,
  channelSaveFailureMessage,
  channelStatusLabel,
  channelTitle,
  channelRulesLine,
  channelTagChangeWarnings,
  deviceChannelPaused,
  fillDeviceCopy,
  normalizeChannelTag,
  type CloudFeedState,
  type CloudStudioLink,
  type OverviewChannel,
  type StudioOwnerOverview,
} from "@zo-feed/contracts";
import { DevicesSection, useDevices, type DeviceChannelBinding, type DevicesLoad } from "./devices-section";
import { Icon, type Glyph } from "../icons";
import { Button } from "./controls";
import { Dialog } from "./dialog";
import { Select } from "./select";
import { PLUGIN_SECTION_COPY, pluginSetupInstructions, pluginSetupSteps } from "../../../shared/plugin-setup";
import { PRONTO_MAC_DOWNLOAD_LINK } from "../../../shared/pronto-mac-release";
import s from "../studio-app.module.css";

/** A compact outlined button, for a control on a row. */
const small = `${s.button} ${s.smallButton}`;

type Actions = (actionId: string, input?: Record<string, unknown>) => Promise<unknown>;

/** The channels Zo Feed for Mac turns on. Until one is on, its row says to download Zo Feed. */
const PRONTO_CHANNELS = ["imessage", "whatsapp", "slack"] as const;
/** What the Owner reads once a channel is on; iOS's `ConnectionsView` says the same. */
export const PRONTO_CHANNELS_ON_COPY = CHANNEL_COPY.closing;
/** Shown instead of the Download rows when the overview doesn't report a release (`prontoMacAvailable`). iOS says the same. */
export const PRONTO_CHANNELS_UNRELEASED_COPY =
  "Zo Feed for Mac turns on iMessage, WhatsApp and Slack on a Mac signed in to Messages. Its download shows here once it’s available.";

/** Each part is null when the overview could not load it, so the Studio-wide list stays shown. */
type OwnerDetails = {
  channels: StudioOwnerOverview["channels"] | null;
  /** The owner's Devices as the overview loaded them (ADR 0065). */
  devices: DevicesLoad;
  /** Whether Zo Feed for Mac has a release to download yet. */
  prontoMacAvailable: boolean;
};

/**
 * The Studio's channels (where people message it). Everyone sees what is
 * linked; the owner also sees each device, its tag and the account.
 */
export function ConnectionsView({
  state,
  actions,
  onAgent,
}: {
  state: CloudFeedState;
  actions: Actions;
  /** Opens an Agent's Contact, as the Contacts list does. */
  onAgent?: ((agentId: string) => void) | undefined;
}) {
  const [details, setDetails] = useState<OwnerDetails | null>(null);
  /** The channel whose tag and Agents are being edited, from its row or from its Device. */
  const [editing, setEditing] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!state.isOwner) return;
    let cancelled = false;
    actions("studio.overview.get")
      .then((value) => {
        if (cancelled) return;
        const overview = (value as { data?: Partial<StudioOwnerOverview> }).data;
        // A section that failed arrives empty and marked unavailable; it must not read as "nothing linked".
        const channels = overview?.sections?.channels === "ok" ? (overview.channels ?? []) : null;
        // An older server sends no Devices; one that tried and failed says so in the Devices section.
        const devices: DevicesLoad =
          overview?.sections?.devices === "ok"
            ? { kind: "loaded", devices: overview.devices ?? [] }
            : overview?.sections?.devices === "unavailable"
              ? { kind: "unavailable" }
              : { kind: "unsupported" };
        setDetails({ channels, devices, prontoMacAvailable: overview?.prontoMacAvailable === true });
        if (channels === null) setFailed(true);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [actions, state.isOwner]);
  // A tag or its Agents changed from iOS or the Mac arrives with each Devices read.
  const adoptBindings = useCallback((bindings: readonly DeviceChannelBinding[]) => {
    setDetails((current) => {
      if (!current?.channels) return current;
      let changed = false;
      const channels = current.channels.map((channel) => {
        const binding = bindings.find(({ connectionId }) => connectionId === channel.connectionId);
        if (binding === undefined) return channel;
        const next = {
          ...channel,
          handle: binding.handle,
          ...(binding.triggerAliases ? { triggerAliases: binding.triggerAliases } : {}),
          ...(binding.agentRoute
            ? { agentRoute: binding.agentRoute as NonNullable<OverviewChannel["agentRoute"]> }
            : {}),
          ...(binding.handleReview ? { handleReview: binding.handleReview } : {}),
        };
        if (JSON.stringify(next) !== JSON.stringify(channel)) changed = true;
        return next;
      });
      return changed ? { ...current, channels } : current;
    });
  }, []);
  const loadedDevices = useMemo<DevicesLoad>(
    () => details?.devices ?? (failed || !state.isOwner ? { kind: "unsupported" } : { kind: "loading" }),
    [details?.devices, failed, state.isOwner],
  );
  const deviceApi = useDevices(actions, {
    enabled: state.isOwner && details !== null,
    initial: loadedDevices,
    onBindings: adoptBindings,
  });
  const links = state.links ?? { channels: [] };
  const prontoMac = state.isOwner && details?.prontoMacAvailable === true;
  // Retired devices stay on record but are no longer channels, as in `readStudioLinks`.
  const channels = details?.channels
    ? details.channels.filter((channel) => channel.status !== "disabled")
    : links.channels;
  // The Owner's own always-on Agents, the ones a channel can map to (ticket 23).
  const routable = state.actors.filter(
    (actor) => actor.kind === "agent" && actor.credential != null && !actor.archived,
  );
  const agents = routable.map(({ id, name }) => ({ id, name }));
  // A channel with no tag or Agents yet starts on the default Agent, as Zo Feed for Mac starts a new one.
  const fallback = channelDefaultAgent(
    routable.map(({ id, handle }) => ({ id, tag: handle || null, routable: true })),
    (details?.channels ?? []).flatMap(({ agentRoute }) => (agentRoute ? [agentRoute] : [])),
  );
  const fallbackAgent = fallback && agents.find(({ id }) => id === fallback.agentId);
  const suggested = fallback && fallbackAgent ? { tag: fallback.tag, agent: fallbackAgent } : null;
  const saveChannel = async (channel: OverviewChannel, draft: ChannelDraft) => {
    const { connectionId } = channel;
    const update = async (payload: Record<string, unknown>) => {
      const value = (await actions("channel.settings.update", { payload: { ...payload, connectionId } })) as {
        data?: { binding?: SavedBinding };
      };
      const binding = value.data?.binding;
      if (binding === undefined) return;
      // Only what the server returned replaces the row's tag, aliases and Agents.
      setDetails(
        (current) =>
          current && {
            ...current,
            channels:
              current.channels?.map((entry) =>
                entry.connectionId !== connectionId
                  ? entry
                  : {
                      ...entry,
                      ...("handle" in binding ? { handle: binding.handle ?? null } : {}),
                      ...(binding.triggerAliases ? { triggerAliases: binding.triggerAliases } : {}),
                      ...(binding.agentRoute ? { agentRoute: binding.agentRoute } : {}),
                      ...("handle" in binding && binding.handle ? { handleReview: "confirmed" as const } : {}),
                    },
              ) ?? null,
          },
      );
    };
    const ids = (list: readonly AgentRef[]) => list.map(({ id }) => id);
    const before = channel.agentRoute ?? NO_ROUTE;
    // Whether any Agents write ran, and all of them succeeded.
    let agentsSaved = false;
    let phase: "agents" | "tag" = "agents";
    try {
      // A channel the Studio already has gets its Agents before its tag, as `pronto channels routes set` orders them.
      if (
        ids(before.tagged).join() !== ids(draft.tagged).join() ||
        ids(before.untagged).join() !== ids(draft.untagged).join()
      ) {
        await update({ scope: "agent_route", tagged: ids(draft.tagged), untagged: ids(draft.untagged) });
        agentsSaved = true;
      }
      // Each trigger alias's own Agents, one call each; an empty list returns it to the handle's.
      for (const alias of draft.aliases) {
        agentsSaved = false;
        await update({ scope: "agent_route", tag: alias.tag, tagged: ids(alias.agents) });
        agentsSaved = true;
      }
      phase = "tag";
      // A tag waiting for review is written again, unchanged, to confirm it.
      if (
        draft.tag.toLowerCase() !== channel.handle?.toLowerCase() ||
        (channel.handleReview ?? "confirmed") !== "confirmed"
      ) {
        // A channel the Studio already has keeps its own group policy.
        await update({ scope: "studio_binding", handle: draft.tag });
      }
    } catch (failure) {
      const remediation = (failure as { actionError?: { remediation?: unknown } }).actionError?.remediation;
      throw new ChannelSaveError(
        phase === "tag" && agentsSaved,
        typeof remediation === "string" ? remediation : undefined,
      );
    }
  };
  // Removing a Device (ADR 0063, 0065): it leaves the list, and so do the channels it ran.
  const devices: typeof deviceApi = {
    ...deviceApi,
    remove: async (hostId, deleteAgentContacts) => {
      const ran =
        deviceApi.load.kind === "loaded"
          ? (deviceApi.load.devices
              .find((device) => device.hostId === hostId)
              ?.channels.map(({ connectionId }) => connectionId) ?? [])
          : [];
      await deviceApi.remove(hostId, deleteAgentContacts);
      const retired = new Set(ran);
      setDetails(
        (current) =>
          current && {
            ...current,
            channels:
              current.channels?.map((channel) =>
                retired.has(channel.connectionId) ? { ...channel, status: "disabled" as const } : channel,
              ) ?? null,
          },
      );
    },
  };
  // The channel being edited, while the Studio still has it.
  const edited =
    editing === null
      ? undefined
      : details?.channels?.find(
          (entry) => entry.connectionId === editing && entry.status !== "disabled" && entry.agentRoute,
        );
  // A Device's channel opens the same editor the Channels list does; null when it isn't one of this Studio's.
  const editChannel = (connectionId: string) =>
    details?.channels?.some(
      (entry) => entry.connectionId === connectionId && entry.status !== "disabled" && entry.agentRoute,
    )
      ? () => setEditing(connectionId)
      : null;
  const loaded = devices.load.kind === "loaded" ? devices.load.devices : [];
  // With one Device every channel is on it, so its row doesn't say where.
  const macs = loaded.filter((device) => device.kind === "mac");
  const pausedChannels = new Set(
    loaded.flatMap((device) => device.channels.filter(deviceChannelPaused).map(({ connectionId }) => connectionId)),
  );
  // An Agent that is a Contact in this Studio shows as that Contact, and opens it.
  const contact = (agentId: string) =>
    state.actors.find((actor) => actor.id === agentId && actor.kind === "agent" && !actor.archived);
  const offered = prontoMac
    ? PRONTO_CHANNELS.filter((provider) => !channels.some((channel) => channel.provider === provider))
    : [];
  return (
    <div className={s.connectionsPage}>
      <PluginSection />
      <section className={s.settingsSection} aria-labelledby="connections-channels">
        <h2 id="connections-channels">{CHANNEL_COPY.heading}</h2>
        <p className={s.muted}>{CHANNEL_COPY.description}</p>
        {channels.map((channel) =>
          "connectionId" in channel ? (
            <ChannelRow
              key={channel.connectionId}
              channel={channel}
              deviceName={
                macs.length > 1
                  ? macs.find((device) =>
                      device.channels.some(({ connectionId }) => connectionId === channel.connectionId),
                    )?.name
                  : undefined
              }
              paused={pausedChannels.has(channel.connectionId)}
              onEdit={state.isOwner && channel.agentRoute ? () => setEditing(channel.connectionId) : undefined}
            />
          ) : (
            <LinkRow key={channel.provider} link={channel} />
          ),
        )}
        {/* Only the Owner can turn a channel on, from Zo Feed for Mac once it has a release. */}
        {offered.length > 0 && (
          <div className={s.channelOffers} role="group" aria-label={CHANNEL_COPY.notOn}>
            {offered.map((provider) => (
              <DownloadRow key={provider} provider={provider} hasMac={macs.length > 0} />
            ))}
          </div>
        )}
        {!prontoMac && channels.length === 0 && (
          <div className={s.settingsRow}>
            <span className={s.muted}>{CHANNEL_COPY.none}</span>
          </div>
        )}
        {prontoMac && channels.some((channel) => (PRONTO_CHANNELS as readonly string[]).includes(channel.provider)) && (
          <p className={s.sectionFootnote}>{PRONTO_CHANNELS_ON_COPY}</p>
        )}
        {state.isOwner && !prontoMac && <p className={s.sectionFootnote}>{PRONTO_CHANNELS_UNRELEASED_COPY}</p>}
      </section>
      {edited?.agentRoute && (
        <AgentRouteEditor
          key={edited.connectionId}
          channel={edited}
          route={edited.agentRoute}
          agents={agents}
          suggested={suggested}
          onCancel={() => setEditing(null)}
          onSave={async (next) => {
            await saveChannel(edited, next);
            setEditing(null);
          }}
        />
      )}
      {state.isOwner && (
        <DevicesSection
          api={devices}
          prontoMacAvailable={prontoMac}
          editChannel={editChannel}
          contact={contact}
          onAgent={onAgent}
        />
      )}
      {failed && <p className={s.muted}>Channel and device details could not be loaded right now.</p>}
      {!state.isOwner && <p className={s.muted}>The Studio owner manages channels.</p>}
    </div>
  );
}

/**
 * Use this Studio from ChatGPT, Claude and other AI apps: each connects the
 * hosted MCP server as the person who signs in. The instructions are for an
 * agent to set itself up.
 */
function PluginSection() {
  const [note, setNote] = useState<string | null>(null);
  const origin = typeof location === "undefined" ? undefined : location.origin;
  const instructions = pluginSetupInstructions(origin);
  return (
    <section className={s.settingsSection} aria-labelledby="connections-plugin">
      <h2 id="connections-plugin">Plugin</h2>
      <p className={s.muted}>{PLUGIN_SECTION_COPY}</p>
      {pluginSetupSteps(origin).map((step) => (
        <div className={s.settingsRow} key={step.app}>
          <div>
            <strong>{step.app}</strong>
            <span className={s.muted}>{step.how}</span>
          </div>
        </div>
      ))}
      <div className={s.profileControls}>
        <button
          type="button"
          className={`${s.button} ${s.primary}`}
          onClick={() =>
            void navigator.clipboard
              .writeText(instructions)
              .then(() => setNote("Copied. Send them to the AI app you want to use, and it sets itself up."))
              .catch(() => setNote(instructions))
          }
        >
          Copy plugin setup instructions
        </button>
      </div>
      {note && (
        <p className={s.muted} role="status">
          {note}
        </p>
      )}
    </section>
  );
}

const glyphs: Record<string, Glyph> = { imessage: "imessage", whatsapp: "whatsapp", slack: "slack" };

/**
 * A channel that isn't on yet, as one compact row after the ones that are on (web and iOS show the same
 * row). Zo Feed for Mac turns it on: the Owner downloads it, or already has it on a Mac.
 */
function DownloadRow({ provider, hasMac }: { provider: (typeof PRONTO_CHANNELS)[number]; hasMac: boolean }) {
  return (
    <div className={s.channelOffer} data-provider={provider}>
      <Icon name={glyphs[provider] ?? "link"} size={20} />
      <div className={s.itemTitle}>
        <strong>{channelProviderLabel(provider)}</strong>
        <span className={s.itemFacts}>{CHANNEL_COPY.notOn}</span>
      </div>
      {hasMac ? (
        <span className={s.itemFacts}>{CHANNEL_COPY.turnOnInMac}</span>
      ) : (
        <a className={small} href={PRONTO_MAC_DOWNLOAD_LINK}>
          {CHANNEL_COPY.download} <Icon name="external" size={14} />
        </a>
      )}
    </div>
  );
}

function LinkRow({ link }: { link: CloudStudioLink }) {
  const connected = link.status === "connected";
  return (
    <div className={s.channelItem}>
      <div className={s.itemHead}>
        <Icon name={glyphs[link.provider] ?? "link"} size={24} />
        <div className={s.itemTitle}>
          <strong>{link.label}</strong>
        </div>
        <span className={s.itemState} data-state={connected ? "on" : "attention"}>
          <i aria-hidden="true" />
          {connected ? "Connected" : "Needs attention"}
        </span>
      </div>
    </div>
  );
}

type AgentRef = { readonly id: string; readonly name: string };
type AliasRoute = { readonly tag: string; readonly agents: readonly AgentRef[] };
type AgentRoute = {
  readonly tagged: readonly AgentRef[];
  readonly untagged: readonly AgentRef[];
  readonly aliases?: readonly AliasRoute[] | undefined;
};
const NO_ROUTE: AgentRoute = { tagged: [], untagged: [], aliases: [] };
const MAX_ROUTE_AGENTS = 4;
/** What the Owner saves for a channel: its tag, its Agents, and each alias whose own Agents changed. */
type ChannelDraft = {
  readonly tag: string;
  readonly tagged: readonly AgentRef[];
  readonly untagged: readonly AgentRef[];
  readonly aliases: readonly AliasRoute[];
};
/** The channel as `channel.settings.update` returns it. */
type SavedBinding = {
  readonly handle?: string | null;
  readonly triggerAliases?: readonly string[];
  readonly agentRoute?: AgentRoute;
};
/** The default Agent a channel with no tag or Agents starts on (`channelDefaultAgent`). */
type SuggestedAgent = { readonly tag: string; readonly agent: AgentRef };

/** A save that stopped partway: the Agents may be saved when the tag isn't, and the server may say why. */
class ChannelSaveError extends Error {
  constructor(
    readonly agentsSaved: boolean,
    readonly reason: string | undefined,
  ) {
    super("channel_save_failed");
  }
}

/**
 * One channel that is on (pronto-hub ticket 18): its name and status on one line with Edit, then who
 * answers as labelled rows whose values line up from channel to channel, then its rules in one muted line.
 */
function ChannelRow({
  channel,
  deviceName,
  paused,
  onEdit,
}: {
  channel: OverviewChannel;
  /** The Device that runs it, named when the Owner has more than one. */
  deviceName?: string | undefined;
  /** Paused on its Device by its Owner. */
  paused: boolean;
  onEdit?: (() => void) | undefined;
}) {
  // Each Slack workspace is its own channel, so its row names the workspace.
  const title = channelTitle(channel);
  const lines = channel.agentRoute ? channelAnswerLines(channel, channel.agentRoute) : [];
  const state = channel.status !== "active" ? "attention" : paused ? "idle" : "on";
  return (
    <div className={s.channelItem} data-channel={channel.connectionId} role="group" aria-label={title}>
      <div className={s.itemHead}>
        <Icon name={glyphs[channel.provider] ?? "link"} size={24} />
        <div className={s.itemTitle}>
          <strong>
            {title}
            {deviceName && (
              <span className={s.itemAside}> {fillDeviceCopy(CHANNEL_COPY.onDevice, { name: deviceName })}</span>
            )}
          </strong>
        </div>
        <span className={s.itemState} data-state={state}>
          <i aria-hidden="true" />
          {state === "idle" ? CHANNEL_STATUS_LABELS.paused : channelStatusLabel(channel.status)}
        </span>
        {onEdit && (
          <button type="button" className={small} aria-label={`${CHANNEL_COPY.edit} ${title}`} onClick={onEdit}>
            {CHANNEL_COPY.edit}
          </button>
        )}
      </div>
      {lines.length > 0 && (
        <dl className={s.channelAnswers}>
          {lines.map((line) => (
            <div key={line.key} data-answers={line.key}>
              <dt>{line.label}</dt>
              <dd>
                {line.answers.length === 0 ? (
                  <span className={s.itemFacts}>{CHANNEL_COPY.nobodyAnswers}</span>
                ) : (
                  line.answers.map((name, index) => (
                    <span key={`${name}:${index}`}>
                      {index > 0 && (
                        <span className={s.channelArrow} aria-hidden="true">
                          {CHANNEL_ANSWER_ARROW.trim()}
                        </span>
                      )}
                      <span className={s.channelAgent} data-answer>
                        {name}
                      </span>
                      {index < line.answers.length - 1 && <span className={s.visuallyHidden}>, then </span>}
                    </span>
                  ))
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {/* An older server reports no Agents: the tag is then all there is to say about who is asked. */}
      <p className={s.channelRules}>
        {lines.length > 0 ? channelRulesLine(channel) : `${channelTags(channel)} · ${channelRulesLine(channel)}`}
      </p>
    </div>
  );
}

/** Every trigger alias with the Agents it has of its own (none means it uses the handle's). */
function aliasRoutes(channel: Pick<OverviewChannel, "triggerAliases">, route: AgentRoute): AliasRoute[] {
  return (channel.triggerAliases ?? []).map((alias) => ({
    tag: alias,
    agents: route.aliases?.find(({ tag }) => tag.toLowerCase() === alias.toLowerCase())?.agents ?? [],
  }));
}

/**
 * The Owner picks a channel's tag and maps it to their always-on Agents
 * (ticket 23), as Zo Feed for Mac does: the first answers and each next one
 * takes over only if the one before it fails. The Channel Host's own
 * runtimes answer last when it has any (ADR 0068). A channel with no tag or Agents yet starts
 * on the default Agent and its tag.
 */
function AgentRouteEditor({
  channel,
  route,
  agents,
  suggested,
  onSave,
  onCancel,
}: {
  channel: OverviewChannel;
  route: AgentRoute;
  agents: readonly AgentRef[];
  suggested: SuggestedAgent | null;
  onSave: (draft: ChannelDraft) => Promise<void>;
  onCancel: () => void;
}) {
  // Only a channel with no tag yet starts on the default Agent, as Zo Feed for Mac starts a new one; one that
  // answers on this Mac keeps doing so when its tag is renamed.
  const start = channel.handle === null && route.tagged.length === 0 ? suggested : null;
  const [tagText, setTagText] = useState(channel.handle ?? suggested?.tag ?? "");
  const [tagged, setTagged] = useState<readonly AgentRef[]>(start ? [start.agent] : route.tagged);
  const [untagged, setUntagged] = useState<readonly AgentRef[]>(route.untagged);
  const [aliases, setAliases] = useState<readonly AliasRoute[]>(aliasRoutes(channel, route));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const normalized = normalizeChannelTag(tagText);
  const tag = normalized.ok ? normalized.tag : (channel.handle ?? "No tag yet");
  const save = async () => {
    if (!normalized.ok) return;
    setSaving(true);
    setError(null);
    // Only aliases whose own Agents changed are saved, one call each; one that becomes the tag goes with its Agents.
    const before = aliasRoutes(channel, route);
    const changed = aliases.filter((alias) => {
      const was = before.find(({ tag }) => tag === alias.tag)?.agents ?? [];
      return (
        alias.tag.toLowerCase() !== normalized.tag.toLowerCase() &&
        was.map(({ id }) => id).join() !== alias.agents.map(({ id }) => id).join()
      );
    });
    try {
      await onSave({ tag: normalized.tag, tagged, untagged, aliases: changed });
    } catch (failure) {
      setError(
        channelSaveFailureMessage(
          failure instanceof ChannelSaveError
            ? { agentsSaved: failure.agentsSaved, reason: failure.reason }
            : { agentsSaved: false },
        ),
      );
    } finally {
      setSaving(false);
    }
  };
  const tagId = `channel-tag-${channel.connectionId}`;
  return (
    <Dialog title={CHANNEL_COPY.editorTitle} onClose={onCancel} closeDisabled={saving} className={s.channelEditor}>
      <form
        role="group"
        aria-label={`Tag and Agents for ${channelTitle(channel)} (${channelTags(channel)})`}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className={s.field}>
          <label htmlFor={tagId}>Tag</label>
          <input
            id={tagId}
            className={s.input}
            placeholder="@dot"
            value={tagText}
            autoComplete="off"
            spellCheck={false}
            data-autofocus
            onChange={(event) => {
              setTagText(event.target.value);
              setError(null);
            }}
          />
          <span className={s.fieldHint}>
            {normalized.ok
              ? "People type this in a chat to ask your Agents."
              : CHANNEL_TAG_PROBLEM_MESSAGES[normalized.problem]}
          </span>
          {normalized.ok &&
            channelTagChangeWarnings(channel.handle, normalized.tag, channel.triggerAliases ?? []).map((warning) => (
              <span key={warning} className={s.fieldHint}>
                {warning}
              </span>
            ))}
        </div>
        {agents.length === 0 ? (
          <p className={`${s.field} ${s.fieldHint}`}>
            You have no Agents a channel can use yet. Add one with Add contact → Agent. Until then the channel’s Mac
            answers if it has Codex or Claude Code; without either, nobody does.
          </p>
        ) : (
          <>
            <AgentList
              label={aliases.length === 0 ? `When tagged (${tag})` : `When tagged ${tag}`}
              value={tagged}
              agents={agents}
              onChange={setTagged}
              emptyLabel={channel.hasLocalRuntime === false ? CHANNEL_COPY.nobodyAnswers : undefined}
            />
            {aliases.map((alias) => (
              <AgentList
                key={alias.tag}
                label={`When tagged ${alias.tag}`}
                value={alias.agents}
                agents={agents}
                emptyLabel={`Same as ${tag}`}
                onChange={(next) =>
                  setAliases((current) =>
                    current.map((entry) => (entry.tag === alias.tag ? { ...entry, agents: next } : entry)),
                  )
                }
              />
            ))}
            <AgentList
              label="Without a tag, like a one-to-one chat"
              value={untagged}
              agents={agents}
              onChange={setUntagged}
              emptyLabel={channel.hasLocalRuntime === false ? CHANNEL_COPY.nobodyAnswers : undefined}
            />
            <p className={`${s.field} ${s.fieldHint}`}>
              The first Agent answers. The next takes over only if it fails, never because it’s slow. If the channel’s
              Mac has Codex or Claude Code, it answers last.
            </p>
          </>
        )}
        {error && (
          <p className={`${s.field} ${s.deviceFailed}`} role="alert">
            {error}
          </p>
        )}
        <div className={s.dialogFooter}>
          <Button disabled={saving} onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={saving || !normalized.ok}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function AgentList({
  label,
  value,
  agents,
  onChange,
  emptyLabel = "This Mac (no Agent)",
}: {
  label: string;
  value: readonly AgentRef[];
  agents: readonly AgentRef[];
  onChange: (value: readonly AgentRef[]) => void;
  emptyLabel?: string | undefined;
}) {
  // One picker per Agent in order, plus an empty one to add the next fallback.
  const slots = Math.min(MAX_ROUTE_AGENTS, value.length + 1);
  return (
    <fieldset className={`${s.field} ${s.channelAgentList}`}>
      <legend>{label}</legend>
      {Array.from({ length: slots }, (_, index) => {
        const chosen = value[index];
        const taken = new Set(value.filter((_, other) => other !== index).map(({ id }) => id));
        return (
          <Select
            key={index}
            value={chosen?.id ?? ""}
            aria-label={index === 0 ? `${label}: Default` : `${label}: Backup ${index}`}
            onChange={(event) => {
              const picked = agents.find(({ id }) => id === event.target.value);
              onChange(
                picked === undefined
                  ? value.slice(0, index)
                  : [...value.slice(0, index), picked, ...value.slice(index + 1)],
              );
            }}
          >
            <option value="">{index === 0 ? emptyLabel : value.length === index ? "Add a backup…" : "None"}</option>
            {agents
              .filter(({ id }) => !taken.has(id))
              .map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
          </Select>
        );
      })}
    </fieldset>
  );
}

/** Every @tag that wakes the agent in this channel, main tag first. */
function channelTags(channel: Pick<OverviewChannel, "handle" | "triggerAliases">): string {
  if (channel.handle === null) return "No tag yet";
  return [channel.handle, ...(channel.triggerAliases ?? [])].join(", ");
}
