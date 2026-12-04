"use client";
import { savePostDraftFiles, loadPostDraftFiles, clearPostDraftFiles } from "./ui/post-draft-files";
import { useSyncedDraft } from "./use-synced-draft";
import {
  COMPOSER_POSTABLE,
  COMPOSER_SENDING,
  composerProgress,
  composerReducer,
  isComposer,
  withConflict,
  type Draft,
} from "./composer-state";
import {
  syncDraftFiles,
  restoreDraftFiles,
  portableDraftParts,
  localDraftParts,
  draftReferences,
} from "./ui/synced-draft-files";
import { NativeWidgetCoordinator } from "./ui/native-widget-coordinator";
import { PostPartsEditor, pendingFileId } from "./ui/post-parts-editor";
import {
  cloudTagStudioHint,
  editablePostParts,
  postBodySchema,
  type CloudTagStudio,
  type PostPart,
} from "@zo-feed/contracts";

import { WORKSPACE_MESSAGE } from "../embedded/protocol";
import { ComposerMedia, PendingComposerMedia } from "./ui/composer-media";
import { WidgetViewerContext } from "./ui/widget-host";
import { BetaInvites } from "./ui/beta-invites";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type {
  CloudActor,
  CloudAskableAgent,
  CustomNotificationApp,
  CloudAttachment,
  CloudPost,
  ThreadPostEntry,
  CloudActivity,
  CloudResolvedReference,
  StudioMessageSearchResult,
  StudioSearchResult,
  CloudFeedState,
  CloudImageCandidate,
  CloudNotification,
  SpaceNotificationLevel,
} from "@zo-feed/contracts";
import {
  cloudAccountProfileMissing,
  cloudAccountProfileShown,
  cloudActorDisplayName,
  cloudStudioFilterIncludes,
  isMessageNotification,
  studioMessageSearchResults,
} from "@zo-feed/contracts";
import { useStudioFilter } from "./use-studio-filter";
import { groupFeedPosts, ZO_SPACE_RESOURCE_TYPES, type CloudTopic, type CloudWorkspaceTag } from "@zo-feed/contracts";
import { Icon } from "./icons";
import { ArtifactViewer, type AppAccess } from "./artifact-viewer";
import { MediaViewer, isVisualMedia } from "./ui/media-viewer";
import {
  Empty,
  Tabs,
  Button,
  Avatar,
  IconButton,
  InlineComposer,
  ReplyBar,
  ProfileHeader,
  profileTabFor,
  profileTabs,
  spaceTabs,
  SearchField,
} from "./ui/primitives";
import { artifactType } from "./ui/artifact-type";
import { uploadableFile } from "./ui/photo-metadata";
import { Composer } from "./ui/composer";
import {
  appendTag,
  draftFromPosted,
  listNames,
  matchingAgents,
  matchingPeople,
  matchingSpaces,
  retagForStudio,
  serializeTags,
  withAgents,
  type TagCandidate,
} from "./ui/mentions";
import { useSpaceSuggestion, spaceSuggestionText, type SpaceSuggestion } from "./ui/space-suggestion";
import {
  AddPicker,
  messagePickerTabs,
  pickerEntries,
  postPickerTabs,
  zoResourcesTab,
  PostingTo,
  SpaceChoiceDialog,
  type PickerTabId,
} from "./ui/add-picker";
import { AppearancePicker } from "./ui/appearance-picker";
import { ConnectionsView } from "./ui/connections-view";
import { ChoiceList, SettingsPage, type SettingsSection } from "./ui/settings-page";
import {
  FeedColumn,
  feedChoices,
  parseFeedColumn,
  sameFeedColumn,
  storedFeedColumn,
  type FeedColumnSource,
} from "./ui/feed-column";
import { Dialog } from "./ui/dialog";
import { CommandSearch } from "./ui/command-search";
import { SearchResults } from "./ui/search-results";
import {
  ACCOUNT_PROMPT_SKIPPED_KEY,
  AccountProfileDialog,
  type AccountProfileChanges,
  type StudioProfileDetails,
} from "./ui/account-profile";
import { keepsContent } from "./read-failure";
import { useThread, type ThreadPage } from "./use-thread";
import { useCloudNavigation, type CloudLocation } from "./use-cloud-navigation";
import { useStudioFeed, readStudioFeed } from "./use-studio-feed";
import { ScrollPanel } from "./ui/scroll-panel";
import { LoadingPlaceholder } from "./ui/loading-placeholder";
import { InfiniteScroll } from "./ui/infinite-scroll";
import { RefreshNotice } from "./ui/refresh-notice";
import { PeopleDirectory } from "./ui/people-directory";
import { ActorSpacesDialog, SpacePeopleDialog } from "./ui/access-dialogs";
import { SpaceDirectory } from "./ui/space-directory";
import { Menu, type MenuItem } from "./ui/menu";
import { AgentSetupPost } from "./ui/agent-setup-post";
import { MentionActors, PostCard, QuotedPost, type PostAction } from "./ui/post-card";
import { PostLikesDialog } from "./ui/post-likes-dialog";
import { ProfileLinks } from "./ui/profile-links";
import { SpaceApps } from "./ui/space-apps";
import { ArtifactPostDrawer, ArtifactSheetControls } from "./ui/artifact-sheet";
import { SettingsMenu } from "./ui/settings-menu";
import { Sidebar, type CloudView } from "./ui/sidebar";
import { ActivityRow, ToastStack } from "./ui/notifications";
import { CustomNotificationsSection, NotificationSettingsSection } from "./ui/notification-settings";
import { arrivedToasts, openInOtherStudio, postedTitle, type ToastItem } from "./notification-toasts";
import { NO_ANSWER, POST_ANSWER_MS, settleWithin, uploadFraction } from "./upload-progress";
import { useStudioClient } from "./studio-client";
import { PostProgressBar } from "./ui/post-progress";
import { useTheme, writeTheme } from "./theme";
import { ChatBadge, MessageCount } from "./chat-badge";
import { useStudioActions } from "./use-studio-actions";
import { useActionStates } from "./use-action-states";
import { useFeedSignals } from "./use-feed-signals";
import { useFeedWheel } from "./use-feed-wheel";
import { RecentItemContext, RecentItemSpaceContext, useRecentItems } from "./use-recent-items";
import { RecentItemsSidebar } from "./ui/recent-items-sidebar";
import { useStudioChat } from "./use-studio-chat";
import { useContacts } from "./use-contacts";
import { zoSetupApi } from "./zo-setup-client";
import { ChatView } from "./chat-view";
import { ReferenceChips } from "./reference-chips";
import { SpaceResourceChips, SpaceResourceList, spaceResourcesFor } from "./ui/space-resources";
import { openZoResource } from "./ui/zo-resources";
import { SpaceEditorDialog } from "./space-editor-dialog";
import { TopicEditorDialog } from "./topic-editor-dialog";
import { SpaceNotificationMenu } from "./space-notification-menu";
import { ProfileEditorDialog } from "./profile-editor-dialog";
import s from "./studio-app.module.css";

/** A step of posting, given up on if it gets no answer, so the composer can be closed or retried. */
const inTime = <T,>(work: Promise<T>) => settleWithin(work, POST_ANSWER_MS, NO_ANSWER);

type View = CloudView;
/** No files: one array, so effects that watch files stay still. */
const NO_FILES: File[] = [];
/** No Topics: one array, for a workspace that has none yet. */
const NO_TOPICS: CloudTopic[] = [];
/**
 * The Studio's actions, each with its own busy and error state (ADR 0060), so
 * one never blocks another or replaces its error. A Post's actions share a key
 * per Post.
 */
type StudioAction =
  | "publish"
  | "account"
  | "artifact.access"
  | "artifact.appearance"
  | "reference.open"
  | "notification.open"
  | "notification.readAll"
  | "notification.level"
  | "notification.settings"
  | "notification.custom"
  | "approval"
  | "search"
  | "search.messages"
  | "viewer"
  | "agent.permissions"
  | "chat"
  | "chat.message"
  | "space"
  | "topic"
  | "profile"
  | "sign-out"
  | `post:${string}`;
const EXTRA_COLUMN_KEY = "studiofour:extra-column";
const noSubscription = () => () => {};

export function StudioApp({
  initial,
  initialScope,
  initialDigest,
  initialInput,
  embedded = false,
  betaAdmin = false,
}: {
  embedded?: boolean;
  initial: CloudFeedState;
  betaAdmin?: boolean;
  initialScope?: string | undefined;
  /** Fingerprint of `initial`, read without a transcript as the first screen reads it. */
  initialDigest?: string | undefined;
  /** The feed the server read `initial` for. */
  initialInput?: { mode: string; postFilter: string; scopeId?: string | undefined } | undefined;
}) {
  const client = useStudioClient();
  const [state, setState] = useState(initial);
  const pageCount = useRef(1);
  const nav = useCloudNavigation(
    initial.studioId,
    {
      view: initialScope ? "profile" : "home",
      scope: initialScope ?? null,
      postId: null,
      artifactId: null,
      mode: "latest",
      profileTab: "posts",
      activityFilter: "all",
      searchFilter: "all",
      query: "",
    },
    pageCount,
  );
  const { view, scope, mode, profileTab: requestedTab, activityFilter, searchFilter } = nav.location;
  // A link may name a tab this page doesn't have, such as an old Space link to Artifacts.
  const profileTab = profileTabFor(
    requestedTab,
    view === "profile" && state.actors.find((a) => a.id === scope)?.kind === "space",
  );
  const [spaceQuery, setSpaceQuery] = useState("");
  const [peopleQuery, setPeopleQuery] = useState("");
  const [addingContact, setAddingContact] = useState(false);
  const setProfileTab = (profileTab: CloudLocation["profileTab"]) => nav.update({ profileTab });
  const setActivityFilter = (activityFilter: CloudLocation["activityFilter"]) => nav.update({ activityFilter });
  const setSearchFilter = (searchFilter: string) => nav.update({ searchFilter });
  useLayoutEffect(() => {
    pageCount.current = nav.pages;
  }, [nav.key, nav.pages]);
  // A contact who has signed in shows their profile's posts on their contact page.
  const [contactProfile, setContactProfile] = useState<{ personId: string; actorId: string | null } | null>(null);
  const resolveContact = useCallback(
    (personId: string, actorId: string | null) =>
      setContactProfile((current) =>
        current?.personId === personId && current.actorId === actorId ? current : { personId, actorId },
      ),
    [],
  );
  const contactScope =
    view === "people" && nav.location.personId && contactProfile?.personId === nav.location.personId
      ? contactProfile.actorId
      : null;
  const feedScope = view === "people" ? contactScope : scope;
  const postFilter = view === "liked" ? "liked" : view === "profile" || contactScope ? profileTab : "all";
  const [editingArtifact, setEditingArtifact] = useState<string | null>(null);
  const columns = useRef<HTMLDivElement>(null);
  const primaryColumn = useRef<HTMLDivElement>(null);
  const recentHeaderSlot = useRef<HTMLDivElement>(null);
  useFeedWheel(columns, view === "home");
  const { record: recordRecentItem, results: recentResults } = useRecentItems(
    client.demo ? null : `pronto:recent-items:${initial.studioId}:${initial.me.ownerId}`,
    client.recentHistory,
  );
  const visitedSpace = useRef<string | null>(null);
  const openSpaceId =
    view === "profile" &&
    state.actors.some(
      (actor) => actor.id === scope && actor.kind === "space" && !actor.archived && !actor.infrastructure,
    )
      ? scope
      : null;
  useEffect(() => {
    if (openSpaceId && openSpaceId !== visitedSpace.current) {
      recordRecentItem({ kind: "space", id: openSpaceId });
    }
    visitedSpace.current = openSpaceId;
  }, [openSpaceId, recordRecentItem]);
  // Topic feeds are Home narrowed to Spaces of one topic.
  const topic = view === "home" ? (nav.location.topic ?? null) : null;
  // The Studio filter (ADR 0054): Everything, your own Studio, or one other Studio's shared Spaces.
  const studioFilter = useStudioFilter({
    studioId: initial.studioId,
    ownerId: initial.me.ownerId,
    studioName: state.studioName,
    actors: state.actors,
    remember: !client.demo,
  });
  const filteredActors = useMemo(
    () =>
      state.actors.filter((actor) => actor.kind !== "space" || cloudStudioFilterIncludes(studioFilter.filter, actor)),
    [state.actors, studioFilter.filter],
  );
  // Topics are the workspace's own: a name and the tags it gathers.
  const topicList = state.topics ?? NO_TOPICS;
  const topics = useMemo(() => topicList.map((entry) => entry.name), [topicList]);
  const feedTitle = topic ?? "Latest";
  /** The Topic whose feed is open, when the workspace still has it. */
  const openTopic = topic
    ? (topicList.find((entry) => entry.name.toLowerCase() === topic.toLowerCase()) ?? null)
    : null;
  const feedKey = `${nav.key}:${mode}:${feedScope ?? ""}:${postFilter}:${topic ?? ""}:${studioFilter.filter ?? ""}`;
  /**
   * The post composer, one state (ADR 0060): which draft is open, what's in
   * it, and how far it is from being posted.
   */
  const [composerMachine, dispatchComposer] = useReducer(composerReducer, { kind: "closed" });
  const openComposer = "draft" in composerMachine ? composerMachine : null;
  const draft = openComposer?.draft ?? null;
  /** A new post's files wait here, and upload to wherever the post is placed. */
  const draftFiles = openComposer?.files ?? NO_FILES;
  /** This device's copy of the draft, files included, is in place. */
  const draftFilesLoaded =
    !openComposer || (openComposer.kind !== "opening" && openComposer.kind !== "recoveringFiles");
  const draftFileRecovery = composerMachine.kind === "recoveringFiles";
  /** Changes the open draft, as the person does. */
  const editDraft = (change: (draft: Draft) => Draft) => dispatchComposer({ type: "edit", change });
  const [commandSearch, setCommandSearch] = useState(false);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k" && !event.altKey && !event.isComposing) {
        if (document.querySelector('[role="dialog"]') && !commandSearch) return;
        event.preventDefault();
        setCommandSearch((open) => !open);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [commandSearch]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const setToast = useCallback(
    (title: string, undo?: () => void) => {
      if (title)
        setToasts((current) => [
          ...current,
          {
            id: crypto.randomUUID(),
            tone: "plain",
            title,
            ...(undo ? { action: { label: "Undo", run: undo } } : {}),
          },
        ]);
    },
    [setToasts],
  );
  const studioActions = useActionStates<StudioAction>({
    onBusy: () => setToast("Still finishing your last change. Try again in a moment."),
  });
  // A call made while the same action runs says so instead of vanishing, and
  // the outcome lets a caller holding work, like an open editor, keep it.
  const { run, report, dismiss: dismissError, dismissAll: dismissErrors } = studioActions;
  /** The composer's Post is being sent; ticket 21 folds this into the composer's own state. */
  const busy = studioActions.busy("publish");
  /** The composer's and attachments' problems; ticket 21 folds this into the composer's own state too. */
  const [composerError, setError] = useState("");
  /** Every problem on screen, each dismissed on its own. */
  const shownErrors = [
    ...(composerError ? [{ key: "composer", message: composerError }] : []),
    ...studioActions.errors,
  ];
  const dismissShownError = useCallback(
    (key: string) => {
      if (key === "composer") setError("");
      else dismissError(key as StudioAction);
    },
    [dismissError],
  );
  const setupCopyToast = useCallback(
    (title: string, tone: "plain" | "error" = "plain") => {
      setToasts((current) => [
        ...current.filter((item) => !item.id.startsWith("setup-copy-")),
        {
          id: `setup-copy-${crypto.randomUUID()}`,
          tone,
          title,
        },
      ]);
    },
    [setToasts],
  );
  const dismissToast = useCallback(
    (id: string) => {
      if (id.startsWith("error:")) dismissShownError(id.slice("error:".length));
      setToasts((current) => current.filter((item) => item.id !== id));
    },
    [setToasts, dismissShownError],
  );
  // Notifications present on first load are history, not news.
  const knownNotifications = useRef(new Set(initial.notifications.map((n) => n.id)));
  const { preference: theme, light } = useTheme();
  const [results, setResults] = useState<CloudResolvedReference[]>([]);
  /** The composer's Add to post or Add to message picker, and the tab it opened on. */
  const [picker, setPicker] = useState<{ for: "post" | "chat"; tab: PickerTabId } | null>(null);
  const query = nav.location.query;
  const setQuery = (query: string) => nav.update({ query });
  const [viewer, setViewer] = useState<CloudAttachment | null>(null),
    [spaceEditor, setSpaceEditor] = useState<CloudActor | "new" | null>(null);
  const [topicEditor, setTopicEditor] = useState<CloudTopic | "new" | null>(null);
  // The post an open item came from, shown under it on phones, and the viewer's reload count.
  const [viewerSource, setViewerSource] = useState<{ artifactId: string; post: CloudPost } | null>(null);
  const [likesPostId, setLikesPostId] = useState<string | null>(null);
  const [postToMove, setPostToMove] = useState<CloudPost | null>(null);
  const [viewerReloads, setViewerReloads] = useState(0);
  const [viewerDrawer, setViewerDrawer] = useState(true);
  // An open App's live address; `/artifacts/…` can't render Apps.
  const [viewerLive, setViewerLive] = useState<{ artifactId: string; url: string } | null>(null);
  const [viewerAccess, setViewerAccess] = useState<({ artifactId: string } & AppAccess) | null>(null);
  const [avatarPending, setAvatarPending] = useState(false);
  const [sharing, setSharing] = useState(false);
  /** The person or agent whose Spaces are being chosen. */
  const [placing, setPlacing] = useState<CloudActor | null>(null);
  /** The Space a Zo resource is being added to, while its picker is open. */
  const [resourceSpace, setResourceSpace] = useState<CloudActor | null>(null);
  const [profileEditor, setProfileEditor] = useState(false);
  // The account profile: asked for on arrival until set, or opened to edit.
  // "profile" also edits your tag and bio here, from your own profile.
  const [accountEditor, setAccountEditor] = useState<"edit" | "profile" | null>(null);
  const [accountPromptDone, setAccountPromptDone] = useState(false);
  // Skipped earlier in this browser session; the server never prompts.
  const accountPromptSkipped = useSyncExternalStore(
    noSubscription,
    () => {
      try {
        return sessionStorage.getItem(ACCOUNT_PROMPT_SKIPPED_KEY) !== null;
      } catch {
        return false;
      }
    },
    () => true,
  );
  // A second feed column, remembered per browser. Screens too narrow for two
  // columns hide it in CSS rather than forgetting the choice.
  const [extraColumn, setExtraColumnState] = useState<FeedColumnSource | null>(() => {
    if (client.demo) return null;
    try {
      return parseFeedColumn(localStorage.getItem(EXTRA_COLUMN_KEY));
    } catch {
      return null;
    }
  });
  const setExtraColumn = (next: FeedColumnSource | null) => {
    setExtraColumnState(next);
    if (client.demo) return;
    try {
      if (next === null) localStorage.removeItem(EXTRA_COLUMN_KEY);
      else localStorage.setItem(EXTRA_COLUMN_KEY, storedFeedColumn(next));
    } catch {
      // The column still shows for this page.
    }
  };
  const draftStorageKey = `studiofour:draft:${initial.studioId}:${initial.me.ownerId}:${openComposer?.key ?? "new"}`;
  const upload = useRef<HTMLInputElement>(null),
    mediaUpload = useRef<HTMLInputElement>(null);
  const actions = useStudioActions(initial.studioId);
  const feedSignals = useFeedSignals(actions, `${initial.studioId}:${initial.me.ownerId}`);
  // Messages: one chat per Contact (ADR 0029).
  const chat = useStudioChat(actions, {
    active: view === "agent",
    chatId: nav.location.chat ?? null,
    meId: state.me.id,
    studioId: initial.studioId,
    busy: studioActions.busy("chat"),
    actors: state.actors,
    homeId: state.homeId,
    setToast,
    // A chat's files are uploaded for its message: unsending the message deletes them.
    uploadFiles: (files, destination) => uploadFiles(files, destination, undefined, { forMessage: true }),
  });
  const { chats } = chat;
  /** Where changes to a Space and its Posts go: a shared Space's own Studio, else this one. */
  const studioOf = (actorId: string | null | undefined) =>
    state.actors.find((actor) => actor.id === actorId)?.shared?.studioId ?? initial.studioId;
  /** Loads the images already in a Space, for use as a badge photo. */
  const imagesIn = useCallback(
    (target: { actorId: string } | { artifactId: string }) => async () =>
      ((await actions("studio.image.list", target)) as { data?: { images?: CloudImageCandidate[] } }).data?.images ??
      [],
    [actions],
  );
  /** Tags in posts read as the names of the people and Spaces this viewer knows. */
  const mentionActors = useMemo(
    () => new Map(state.actors.filter((a) => a.handle).map((a) => [a.handle.toLowerCase(), a])),
    [state.actors],
  );
  // A reply offers the people who can read its Space; a new post offers
  // everyone you know, and warns before posting if a tag won't see it.
  const replyDestination = draft?.parentId ? draft.destinationId : undefined;
  const drafting = !!draft;
  // Agents are offered where they can be asked: tagging one in a Post asks it there (ADR 0029).
  const agentDestination = draft?.destinationId;
  const agentStudio = studioOf(agentDestination);
  type AgentOffer = { agents: CloudAskableAgent[]; canAdd: boolean };
  /** Counts the times an agent was given a place from the composer, so the agents are read again. */
  const [agentsPlaced, setAgentsPlaced] = useState(0);
  const loadAgentOffer = useMemo(() => {
    void agentsPlaced;
    if (!drafting || !agentDestination) return undefined;
    let loaded: Promise<AgentOffer | null> | undefined;
    return () =>
      (loaded ??= actions("studio.agent.list", { destinationId: agentDestination }, undefined, agentStudio).then(
        (result) => {
          const data = result.data as { agents?: CloudAskableAgent[]; canAdd?: boolean } | undefined;
          return data?.agents ? { agents: data.agents, canAdd: data.canAdd === true } : null;
        },
        () => null,
      ));
  }, [actions, drafting, agentDestination, agentStudio, agentsPlaced]);
  const loadAgents = useMemo(
    () => loadAgentOffer && (() => loadAgentOffer().then((offer) => offer?.agents ?? null)),
    [loadAgentOffer],
  );
  // An agent acts only in a Space it is a Viewer or an Editor of. One tagged where it has no place
  // is named under the text before posting, with a way to give it one for whoever can.
  const [agentOffer, setAgentOffer] = useState<(AgentOffer & { destinationId: string }) | null>(null);
  const tagsAgent = !draft?.editing && (draft?.tags ?? []).some((tag) => tag.kind === "agent");
  useEffect(() => {
    if (!loadAgentOffer || !tagsAgent || !agentDestination) return;
    let current = true;
    void loadAgentOffer().then((offer) => {
      if (current && offer) setAgentOffer({ ...offer, destinationId: agentDestination });
    });
    return () => {
      current = false;
    };
  }, [loadAgentOffer, tagsAgent, agentDestination]);
  const agentSpace = state.actors.find((actor) => actor.id === agentDestination);
  const offered =
    tagsAgent && agentSpace && agentOffer && agentOffer.destinationId === agentDestination ? agentOffer.agents : [];
  const outsideAgents = (draft?.tags ?? []).filter(
    (tag) => tag.kind === "agent" && offered.some((agent) => agent.id === tag.id && agent.spaceRole === null),
  );
  const [placingAgent, setPlacingAgent] = useState(false);
  const placeAgent = async (agent: { id: string; name: string }, role: "viewer" | "editor") => {
    if (!agentSpace || placingAgent) return;
    setPlacingAgent(true);
    try {
      await actions(
        "person.access.set",
        {
          payload: {
            personId: agent.id,
            rootSpaceId: agentSpace.id,
            role: role === "editor" ? "collaborator" : "viewer",
          },
        },
        undefined,
        agentStudio,
      );
      setAgentOffer(
        (offer) =>
          offer && {
            ...offer,
            agents: offer.agents.map((one) => (one.id === agent.id ? { ...one, spaceRole: role } : one)),
          },
      );
      setAgentsPlaced((count) => count + 1);
      setToast(`${agent.name} is now ${role === "editor" ? "an Editor" : "a Viewer"} of ${agentSpace.name}.`);
    } catch (error) {
      setToast(error instanceof Error ? error.message : `Couldn’t add ${agent.name}. Try again.`);
    } finally {
      setPlacingAgent(false);
    }
  };
  // Tags are unique per Studio (ADR 0055): a post going to another Studio's
  // Space is tagged with that Studio's tags, each shown with its Studio.
  const tagStudio = state.actors.find((actor) => actor.id === draft?.destinationId)?.shared ?? null;
  const tagHint = tagStudio ? cloudTagStudioHint(tagStudio) : null;
  const peopleDestination = replyDestination ?? (tagStudio ? draft?.destinationId : undefined);
  const mentionPeople = useMemo(() => {
    if (!drafting) return undefined;
    const hinted = <T extends TagCandidate>(candidate: T): T =>
      tagHint ? { ...candidate, detail: candidate.detail ? `${candidate.detail} · ${tagHint}` : tagHint } : candidate;
    const people = peopleDestination
      ? async (query: string) => {
          const found = (await actions("studio.space.people", { actorId: peopleDestination, query })).data as {
            people: CloudActor[];
            spaces?: CloudActor[];
          };
          // Another Studio's Spaces come with its people, as its tags.
          return [...found.people, ...(tagHint ? (found.spaces ?? []) : [])];
        }
      : async (query: string) => matchingPeople(state.actors, query, state.me.id);
    return async (query: string) => {
      const [found, agents] = await Promise.all([people(query), loadAgents?.() ?? null]);
      // Your App Contacts have tags only in your Studio.
      const apps = tagHint
        ? []
        : matchingPeople(state.actors, query, state.me.id).filter((actor) => actor.kind === "app");
      return withAgents([...found, ...apps], agents && matchingAgents(agents, query)).map(hinted);
    };
  }, [actions, drafting, peopleDestination, tagHint, state.actors, state.me.id, loadAgents]);
  /** Everyone else who can read a Space, for a Custom Notification's chosen people. */
  const loadSpacePeople = useCallback(
    async (actorId: string) =>
      ((await actions("studio.space.people", { actorId, query: "" })).data as { people: CloudActor[] }).people,
    [actions],
  );
  /** The Apps whose data a Custom Notification can watch. */
  const loadNotificationApps = useCallback(
    async () =>
      ((await actions("studio.notification.custom.list", { apps: true })).data as { apps?: CustomNotificationApp[] })
        .apps ?? [],
    [actions],
  );
  // Any Space you can see can be tagged; the assistant decides if a new post goes there.
  const mentionSpaces = useMemo(
    () =>
      !drafting
        ? undefined
        : (query: string) =>
            // Another Studio's Spaces come from it, with its tags (mentionPeople).
            tagHint ? [] : matchingSpaces(state.actors, query, replyDestination),
    [state.actors, drafting, replyDestination, tagHint],
  );
  /** Artifacts or Posts to add as context, from the same search as Search. */
  const searchItems = useCallback(
    async (query: string, kind: "artifact" | "post" | "resource") =>
      (await actions("studio.reference.search", { query, kinds: [kind] })).data as CloudResolvedReference[],
    [actions],
  );
  const searchZoResources = useCallback((query: string) => searchItems(query, "resource"), [searchItems]);
  /** The workspace's tags for the composer's # lookup, asked for at most once a minute. */
  const tagList = useRef<{ at: number; tags: Promise<CloudWorkspaceTag[]> } | null>(null);
  const workspaceTags = useCallback(() => {
    if (!tagList.current || Date.now() - tagList.current.at > 60_000) {
      const tags = actions("studio.tag.list", {}).then(
        (result) => (result.data as { tags?: CloudWorkspaceTag[] } | undefined)?.tags ?? [],
      );
      tagList.current = { at: Date.now(), tags };
      tags.catch(() => {
        if (tagList.current?.tags === tags) tagList.current = null;
      });
    }
    return tagList.current.tags;
  }, [actions]);
  const searchStudio = useCallback(
    async (query: string) =>
      (await actions("studio.reference.search", { query: query.slice(0, 200) })).data as CloudResolvedReference[],
    [actions],
  );
  /** Messages in your own Chats, newest first, from the search Agents use too. */
  const searchMessages = useCallback(
    async (query: string) => {
      const text = query.trim().slice(0, 200);
      if (!text) return [];
      const found = (await actions("studio.search", { query: text, kinds: ["message"], limit: 20 }))
        .data as StudioSearchResult;
      return studioMessageSearchResults(found);
    },
    [actions],
  );
  // Zo Feed runs the Zo install (ticket 06), through the same transport the demo answers.
  const zoSetup = useMemo(() => zoSetupApi(client.request, initial.studioId), [client, initial.studioId]);
  const {
    chatContacts,
    loadPeople,
    contactActions,
    agentActions,
    appActions: invokeAppContact,
  } = useContacts(actions, state.isOwner, zoSetup);
  /** Each thread page's last answer and the digest it came with, so a check of it can come back "unchanged". */
  const heldThreadPages = useRef(new Map<string, { digest: string; page: ThreadPage }>());
  const readThread = useCallback(
    async (postId: string, after?: string) => {
      const key = JSON.stringify([postId, after ?? null]);
      const held = heldThreadPages.current.get(key);
      const result = await actions(
        "studio.post.thread.read",
        { postId, conversation: true, includeDeleted: true, ...(after ? { after } : {}) },
        undefined,
        undefined,
        held?.digest,
      );
      // Unchanged: the very page held, which tells useThread that every page shown is current.
      const page = result.unchanged === true && held ? held.page : (result.data as ThreadPage);
      if (heldThreadPages.current.size >= 24) heldThreadPages.current.clear();
      if (result.digest) heldThreadPages.current.set(key, { digest: result.digest, page });
      else heldThreadPages.current.delete(key);
      return page;
    },
    [actions],
  );
  const thread = useThread(view === "thread" ? nav.location.postId : null, readThread, nav.pages);
  useLayoutEffect(() => {
    if (view === "thread") pageCount.current = thread.pageCount;
  }, [view, thread.pageCount]);
  const focus = thread.data?.post;
  const detail = focus && !("deleted" in focus) ? focus : null;
  const threadContext = thread.data?.ancestors ?? (thread.data?.parent ? [thread.data.parent] : []);
  const threadReplies = thread.data?.replies ?? [];
  // The conversation's first Post, when the whole conversation is shown.
  const threadRoot = thread.data?.root ?? null;
  const threadAuthors = useMemo(() => {
    const page = thread.data;
    return new Map(
      [...(page?.ancestors ?? []), ...(page?.replies ?? [])].map((post) => [
        post.id,
        "deleted" in post ? "Deleted post" : post.author.name,
      ]),
    );
  }, [thread.data]);
  const focusedReply = useRef<HTMLDivElement>(null);
  const scrolledTo = useRef<string | null>(null);
  // Opened from a reply: bring it into view once, unless returning to a saved position.
  useEffect(() => {
    if (view !== "thread" || !focus || !threadRoot || focus.id === threadRoot.id || scrolledTo.current === focus.id)
      return;
    if (!focusedReply.current) return;
    scrolledTo.current = focus.id;
    if (nav.scrollTop) return;
    focusedReply.current?.scrollIntoView?.({ block: "start" });
  }, [view, focus, threadRoot, nav.scrollTop]);
  const threadLoading = thread.loading;
  const threadCursor = thread.data?.nextCursor;
  const loadThread = thread.load;
  // Modal previews re-resolve after history navigation; no private content goes in history.
  useEffect(() => {
    const id = nav.location.artifactId;
    if (!id) return;
    const abort = new AbortController();
    void client
      .request(`/api/studio/artifacts/${encodeURIComponent(id)}`, {
        signal: abort.signal,
      })
      .then(async (response) => {
        if (!response.ok) throw new Error("This artifact is no longer available.");
        const artifact = await response.json();
        if (abort.signal.aborted) return;
        setViewer({
          id,
          name: artifact.name,
          kind: artifact.kind,
          mimeType: artifact.mimeType ?? null,
          avatarUrl: artifact.avatarUrl ?? null,
          versionId: artifact.versionId,
          url: client.artifactUrl(id),
        });
        dismissError("viewer");
      })
      .catch((error) => {
        if (!abort.signal.aborted) {
          setViewer(null);
          report("viewer", error.message);
        }
      });
    return () => abort.abort();
  }, [nav.location.artifactId, client, report, dismissError]);
  useEffect(() => {
    if (!embedded) return;
    const selected =
      (viewerSource?.artifactId === nav.location.artifactId ? viewerSource?.post.destination : undefined) ??
      state.actors.find((actor) => actor.id === scope);
    const publish = () =>
      window.dispatchEvent(
        new CustomEvent(WORKSPACE_MESSAGE, {
          detail: {
            studioId: selected?.shared?.studioId ?? state.studioId,
            ...(selected?.kind === "space" && selected.spaceId ? { spaceId: selected.spaceId } : {}),
            ...(nav.location.artifactId ? { artifactId: nav.location.artifactId } : {}),
            title: (viewer?.id === nav.location.artifactId ? viewer.name : selected?.name) ?? state.studioName,
          },
        }),
      );
    publish();
    window.addEventListener("studio-four:selection-request", publish);
    return () => window.removeEventListener("studio-four:selection-request", publish);
  }, [embedded, state.studioId, state.studioName, state.actors, scope, nav.location.artifactId, viewer, viewerSource]);
  // Messages reads its chats itself (useChats), so the feed never carries a transcript.
  const stateInput = useCallback(
    (extra: Record<string, unknown> = {}) => ({
      mode,
      postFilter,
      includeDeleted: true,
      ...(topic ? { topic } : {}),
      ...(feedScope ? { scopeId: feedScope } : {}),
      // Home's feeds follow the Studio filter; a Space or profile shows all it holds.
      ...(studioFilter.filter && !feedScope && postFilter === "all" ? { studioFilter: studioFilter.filter } : {}),
      ...extra,
    }),
    [mode, postFilter, topic, feedScope, studioFilter.filter],
  );
  const readState = useCallback(
    (input: Record<string, unknown>, digest?: string) =>
      readStudioFeed(initial.studioId, input, digest, client.request),
    [initial.studioId, client],
  );
  const acceptFeedState = useCallback((next: CloudFeedState | null) => {
    setState((current) => next ?? { ...current, posts: [], postParents: [], nextCursor: null });
  }, []);
  const feed = useStudioFeed(
    {
      studioId: initial.studioId,
      principalId: initial.me.id,
      input: stateInput(),
      navigation: { key: feedKey, pages: nav.pages, ready: nav.ready },
      ...(initialInput ? { seed: { state: initial, digest: initialDigest, input: initialInput } } : {}),
      onState: acceptFeedState,
    },
    readState,
  );
  const loadedFeedKey = feed.loaded ? feed.loadedKey : "";
  const refreshVersion = feed.revision;
  const refreshFeed = feed.refresh;
  const refresh = useCallback((options?: { background?: boolean }) => refreshFeed(options?.background), [refreshFeed]);
  useLayoutEffect(() => {
    if (feed.loaded && view !== "thread") pageCount.current = feed.pages;
  }, [feed.loaded, feed.pages, view]);
  const appActions = useCallback<typeof invokeAppContact>(
    async (actionId, payload) => {
      const data = await invokeAppContact(actionId, payload);
      if (actionId !== "profile.app.list") await refresh();
      return data;
    },
    [invokeAppContact, refresh],
  );

  useEffect(() => {
    if (draft && draftFilesLoaded && !client.demo)
      try {
        sessionStorage.setItem(draftStorageKey, JSON.stringify({ ...draft, pendingFiles: draftFiles.length }));
      } catch {}
  }, [draft, draftFiles.length, draftFilesLoaded, draftStorageKey, client.demo]);
  useEffect(() => {
    if (!drafting || !draftFilesLoaded || client.demo) return;
    // Text edits must not repeatedly serialize large binary attachments.
    if (draftFiles.length)
      void savePostDraftFiles(draftStorageKey, draftFiles).catch(() =>
        setError("Attachments could not be saved on this device. Keep this tab open until the Post is sent."),
      );
    else void clearPostDraftFiles(draftStorageKey).catch(() => {});
  }, [drafting, draftFiles, draftFilesLoaded, draftStorageKey, client.demo]);
  const onScreen = {
    view,
    scope,
    postId: nav.location.postId,
    personId: nav.location.personId ?? null,
    chat: view === "agent" ? chats.openChatId : null,
  };
  const readChatId = chats.transcript?.chat.id;
  const readMessageId = chats.transcript?.messages.at(-1)?.id;
  useEffect(() => {
    if (readChatId) void refresh({ background: true }).catch(() => {});
  }, [readChatId, readMessageId, refresh]);
  const screen = useRef(onScreen);
  useLayoutEffect(() => {
    screen.current = onScreen;
  });
  useEffect(() => {
    const arrived = arrivedToasts(state.notifications, knownNotifications.current, screen.current);
    for (const n of state.notifications) knownNotifications.current.add(n.id);
    if (arrived.length) setToasts((current) => [...current, ...arrived]);
  }, [state.notifications]);
  useEffect(() => {
    if (view !== "search") return;
    let current = true;
    const timer = setTimeout(() => {
      void actions("studio.reference.search", { query: query.slice(0, 200) })
        .then((v) => {
          if (!current) return;
          setResults(v.data as CloudResolvedReference[]);
          dismissError("search");
        })
        .catch((e) => {
          if (current) report("search", e.message);
        });
    }, 180);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query, view, actions, report, dismissError]);
  // A photo your profile already shows counts, so nothing asks you to add one.
  const account = cloudAccountProfileShown(state.account, state.me);
  const accountMissing = cloudAccountProfileMissing(account);
  // A missing name always asks; a missing photo asks once a visit.
  const accountDialog =
    accountEditor ??
    (accountMissing.name || (!accountPromptDone && !accountPromptSkipped && accountMissing.photo) ? "prompt" : null);
  async function saveAccount(changes: AccountProfileChanges, details?: StudioProfileDetails) {
    await run("account", async () => {
      await actions("account.profile.update", { payload: changes });
      // After the name, so this keeps the new one; the photo is left as just saved.
      if (details) await actions("studio.profile.update", { actorId: state.me.id, name: changes.name, ...details });
      setAccountEditor(null);
      setAccountPromptDone(true);
      await refresh();
    });
  }
  function closeAccountEditor() {
    // Skipped, the prompt waits for the next visit.
    if (accountDialog === "prompt") {
      try {
        sessionStorage.setItem(ACCOUNT_PROMPT_SKIPPED_KEY, "1");
      } catch {}
    }
    setAccountEditor(null);
    setAccountPromptDone(true);
  }
  // The open App's Public switch, for people who may change it.
  const shownAccess =
    viewer !== null && viewerAccess?.artifactId === viewer.id && viewerAccess.canChangeAccess ? viewerAccess : null;
  const accessAction =
    shownAccess === null
      ? null
      : {
          label: shownAccess.access === "public" ? "Make private" : "Make public",
          icon: shownAccess.access === "public" ? ("lock" as const) : ("globe" as const),
          onSelect: () =>
            void run("artifact.access", async () => {
              const access = shownAccess.access === "public" ? "private" : "public";
              await actions("artifact.access.update", { resourceId: shownAccess.artifactId, payload: { access } });
              setViewerAccess({ ...shownAccess, access });
              setToast(
                access === "public"
                  ? "Public. Anyone with the link can open it."
                  : "Private. Only people in this Space can open it.",
              );
            }),
        };
  function navigate(next: View, actorId?: string) {
    const actor =
      state.actors.find((a) => a.id === actorId) ??
      state.posts.flatMap((p) => [p.author, p.destination]).find((a) => a.id === actorId) ??
      (detail && detail.author.id === actorId
        ? detail.author
        : detail && detail.destination.id === actorId
          ? detail.destination
          : null);
    const contactId =
      next === "profile" && (actor?.kind === "person" || actor?.kind === "app") && actor.id !== state.me.id
        ? actor.viewerContactId === undefined
          ? actor.contactId
          : actor.viewerContactId
        : null;
    nav.push({
      ...nav.location,
      view: contactId ? "people" : next,
      personId: contactId ?? null,
      scope: contactId ? null : (actorId ?? null),
      profileTab: "posts",
      postId: null,
      artifactId: null,
    });
    dismissErrors();
    setError("");
  }
  function openPost(post: Pick<CloudPost, "id">) {
    nav.push({
      ...nav.location,
      view: "thread",
      postId: post.id,
      artifactId: null,
    });
  }
  function openArtifact(artifact: CloudAttachment, post?: CloudPost, spaceId = post?.destination.id) {
    feedSignals.open(artifact.id);
    recordRecentItem({
      kind: artifact.kind === "native_widget" || artifact.kind === "app" ? "widget" : "artifact",
      id: artifact.id,
      name: artifact.name,
      spaceId,
      artifactKind: artifact.kind,
      mimeType: artifact.mimeType ?? undefined,
    });
    setViewer(artifact);
    setViewerSource(post ? { artifactId: artifact.id, post } : null);
    setViewerDrawer(true);
    nav.push({ ...nav.location, artifactId: artifact.id });
  }
  function goBack() {
    dismissErrors();
    setError("");
    nav.back();
  }
  /** Tags a person or Space at the end of the draft, as the Add picker does. */
  function tagInDraft(actor: CloudActor) {
    editDraft((d) => ({
      ...d,
      ...appendTag(d.text, d.tags ?? [], { id: actor.id, name: actor.name, handle: actor.handle, kind: actor.kind }),
    }));
  }
  /** Spaces you can post to, not archived ones. */
  const writableSpaces = state.actors.filter(
    (a) => a.kind === "space" && !a.archived && !a.infrastructure && (a.canPost ?? a.ownerId === state.me.ownerId),
  );
  /** Every writable Space, including one associated with a channel conversation. */
  const postSpaces = writableSpaces;
  /** Where a new post can be sent: your Home first, then the rest. */
  const postDestinations = [
    ...writableSpaces.filter((a) => a.id === state.homeId),
    ...writableSpaces.filter((a) => a.id !== state.homeId),
  ];
  /** The composer's choices follow the Studio filter, keeping wherever the post is going now. */
  const composerDestinations = postDestinations.filter(
    (a) => cloudStudioFilterIncludes(studioFilter.filter, a) || a.id === draft?.destinationId,
  );
  /**
   * Items are referenced from your own Studio, so only your own Spaces take
   * them. A new post headed for your Home by default is placed where they
   * can go; otherwise the post stays where it's going.
   */
  const canAttach =
    !!draft &&
    ((!draft.parentId && !draft.chosen) ||
      state.actors.find((a) => a.id === draft.destinationId)?.ownerId === state.me.ownerId);
  /** A Post's files upload to its Space: any Space you can post to. */
  const canUpload =
    canAttach ||
    (!!draft &&
      (() => {
        const destination = state.actors.find((a) => a.id === draft.destinationId);
        return (
          destination?.shared?.role === "editor" || (destination?.kind === "space" && destination.canPost === true)
        );
      })());
  /** Something to post, and nothing else going on. */
  const postSync = useSyncedDraft({
    actions,
    key: openComposer?.key ?? null,
    enabled: !client.demo && !!openComposer && openComposer.kind !== "opening",
    paused: busy,
    hasLocalDraft: !!openComposer && (openComposer.hasLocal || openComposer.typedEarly),
    editedBeforeLoad: openComposer?.typedEarly === true,
    token: JSON.stringify([draft, draftFiles.map(pendingFileId), draftFilesLoaded]),
    capture: async () => {
      if (!draft || !draftFilesLoaded) throw new Error("Draft attachments are still loading");
      const files = await syncDraftFiles(draftFiles, actions, client);
      return {
        text: draft.text,
        clientId: draft.clientId,
        destinationId: draft.destinationId,
        tags: (draft.tags ?? []).map((t) => ({ ...t, kind: t.kind as "person" | "agent" | "space" })),
        parts: portableDraftParts(draft.parts ?? [], draftFiles, files),
        references: draftReferences(draft.references),
        artifactIds: draft.artifactIds,
        files,
        ...(draft.parentId ? { parentId: draft.parentId } : {}),
        ...(draft.quote ? { quotedPostId: draft.quote.id } : {}),
        ...(draft.editing ? { editRevision: draft.editing.revision } : {}),
        ...(draft.chosen !== undefined ? { chosen: draft.chosen } : {}),
        ...(draft.suggestedId ? { suggestedId: draft.suggestedId } : {}),
      };
    },
    restore: async (data, stillCurrent) => {
      if (!openComposer) return false;
      const { opening } = openComposer;
      if (!data) {
        if (stillCurrent && !stillCurrent()) return false;
        dispatchComposer({
          type: "restored",
          opening,
          files: [],
          change: (d) => ({
            ...d,
            text: "",
            tags: [],
            parts: [],
            artifactIds: [],
            references: [],
            quote: undefined,
            clientId: crypto.randomUUID(),
          }),
        });
        return true;
      }
      const files = await restoreDraftFiles(data.files, actions, client);
      const quote = data.quotedPostId
        ? ((await actions("studio.post.read", { postId: data.quotedPostId })).data as CloudPost)
        : undefined;
      if (stillCurrent && !stillCurrent()) return false;
      dispatchComposer({
        type: "restored",
        opening,
        files,
        change: (d) => ({
          ...d,
          text: data.text,
          tags: data.tags,
          references: data.references.map((r) => ({
            ...r,
            available: r.available ?? true,
          })) as CloudResolvedReference[],
          artifactIds: data.artifactIds,
          parts: localDraftParts(data, files),
          clientId: data.clientId,
          destinationId: data.destinationId ?? d.destinationId,
          ...(data.chosen !== undefined ? { chosen: data.chosen } : {}),
          suggestedId: data.suggestedId,
          quote,
          ...(d.editing && data.editRevision !== undefined
            ? { editing: { ...d.editing, revision: data.editRevision } }
            : {}),
        }),
      });
      return true;
    },
  });
  /** The composer as shown: a draft sync conflict, kept by `postSync`, shows over the draft. */
  const composerState = withConflict(composerMachine, postSync.conflict);
  const posting = isComposer(composerState, COMPOSER_SENDING);
  const postProgress = composerProgress(composerState);
  const unseen = composerState.kind === "confirmingTags" ? composerState.unseen : null;
  const retagged = composerState.kind === "confirmingTags" ? composerState.retagged : null;
  /** Something to post, nothing in the way, and nothing else going on. As on iOS, a sync problem waits for Retry. */
  const canPublish =
    !!draft &&
    isComposer(composerState, COMPOSER_POSTABLE) &&
    postSync.ready &&
    !postSync.problem &&
    !busy &&
    !!(
      draft.text.trim() ||
      draft.quote ||
      draft.references.some((r) => r.kind === "artifact") ||
      draft.artifactIds.length ||
      draftFiles.length ||
      draft.parts?.length
    );
  // While a new post is headed for Home by default, the assistant suggests
  // the Space it belongs in once typing pauses; "Posting to" shows it, with
  // its reason and an undo. A draft saved with files uploaded stays put.
  const suggestionAttachments = [
    ...draftFiles.map((file) => file.name),
    ...(draft?.references.map((r) => r.label) ?? []),
  ]
    .map((name) => name.trim().slice(0, 120))
    .filter(Boolean)
    .slice(0, 20);
  const suggestionText = draft
    ? spaceSuggestionText(
        [
          serializeTags(draft.text, draft.tags ?? []),
          ...(draft.parts ?? []).flatMap((part) => (part.kind === "text" ? [part.text] : [])),
        ]
          .filter(Boolean)
          .join("\n"),
        draft.quote?.text,
      )
    : "";
  const suggestionScope = JSON.stringify([state.studioId, draft?.clientId, suggestionText, suggestionAttachments]);
  useSpaceSuggestion({
    enabled:
      !!draft &&
      (composerState.kind === "editing" || composerState.kind === "error") &&
      postSync.ready &&
      !busy &&
      !draft.editing &&
      !draft.parentId &&
      !draft.chosen &&
      !draft.artifactIds.length &&
      !Object.keys(draft.uploadedFiles ?? {}).length,
    scope: suggestionScope,
    text: suggestionText,
    // As the server takes them: at most 20 names, each short.
    attachments: suggestionAttachments,
    suggest: async (text, attachments) =>
      (await actions("studio.post.suggest_space", { text, attachments: [...attachments] })).data,
    onSuggestion: (suggestion: SpaceSuggestion | null, scope?: string) => {
      editDraft((d) => {
        if (d.parentId || d.chosen) return d;
        if (!suggestion) {
          if (!d.suggestedId) return d;
          return { ...d, destinationId: state.homeId, suggestedId: undefined, suggestedFor: undefined };
        }
        const space = suggestion.suggested
          ? postDestinations.find((a) => a.id === suggestion.destinationId && a.id !== state.homeId)
          : undefined;
        return {
          ...d,
          destinationId: space?.id ?? state.homeId,
          suggestedId: space?.id ?? state.homeId,
          suggestedFor: scope,
        };
      });
    },
  });
  async function openPostDraft(key: string, fallback: Draft, mode: "dialog" | "inline" = "dialog") {
    // Like the iOS sheet, a post on its way keeps its composer until it's posted.
    if (posting) {
      setToast("Your post is still on its way. Start another once it’s posted.");
      return;
    }
    const opening = crypto.randomUUID();
    const storageKey = `studiofour:draft:${initial.studioId}:${initial.me.ownerId}:${key}`;
    dispatchComposer({ type: "open", opening, key, mode, draft: fallback });
    if (client.demo) {
      dispatchComposer({ type: "deviceCopy", opening });
      return;
    }
    try {
      const legacyKey = `studiofour:draft:${initial.studioId}:${initial.me.ownerId}`;
      const current = sessionStorage.getItem(storageKey);
      const sourceKey = current ? storageKey : key.startsWith("post:") ? legacyKey : storageKey;
      const saved = JSON.parse(current ?? sessionStorage.getItem(sourceKey) ?? "null") as Draft | null;
      if (
        saved &&
        typeof saved.text === "string" &&
        typeof saved.clientId === "string" &&
        Array.isArray(saved.references) &&
        Array.isArray(saved.artifactIds) &&
        state.actors.some((a) => a.id === saved.destinationId)
      ) {
        const files = await loadPostDraftFiles(sourceKey).catch(() => []);
        if (sourceKey !== storageKey) {
          if (files.length) await savePostDraftFiles(storageKey, files);
          sessionStorage.setItem(storageKey, JSON.stringify(saved));
          sessionStorage.removeItem(sourceKey);
          void clearPostDraftFiles(sourceKey).catch(() => {});
        }
        dispatchComposer({
          type: "deviceCopy",
          opening,
          saved: {
            files,
            hasLocal: !!(
              saved.text.trim() ||
              saved.parts?.length ||
              saved.references.length ||
              saved.artifactIds.length ||
              saved.quote ||
              saved.pendingFiles
            ),
            draft: {
              ...fallback,
              ...saved,
              ...(fallback.editing
                ? { editing: { ...fallback.editing, revision: saved.editing?.revision ?? fallback.editing.revision } }
                : {}),
            },
          },
        });
        return;
      }
    } catch {}
    dispatchComposer({ type: "deviceCopy", opening });
  }
  async function compose(parent?: CloudPost, quote?: CloudPost) {
    if (!parent && !writableSpaces.length) {
      setToast("You haven’t been added to a Space you can post in yet.");
      return;
    }
    const here = scope ? writableSpaces.find((a) => a.id === scope) : undefined;
    const key = parent ? `reply:${parent.id}` : quote ? `quote:${quote.id}` : `post:${here?.id ?? state.homeId}`;
    setPicker(null);
    await openPostDraft(
      key,
      {
        text: "",
        tags: [],
        destinationId: parent?.destination.id ?? here?.id ?? state.homeId,
        chosen: !!here && here.id !== state.homeId,
        ...(parent ? { parentId: parent.id } : {}),
        ...(quote ? { quote } : {}),
        references: [],
        artifactIds: [],
        clientId: crypto.randomUUID(),
      },
      parent?.id === detail?.id && view === "thread" ? "inline" : "dialog",
    );
  }
  async function publish() {
    // Post is disabled unless the draft can be posted.
    if (!openComposer || !isComposer(composerState, COMPOSER_POSTABLE)) return;
    // Everything the publish writes back carries its opening, so it applies only to the draft it's posting.
    const { opening } = openComposer;
    // Posting again after "won't see this" posts anyway.
    const anyway = composerState.kind === "confirmingTags" && composerState.unseen !== null;
    dispatchComposer({ type: "post", opening });
    try {
      await publishDraft(openComposer.draft, opening, anyway);
    } catch (e) {
      dispatchComposer({ type: "failed", opening, message: e instanceof Error ? e.message : "Please try again." });
      throw e;
    }
  }
  async function publishDraft(draft: Draft, opening: string, anyway: boolean) {
    const text = serializeTags(draft.text, draft.tags ?? []);
    let destinationId = draft.destinationId;
    // A draft saved with files already uploaded stays where they are.
    if (
      !draft.editing &&
      !draft.parentId &&
      !draft.artifactIds.length &&
      !Object.keys(draft.uploadedFiles ?? {}).length
    ) {
      const placed = (
        await inTime(
          actions(
            "studio.post.place",
            {
              text,
              withContent: draftFiles.length > 0 || draft.references.length > 0 || !!draft.parts?.length,
              // A chosen or suggested place is where it goes; tags then only mention.
              ...(draft.chosen || (draft.suggestedId && draft.suggestedFor === suggestionScope)
                ? { destinationId: draft.destinationId }
                : {}),
              // What each tag names, so they can be written as the destination Studio's tags (ADR 0055).
              ...(draft.tags?.length ? { tags: draft.tags.map(({ id, handle }) => ({ id, handle })) } : {}),
            },
            undefined,
            studioOf(draft.destinationId),
          ),
        )
      ).data as {
        destinationId: string;
        unseen: { id: string; name: string }[];
        tags?: { id: string; handle: string | null }[];
        studio?: CloudTagStudio | null;
      };
      const retag = placed.tags ? retagForStudio(draft.tags ?? [], placed.tags, placed.studio ?? null) : null;
      const unseenNames = placed.unseen.length > 0 ? placed.unseen.map((person) => person.name) : null;
      if (retag) {
        // The draft now shows its tags as the destination Studio's; posting again sends them.
        dispatchComposer({
          type: "confirmTags",
          opening,
          retagged: retag.notice,
          unseen: unseenNames,
          change: (d) => ({ ...d, tags: retag.tags, destinationId: placed.destinationId, chosen: true }),
        });
        return;
      }
      if (unseenNames && !anyway) {
        dispatchComposer({ type: "confirmTags", opening, retagged: null, unseen: unseenNames });
        return;
      }
      destinationId = placed.destinationId;
    }
    const destination = state.actors.find((a) => a.id === destinationId);
    let uploads = { ...draft.uploadedFiles };
    const uploaded: string[] = [];
    for (const [index, file] of draftFiles.entries()) {
      const key = pendingFileId(file);
      if (!uploads[key]) {
        if (!destination) throw new Error("Choose an available Space before uploading.");
        dispatchComposer({ type: "upload", opening, index, count: draftFiles.length, fraction: 0 });
        const id = (
          await uploadFiles([file], destination, (_, fraction) =>
            dispatchComposer({ type: "upload", opening, index, count: draftFiles.length, fraction }),
          )
        )[0]!;
        uploads = { ...uploads, [key]: id };
        dispatchComposer({ type: "uploaded", opening, destinationId, uploads });
        if (!client.demo)
          sessionStorage.setItem(
            draftStorageKey,
            JSON.stringify({
              ...draft,
              destinationId,
              chosen: true,
              uploadedFiles: uploads,
              pendingFiles: draftFiles.length,
            }),
          );
      }
      uploaded.push(uploads[key]!);
    }
    dispatchComposer({ type: "create", opening });
    const parts: PostPart[] = (draft.parts ?? []).map((p) => {
      if (!("artifactId" in p) || !p.artifactId.startsWith("pending-file:")) return p;
      const id = uploads[p.artifactId];
      if (!id) throw new Error("Reselect the missing attachment before posting.");
      return { ...p, artifactId: id };
    });
    if (text) parts.unshift({ id: `introduction:${draft.clientId}`, kind: "text", text });
    const used = new Set(
      parts.flatMap((p) =>
        p.kind === "native_widget"
          ? p.widget.artifactId
            ? [p.widget.artifactId]
            : []
          : p.kind === "widget_group"
            ? p.widgets.flatMap((w) => (w.artifactId ? [w.artifactId] : []))
            : "artifactId" in p
              ? [p.artifactId]
              : [],
      ),
    );
    const attached = [
      ...draft.artifactIds,
      ...uploaded,
      ...draft.references.filter((r) => r.kind === "artifact").map((r) => r.id),
    ];
    for (const id of attached)
      if (!used.has(id)) {
        used.add(id);
        const ref = draft.references.find((r) => r.kind === "artifact" && r.id === id),
          file = draftFiles.find((f) => uploads[pendingFileId(f)] === id);
        const kind =
          ref?.artifactKind === "native_widget"
            ? "native_widget"
            : ref?.artifactKind === "app"
              ? "custom_widget"
              : file?.type.startsWith("image/")
                ? "image"
                : file?.type.startsWith("video/")
                  ? "video"
                  : "file";
        parts.push(
          kind === "native_widget"
            ? { id: `attachment:${id}`, kind, widget: { artifactId: id } }
            : { id: `attachment:${id}`, kind, artifactId: id },
        );
      }
    const ordered = draft.parts?.length || draft.editing ? postBodySchema.parse({ version: 1, parts }) : undefined;
    const synced = await inTime(postSync.flush());
    if (synced?.conflict)
      throw new Error("This draft changed on another device. Choose which version to keep before posting.");
    const sourceDraft = client.demo ? undefined : postSync.source(initial.studioId, draft.clientId);
    const created = await inTime(
      draft.editing
        ? actions(
            "studio.post.update",
            {
              postId: draft.editing.id,
              revision: draft.editing.revision,
              sourceDraft,
              ...(ordered ? { body: ordered } : { text }),
            },
            draft.clientId,
            studioOf(destinationId),
          )
        : actions(
            "studio.post.create",
            {
              clientId: draft.clientId,
              sourceDraft,
              destinationId,
              text: ordered ? "" : text,
              ...(ordered ? { body: ordered } : {}),
              ...(draft.parentId ? { parentId: draft.parentId } : {}),
              ...(draft.quote ? { quotedPostId: draft.quote.id } : {}),
              ...(!draft.parentId && draft.suggestedId && (draft.chosen || draft.suggestedFor === suggestionScope)
                ? { suggestedDestinationId: draft.suggestedId }
                : {}),
              references: draft.references
                .filter((r) => r.kind !== "post")
                .map((r) =>
                  // A Zo resource goes as it was picked: Zo Feed's server cannot look it up itself.
                  r.kind === "resource"
                    ? { kind: r.kind, id: r.id, label: r.label, resourceType: r.resourceType, href: r.href ?? null }
                    : { kind: r.kind, id: r.id },
                ),
              artifactIds: ordered ? [] : [...draft.artifactIds, ...uploaded],
            },
            draft.clientId,
            studioOf(destinationId),
          ),
    );
    await inTime(postSync.clear());
    if (!client.demo) {
      sessionStorage.removeItem(draftStorageKey);
      void clearPostDraftFiles(draftStorageKey).catch(() => {});
    }
    dispatchComposer({ type: "posted", opening });
    // Says where the post went, which a suggestion may have changed, with a
    // way to open it from wherever you are.
    // The Space's name is highlighted, as a tagged Space is while writing,
    // and opens the post.
    const postId = (created.data as { id?: string } | undefined)?.id;
    const placeName = destination?.name ?? (destinationId === state.homeId ? "Home" : null);
    const posted = draft.editing
      ? "Changes saved"
      : placeName
        ? postedTitle(placeName, { reply: !!draft.parentId, home: destinationId === state.homeId }).title
        : draft.parentId
          ? "Reply posted"
          : "Posted";
    setToasts((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        tone: "plain",
        title: posted,
        ...(postId && placeName
          ? { link: { text: placeName, label: `Open the post in ${placeName}`, run: () => openPost({ id: postId }) } }
          : postId
            ? { action: { label: "View", run: () => openPost({ id: postId }) } }
            : {}),
      },
    ]);
    await refresh();
    if (view === "thread") await loadThread();
  }

  async function attach(files: FileList | readonly File[] | null, forChat = false) {
    if (!files || (!draft && !forChat)) return;
    const picked = Array.from(files);
    if (picked.length + (forChat ? chat.pendingFiles.length : draftFiles.length) > 20) {
      setError("Choose up to 20 files.");
      return;
    }
    if (picked.some((file) => file.size === 0 || file.size > 50 * 1024 * 1024)) {
      setError("Choose files smaller than 50 MB.");
      return;
    }
    // A file added once Post is pressed wouldn't go with this post.
    if (!forChat && posting) {
      setError("Wait for this post to finish, then add the files again.");
      return;
    }
    // Files lose their location as they're added, as on iOS, so neither the
    // draft nor the post ever holds it. Only a file that can't be cleaned is
    // left out; the others are added.
    const results = await Promise.allSettled(picked.map((file) => uploadableFile(file)));
    const cleaned = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
    const refused = results.find((result) => result.status === "rejected");
    if (refused) setError(refused.reason instanceof Error ? refused.reason.message : "Couldn't add that file.");
    if (cleaned.length === 0) return;
    // A new post's files upload once it's placed, where the post goes.
    if (!forChat) {
      dispatchComposer({ type: "addFiles", files: cleaned });
      return;
    }
    chat.setPendingFiles((current) => [...current, ...cleaned]);
  }
  /**
   * Uploads files into a Space and returns their Artifact ids. `onProgress`
   * hears which file is going and how far along all of them are. `forMessage`
   * says they go in a chat message, so unsending it deletes them.
   */
  async function uploadFiles(
    files: readonly File[],
    destination: CloudActor,
    onProgress?: (index: number, fraction: number) => void,
    options: { readonly forMessage?: boolean } = {},
  ): Promise<string[]> {
    if (!destination.spaceId) throw new Error("Files can't go there. Try tagging one of your Spaces.");
    const ids: string[] = [];
    const sizes = files.map((file) => file.size);
    for (const [index, picked] of files.entries()) {
      onProgress?.(index, uploadFraction(sizes, index, 0));
      const file = await uploadableFile(picked);
      if (file.size > 50 * 1024 * 1024) throw new Error("Choose files smaller than 50 MB.");
      const buffer = await file.arrayBuffer();
      const digest = await crypto.subtle.digest("SHA-256", buffer);
      const sha256 = Array.from(new Uint8Array(digest))
        .map((v) => v.toString(16).padStart(2, "0"))
        .join("");
      const prepared = await inTime(
        actions(
          "artifact.upload.prepare",
          {
            resourceId: destination.spaceId,
            payload: {
              sha256,
              size: file.size,
              mimeType: file.type || "application/octet-stream",
              ...(options.forMessage ? { forMessage: true } : {}),
            },
          },
          undefined,
          studioOf(destination.id),
        ),
      );
      const p = prepared.data as {
        uploadUrl: string;
        uploadIntentId: string;
        requiredHeaders: Record<string, string>;
        method: string;
      };
      const status = await client.upload(
        p.uploadUrl,
        p.method,
        Object.fromEntries(
          Object.entries(p.requiredHeaders).filter(([name]) => name.toLowerCase() !== "content-length"),
        ),
        file,
        (sent) => onProgress?.(index, uploadFraction(sizes, index, sent)),
      );
      if (status < 200 || status >= 300) throw new Error("Upload interrupted. Please try again.");
      const done = await inTime(
        actions(
          "artifact.upload.complete",
          {
            resourceId: destination.spaceId,
            payload: {
              uploadIntentId: p.uploadIntentId,
              name: file.name,
              kind: "uploaded_file",
            },
          },
          undefined,
          studioOf(destination.id),
        ),
      );
      if (done.resourceId) {
        ids.push(done.resourceId);
      }
    }
    return ids;
  }
  /** Where an activity entry's person, space or item opens, if this viewer can open it. */
  function activitySubject(activity: CloudActivity): (() => void) | undefined {
    const id = activity.subjectId;
    if (!id) return undefined;
    switch (activity.subjectType) {
      case "person":
        // People pages belong to the Studio owner.
        return state.isOwner
          ? () =>
              nav.push({ ...nav.location, view: "people", personId: id, scope: null, postId: null, artifactId: null })
          : undefined;
      case "space": {
        const actor = state.actors.find((candidate) => candidate.spaceId === id);
        return actor ? () => navigate("profile", actor.id) : undefined;
      }
      case "artifact":
      case "app":
        return () => openReference({ kind: "artifact", id, label: activity.subjectName, available: true });
      default:
        return undefined;
    }
  }
  function openReference(ref: CloudResolvedReference) {
    if (!ref.available) {
      setToast("This item is no longer available.");
      return;
    }
    if (ref.kind === "space" || ref.kind === "profile") navigate("profile", ref.id);
    else if (ref.kind === "resource") openZoResource(ref, setToast);
    else if (ref.kind === "artifact")
      void run("reference.open", async () => {
        // Search and tagged references contain only an identity. Resolve the
        // presentation before opening so editing preserves its saved badge.
        const response = await client.request(`/api/studio/artifacts/${encodeURIComponent(ref.id)}`);
        if (!response.ok) throw new Error("This artifact is no longer available.");
        const artifact = (await response.json()) as Pick<
          CloudAttachment,
          "name" | "kind" | "mimeType" | "avatarUrl" | "versionId"
        >;
        openArtifact({
          id: ref.id,
          name: artifact.name,
          kind: artifact.kind,
          mimeType: artifact.mimeType ?? null,
          avatarUrl: artifact.avatarUrl ?? null,
          url: client.artifactUrl(ref.id),
          versionId: artifact.versionId,
        });
      });
    else {
      const post = state.posts.find((p) => p.id === ref.id);
      if (post) openPost(post);
      else
        void run("reference.open", async () => {
          const result = await actions("studio.post.read", { postId: ref.id });
          openPost(result.data as CloudPost);
        });
    }
  }
  async function share(post: CloudPost) {
    const url = client.demo
      ? `${location.origin}/demo?post=${encodeURIComponent(post.id)}`
      : `${location.origin}/p/${post.id}`;
    await navigator.clipboard.writeText(url);
    setToast("Link copied. Only people who can see the Space can open it.");
  }
  /** Toasts and Activity rows open the same place and mark what they stand for read. */
  function openNotification(target: CloudNotification["target"], ids: readonly string[], studioId = state.studioId) {
    if (studioId !== state.studioId && ids[0]) {
      openInOtherStudio(ids[0]);
      return;
    }
    void run("notification.open", async () => {
      for (const notificationId of ids) await actions("studio.notification.read", { notificationId });
      setToasts((current) => current.filter((item) => !item.notificationIds?.some((id) => ids.includes(id))));
      if (target.kind === "post") {
        const post =
          state.posts.find((p) => p.id === target.postId) ??
          ((await actions("studio.post.read", { postId: target.postId })).data as CloudPost);
        openPost(post);
      } else if (target.kind === "conversation")
        // The agent's chat.
        nav.push({
          ...nav.location,
          view: "agent",
          chat: target.chatId ?? null,
          scope: null,
          postId: null,
          artifactId: null,
        });
      else if (target.kind === "chat")
        nav.push({
          ...nav.location,
          view: "agent",
          chat: target.chatId,
          scope: null,
          postId: null,
          artifactId: null,
        });
      else if (target.kind === "space") navigate("profile", target.actorId);
      else if (target.kind === "person")
        nav.push({
          ...nav.location,
          view: "people",
          personId: target.personId,
          scope: null,
          postId: null,
          artifactId: null,
        });
      else navigate("activity");
      await refresh();
    });
  }
  /**
   * The Person's Allow or Don't allow on an agent's request; Allow finishes it.
   * The card shows its own progress, so this never waits behind `run`, and it
   * resolves true only once the decision is saved.
   */
  async function decideApproval(approvalId: string, studioId: string, decision: "approved" | "denied", always = false) {
    try {
      const result = await actions(
        "approval.decide",
        { resourceId: approvalId, payload: { decision, ...(always ? { always } : {}) } },
        undefined,
        studioId,
      );
      const decided = (result as { data?: { state?: string } }).data?.state;
      if (decided !== decision) setToast("This request is no longer waiting. Nothing changed.");
    } catch (e) {
      report("approval", e instanceof Error && e.message ? e.message : "Your decision didn’t save. Try again.");
      return false;
    }
    dismissError("approval");
    await refresh().catch((e: unknown) =>
      report("approval", e instanceof Error && e.message ? e.message : "Please try again."),
    );
    return true;
  }
  function chooseSpaceLevel(actorId: string, level: SpaceNotificationLevel) {
    void run("notification.level", async () => {
      await actions("studio.notification.settings.update", { actorId, level }, undefined, studioOf(actorId));
      await refresh();
    });
  }
  const notificationSettings = state.notificationSettings;
  // Settings sections, in the order Threads-style navigation lists them.
  const settingsSections: SettingsSection[] = [
    ...(betaAdmin
      ? [
          {
            id: "beta-invites",
            label: "Beta invites",
            icon: "key" as const,
            description: "Create codes, set use limits, and track invites",
            render: () => <BetaInvites actions={actions} />,
          },
        ]
      : []),
    ...(notificationSettings
      ? [
          {
            id: "notifications",
            label: "Notifications",
            icon: "bell" as const,
            description: "What you hear about, in the app and on iPhone",
            render: () => (
              <NotificationSettingsSection
                settings={notificationSettings}
                busy={studioActions.busy("notification.settings")}
                onChange={(change) =>
                  void run("notification.settings", async () => {
                    await actions("studio.notification.settings.update", change);
                    await refresh();
                  })
                }
              />
            ),
          },
          {
            id: "custom-notifications",
            label: "Custom notifications",
            icon: "sparkles" as const,
            description: "Your own alerts and scheduled messages",
            render: () => (
              <CustomNotificationsSection
                settings={notificationSettings}
                spaces={state.actors.filter(
                  (actor) => actor.kind === "space" && !actor.archived && !actor.infrastructure,
                )}
                busy={studioActions.busy("notification.custom")}
                loadPeople={loadSpacePeople}
                loadApps={loadNotificationApps}
                onSave={async (draft, customNotificationId) =>
                  "done" ===
                  (await run("notification.custom", async () => {
                    const result = await actions(
                      customNotificationId ? "studio.notification.custom.update" : "studio.notification.custom.create",
                      { ...draft, ...(customNotificationId ? { customNotificationId } : {}) },
                    );
                    setToast(
                      (result.data as { status?: string }).status === "paused" ? "Saved. It stays paused." : "Saved.",
                    );
                    await refresh();
                  }))
                }
                onLifecycle={(customNotificationId, lifecycle) =>
                  void run("notification.custom", async () => {
                    await actions("studio.notification.custom.update", { customNotificationId, lifecycle });
                    setToast(
                      { approve: "Approved. It’s on.", resume: "Resumed.", pause: "Paused.", delete: "Deleted." }[
                        lifecycle
                      ],
                    );
                    await refresh();
                  })
                }
              />
            ),
          },
        ]
      : []),
    {
      id: "appearance",
      label: "Appearance",
      icon: light ? "sun" : "moon",
      render: () => (
        <ChoiceList
          title="Theme"
          description="Zo Feed follows this on this device."
          name="theme"
          value={theme}
          onChange={writeTheme}
          options={[
            { value: "dark", label: "Dark" },
            { value: "light", label: "Light" },
            { value: "auto", label: "Automatic", description: "Match this device’s appearance" },
          ]}
        />
      ),
    },
  ];
  const openSettings =
    view === "settings" ? settingsSections.find((section) => section.id === nav.location.section) : undefined;
  const spaceLevel = (actorId: string): SpaceNotificationLevel =>
    state.notificationSettings?.spaces.find((space) => space.actorId === actorId)?.level ?? "default";
  const activeActor = state.actors.find((a) => a.id === (scope ?? state.me.id)) ?? state.me;
  const scopeAvailable = !scope || state.actors.some((actor) => actor.id === scope);
  useEffect(() => {
    if (
      view === "profile" &&
      (activeActor.kind === "person" || activeActor.kind === "app") &&
      activeActor.id !== state.me.id &&
      activeActor.viewerContactId
    )
      nav.update({
        view: "people",
        personId: activeActor.viewerContactId,
        scope: null,
        postId: null,
        artifactId: null,
      });
  }, [view, activeActor.id, activeActor.kind, activeActor.viewerContactId, state.me.id, nav]);
  // A Space someone shared with you is listed here, but its owner keeps control (ADR 0026).
  const ownsActor = !activeActor.shared && state.isOwner;
  /** A Space is changed and shared by a workspace owner or whoever made it. Home has no maker. */
  const managesActor =
    activeActor.kind === "space" && (ownsActor || (!activeActor.home && activeActor.ownerId === state.me.id));
  /** Whether you have a Space to put someone in: any Space for an owner, else one you made. */
  const managesSpaces =
    state.isOwner || state.actors.some((a) => a.kind === "space" && !a.home && a.ownerId === state.me.id);
  /**
   * Keeps a Zo resource with a Space. For a Space with its own people, the app's server
   * also asks Zo, as you, to let them view it, and the notice says whether Zo agreed.
   */
  const addSpaceResource = (space: CloudActor, resource: CloudResolvedReference) => {
    setResourceSpace(null);
    void run("space", async () => {
      const result = await actions("studio.space.resource.add", {
        actorId: space.id,
        resource: {
          id: resource.id,
          label: resource.label,
          resourceType: resource.resourceType,
          href: resource.href ?? null,
        },
      });
      const added = result.data as { groups?: string[]; shared?: boolean; refused?: string | null };
      await refresh();
      setToast(
        !added.groups?.length
          ? `${resource.label} added to ${space.name}.`
          : added.shared
            ? `${resource.label} added. This Space’s people can now view it in Zo.`
            : `${resource.label} added, but Zo didn’t let you share it with this Space’s people${added.refused ? `: ${added.refused}` : "."}`,
      );
    });
  };
  const removeSpaceResource = (space: CloudActor, resource: { id: string; label: string }) =>
    void run("space", async () => {
      await actions("studio.space.resource.remove", { actorId: space.id, resourceId: resource.id });
      await refresh();
      setToast(`${resource.label} removed from ${space.name}.`);
    });
  const spaces = state.actors
    .filter((a) => a.kind === "space")
    .sort((a, b) => Number(b.id === state.homeId) - Number(a.id === state.homeId) || a.name.localeCompare(b.name));
  // The feeds a second column can show: the same list, in the same order, as
  // the header's feed menu (Latest, then Topics).
  // A Space column remembered from before still shows until it's removed.
  const columnSpaces = spaces.filter((a) => !a.archived);
  const columnTitle = !extraColumn
    ? null
    : extraColumn.kind === "space"
      ? (() => {
          const space = columnSpaces.find((a) => a.id === extraColumn.actorId);
          return space ? cloudActorDisplayName(space) : null;
        })()
      : (extraColumn.topic ?? "Latest");
  const recentSpaceCandidates = filteredActors.filter(
    (actor) => actor.kind === "space" && !actor.archived && !actor.infrastructure,
  );
  const { recentSpaces, recentItems } = recentResults(recentSpaceCandidates);
  const columnChoices: MenuItem[] = feedChoices(topics).map(({ label, mode, topic }) => {
    const source: FeedColumnSource = { kind: "feed", mode, ...(topic ? { topic } : {}) };
    return { label, selected: sameFeedColumn(extraColumn, source), onSelect: () => setExtraColumn(source) };
  });
  /** The Studio picker's rows, for the sidebar's Studio name and the feed menu; none without shared Spaces. */
  const studioFilterItems: MenuItem[] = studioFilter.available
    ? studioFilter.options.map((option) => ({
        label: option.label,
        description: option.detail,
        selected: studioFilter.filter === option.value,
        onSelect: () => {
          studioFilter.setFilter(option.value);
          // The Spaces list follows the filter in place; anywhere else, show the filtered Feed.
          if (view !== "home" && view !== "spaces") selectFeed(mode, topic);
        },
      }))
    : [];
  const studioFilterLabel =
    studioFilter.options.find((option) => option.value === studioFilter.filter && option.value !== null)?.label ??
    state.studioName;
  const activityNotifications = state.notifications.filter((n) => !isMessageNotification(n));
  const unread = activityNotifications.filter((n) => !n.read).length;
  const visiblePosts = loadedFeedKey === feedKey ? state.posts : [];
  const feedThreads = groupFeedPosts(visiblePosts, state.postParents, state.deletedPostRoots);
  const showsFeed = (["home", "profile", "liked"] as View[]).includes(view) && !(view === "profile" && !scopeAvailable);
  /** The loaded posts, or `empty`, then more as the reader scrolls. */
  const loadMore = feed.loadMore;
  const renderFeed = (empty: ReactNode) => (
    <>
      {loadedFeedKey === feedKey && feed.error && (
        <RefreshNotice message={feed.error} onRetry={() => void refreshFeed().catch(() => {})} />
      )}
      {loadedFeedKey !== feedKey ? (
        feed.error ? (
          <p role="alert">{feed.error}</p>
        ) : (
          <LoadingPlaceholder />
        )
      ) : visiblePosts.length ? (
        feedThreads.map((group) => (
          <div className={s.feedThread} key={group.post.id}>
            {postCard(group.post, group.replies.length ? "context" : "feed")}
            {group.replies.map((reply, index) =>
              postCard(reply, index < group.replies.length - 1 ? "context" : "feed"),
            )}
          </div>
        ))
      ) : (
        empty
      )}
      {state.nextCursor &&
        (visiblePosts.length > feedThreads.length * 3 ? (
          <button className={s.button} onClick={() => void loadMore()}>
            More posts
          </button>
        ) : (
          <InfiniteScroll
            key={`${view}:${feedKey}`}
            cursor={state.nextCursor}
            enabled={loadedFeedKey === feedKey}
            onLoad={loadMore}
          />
        ))}
    </>
  );
  // The same profile is already on screen and only its tab changed.
  const profileTabSwitch =
    (view === "profile" || !!contactScope) && loadedFeedKey.startsWith(`${nav.key}:${mode}:${feedScope ?? ""}:`);
  // Requests waiting for the Person's OK stay at the top until decided.
  const visibleNotifications = activityNotifications
    .filter((n) => activityFilter === "all" || !n.read || n.approval?.state === "pending")
    .sort((a, b) => Number(b.approval?.state === "pending") - Number(a.approval?.state === "pending"));
  const searchResults = results.filter((r) => searchFilter === "all" || r.kind === searchFilter);
  /** A Chat's Contact as the Studio shows them, for a found Message. */
  const messageActor = (chatId: string) =>
    chatId.startsWith("agent:") ? state.actors.find((actor) => actor.id === chatId.slice("agent:".length)) : undefined;
  /** Opens the Chat a found Message is in, scrolled to it. */
  const openMessage = (result: StudioMessageSearchResult) =>
    nav.push({
      ...nav.location,
      view: "agent",
      chat: result.message.chatId,
      message: result.id,
      scope: null,
      postId: null,
      artifactId: null,
    });
  function selectFeed(next: "for-you" | "latest", topic: string | null = null) {
    nav.push({
      ...nav.location,
      view: "home",
      mode: next,
      topic,
      scope: null,
      postId: null,
      artifactId: null,
    });
  }
  const references = (refs: CloudResolvedReference[], remove?: (id: string) => void) => (
    <ReferenceChips refs={refs} onRemove={remove} onOpen={openReference} />
  );
  function handlePostAction(action: PostAction, post: CloudPost) {
    if (action === "likes") {
      setLikesPostId(post.id);
      return;
    }
    if (action === "edit") {
      const parts = editablePostParts(post);
      const first = parts[0];
      // The draft shows who is tagged by name, as the Post does.
      const { text, tags } = draftFromPosted(first?.kind === "text" ? first.text : "", post.tags ?? []);
      if (first?.kind === "text") parts.shift();
      void openPostDraft(`edit:${post.id}`, {
        text,
        tags,
        destinationId: post.destination.id,
        chosen: true,
        references: post.references,
        artifactIds: [],
        clientId: crypto.randomUUID(),
        editing: {
          id: post.id,
          revision: post.revision,
          artifacts: post.artifacts.map(({ id, name, kind, mimeType }) => ({
            id,
            name,
            kind,
            ...(mimeType ? { mimeType } : {}),
          })),
        },
        parts,
      });
      return;
    }
    if (action === "open") {
      openPost(post);
      return;
    }
    if (action === "reply") {
      compose(post);
      return;
    }
    void run(`post:${post.id}`, async () => {
      if (action === "share") {
        await share(post);
        return;
      }
      if (action === "like") await actions("studio.post.react", { postId: post.id, kind: "like", active: !post.liked });
      await refresh();
      if (view === "thread") await loadThread();
    });
  }
  /** Cached responses from older servers omit per-Post permissions. */
  const legacyCanChangePost = (post: CloudPost) =>
    post.destination.canPost !== false &&
    (post.author.id === state.me.id ||
      (state.isOwner && !post.destination.shared && studioOf(post.destination.id) === state.studioId));
  /** The other Spaces of a Post's Studio that you can post in, Home first. */
  const moveDestinations = (post: CloudPost) =>
    postDestinations.filter(
      (space) => space.id !== post.destination.id && studioOf(space.id) === studioOf(post.destination.id),
    );
  const canMovePost = (post: CloudPost) =>
    (post.can?.move ??
      (legacyCanChangePost(post) && !post.parentId && !post.activity && !post.via?.kind.startsWith("channel:"))) &&
    moveDestinations(post).length > 0;
  const drawerPost =
    viewerSource && (state.posts.find((post) => post.id === viewerSource.post.id) ?? viewerSource.post);
  const postChangeControls = (post: CloudPost, focused = false) => ({
    onMove: canMovePost(post) ? () => setPostToMove(post) : undefined,
    canEdit: post.can?.edit ?? legacyCanChangePost(post),
    onDelete:
      (post.can?.delete ?? legacyCanChangePost(post))
        ? () =>
            void run(`post:${post.id}`, async () => {
              await actions("studio.post.delete", { postId: post.id }, undefined, studioOf(post.destination.id));
              feed.discardAfterDeletion();
              setViewerSource((source) => (source?.post.id === post.id ? null : source));
              try {
                if (view === "thread") {
                  thread.invalidate();
                  await loadThread();
                }
              } catch (error) {
                if (focused && !keepsContent(error)) goBack();
                else throw error;
              } finally {
                await refresh();
              }
            })
        : undefined,
  });
  const postCard = (
    post: ThreadPostEntry,
    variant: "feed" | "context" | "focused" = "feed",
    rail?: { incoming?: boolean; continues?: boolean },
    replyingTo?: string,
  ) =>
    "deleted" in post ? (
      post.id === focus?.id ? (
        <p key={post.id} className={`${s.bio} ${s.muted}`}>
          Deleted post
        </p>
      ) : (
        <button key={post.id} type="button" className={`${s.bio} ${s.muted}`} onClick={() => openPost(post)}>
          Deleted post
        </button>
      )
    ) : (
      <PostCard
        key={post.id}
        post={post}
        replyingTo={replyingTo}
        variant={variant}
        showsThreadLine={rail?.continues ?? variant === "context"}
        connectsFromPrevious={rail?.incoming ?? false}
        {...postChangeControls(post, variant === "focused")}
        busy={studioActions.busy(`post:${post.id}`)}
        onAction={handlePostAction}
        onSeen={feedSignals.seen}
        onActor={(id) => navigate("profile", id)}
        onArtifact={openArtifact}
        onReference={openReference}
        onActivitySubject={activitySubject}
      />
    );
  const inlineReply =
    openComposer?.mode === "inline" &&
    !!draft?.parentId &&
    !draft.editing &&
    view === "thread" &&
    draft.parentId === detail?.id;
  const composer = draft && (
    <Composer
      actor={state.me}
      inline={inlineReply}
      title={draft.editing ? "Edit post" : draft.parentId ? "New reply" : draft.quote ? "Repost" : "New post"}
      placeholder={inlineReply ? `Reply to ${detail?.author.name}…` : draft.quote ? "Add your thoughts…" : undefined}
      posting={posting}
      onClose={() => {
        if (!openComposer || posting) return;
        void postSync.flush().catch(() => {});
        dispatchComposer({ type: "close", opening: openComposer.opening });
      }}
      headerAction={
        <button
          type="button"
          className={s.cancelButton}
          disabled={!postSync.ready || busy}
          onClick={() => {
            if (!openComposer) return;
            const { opening } = openComposer,
              storageKey = draftStorageKey;
            void postSync.clear().then((result) => {
              if (result?.conflict) return;
              sessionStorage.removeItem(storageKey);
              void clearPostDraftFiles(storageKey);
              dispatchComposer({ type: "close", opening });
            });
          }}
        >
          Discard
        </button>
      }
      // Only restoring attachments holds typing back; the saved draft can arrive while you type.
      disabled={!draftFilesLoaded}
      text={draft.text}
      tags={draft.tags ?? []}
      onText={(text, tags) => {
        dispatchComposer({ type: "edit", change: (d) => ({ ...d, text, tags }), typedEarly: !postSync.ready });
      }}
      mentionPeople={mentionPeople}
      mentionSpaces={mentionSpaces}
      mentionResources={searchZoResources}
      workspaceTags={client.demo ? undefined : workspaceTags}
      onResource={(resource) =>
        editDraft((d) => ({ ...d, references: [...d.references.filter((v) => v.id !== resource.id), resource] }))
      }
      onSubmit={canPublish ? () => void run("publish", publish) : undefined}
      // A copied picture pastes in as Media would add it.
      onPasteImages={canUpload && !busy ? (files) => void attach(files) : undefined}
      pendingFiles={draftFiles.length + draft.artifactIds.length}
      notice={
        retagged || unseen || outsideAgents.length ? (
          <>
            {[
              retagged,
              unseen &&
                `${listNames(unseen)} won’t see this. ${draft.chosen ? "Post to" : "Tag"} a Space they’re in, or post anyway.`,
            ]
              .filter(Boolean)
              .join(" ")}
            {outsideAgents.map((agent) => (
              <span key={agent.id} className={s.agentNotice}>
                {agent.name} isn’t in {agentSpace?.name}, so tagging it here won’t ask it to do anything.{" "}
                {agentOffer?.canAdd ? (
                  <>
                    Add it as a{" "}
                    <button
                      type="button"
                      className={s.linkButton}
                      disabled={placingAgent}
                      onClick={() => void placeAgent(agent, "viewer")}
                    >
                      Viewer
                    </button>{" "}
                    or an{" "}
                    <button
                      type="button"
                      className={s.linkButton}
                      disabled={placingAgent}
                      onClick={() => void placeAgent(agent, "editor")}
                    >
                      Editor
                    </button>
                    .
                  </>
                ) : (
                  `Whoever manages ${agentSpace?.name} can add it.`
                )}
              </span>
            ))}
          </>
        ) : null
      }
      tools={
        <>
          {/* The same items, in the same order, as Messages' + menu. A reply's
              files upload to its Space at once, so it must be one you can edit. */}
          <Menu
            label={inlineReply ? "Add to reply" : "Add to post"}
            align={inlineReply ? "end" : "start"}
            className={s.iconButton}
            disabled={busy}
            items={[
              { label: "Media", icon: "image", disabled: !canUpload, onSelect: () => mediaUpload.current?.click() },
              { label: "Files", icon: "file", disabled: !canUpload, onSelect: () => upload.current?.click() },
              { ...pickerEntries.people, onSelect: () => setPicker({ for: "post", tab: "people" }) },
              { ...pickerEntries.resources, onSelect: () => setPicker({ for: "post", tab: "resources" }) },
              ...(inlineReply
                ? [
                    {
                      label: "Expand reply",
                      icon: "expand" as const,
                      separator: true,
                      onSelect: () => dispatchComposer({ type: "expand" }),
                    },
                  ]
                : []),
            ]}
          >
            <Icon name="plus" />
          </Menu>
          <input
            ref={mediaUpload}
            aria-label="Attach media to post"
            type="file"
            accept="image/*,video/*"
            hidden
            multiple
            onChange={(e) => {
              void attach(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={upload}
            aria-label="Attach files to post"
            type="file"
            hidden
            multiple
            onChange={(e) => {
              void attach(e.target.files);
              e.target.value = "";
            }}
          />
        </>
      }
      footer={
        <>
          {postProgress ? (
            <PostProgressBar progress={postProgress} />
          ) : busy ? (
            <span className={s.muted}>Working…</span>
          ) : (
            !draft.parentId && (
              <PostingTo
                destination={state.actors.find((a) => a.id === draft.destinationId)}
                destinations={composerDestinations}
                // Files and items stay in your own Studio, as the server requires.
                canHoldContent={
                  draftFiles.length || draft.references.length || draft.artifactIds.length
                    ? (space) => !space.shared && space.ownerId === state.me.ownerId
                    : undefined
                }
                onDestination={(space) => {
                  // Chosen, so no more suggestions for this post.
                  editDraft((d) => ({ ...d, destinationId: space.id, chosen: true }));
                }}
              />
            )
          )}
          <button
            className={`${s.button} ${s.primary}`}
            disabled={!canPublish}
            onClick={() => void run("publish", publish)}
          >
            {draft.editing ? "Save changes" : unseen ? "Post anyway" : draft.parentId ? "Reply" : "Post"}
          </button>
        </>
      }
    >
      {" "}
      {draftFileRecovery && (
        <div role="alert">
          <p>
            Some draft attachments are unavailable on this browser. Reselect them to continue. Your text and Widget
            layout are preserved.
          </p>
          <button type="button" className={s.smallButton} onClick={() => dispatchComposer({ type: "discardMissing" })}>
            Discard missing attachments
          </button>
        </div>
      )}
      {!inlineReply && !!draft.parts?.length && (
        <PostPartsEditor
          parts={draft.parts}
          onChange={(parts) => editDraft((d) => ({ ...d, parts }))}
          resources={Array.from(
            new Map(
              [
                ...draftFiles.map((file) => ({
                  id: pendingFileId(file),
                  name: file.name,
                  kind: file.type.startsWith("image/")
                    ? ("image" as const)
                    : file.type.startsWith("video/")
                      ? ("video" as const)
                      : ("file" as const),
                })),
                ...draft.artifactIds.map((id) => ({ id, name: "Attached resource", kind: "file" as const })),
                ...draft.references
                  .filter((r) => r.kind === "artifact")
                  .map((r) => ({
                    id: r.id,
                    name: r.label,
                    kind:
                      r.artifactKind === "native_widget"
                        ? ("native_widget" as const)
                        : r.artifactKind === "app"
                          ? ("custom_widget" as const)
                          : r.mimeType?.startsWith("image/")
                            ? ("image" as const)
                            : r.mimeType?.startsWith("video/")
                              ? ("video" as const)
                              : ("file" as const),
                  })),
                ...(draft.editing?.artifacts ?? []).map((a) => ({
                  id: a.id,
                  name: a.name,
                  kind:
                    a.kind === "native_widget"
                      ? ("native_widget" as const)
                      : a.kind === "app"
                        ? ("custom_widget" as const)
                        : a.mimeType?.startsWith("image/")
                          ? ("image" as const)
                          : a.mimeType?.startsWith("video/")
                            ? ("video" as const)
                            : ("file" as const),
                })),
              ].map((resource) => [resource.id, resource] as const),
            ).values(),
          )}
        />
      )}
      {postSync.problem && (
        <div role="status">
          <p>{postSync.problem}</p>
          {postSync.conflict ? (
            <>
              <button type="button" onClick={() => void postSync.resolve(true)}>
                Keep my draft
              </button>
              <button type="button" onClick={() => void postSync.resolve(false)}>
                Use other device
              </button>
            </>
          ) : (
            <button type="button" onClick={() => void postSync.retry()}>
              Retry draft sync
            </button>
          )}
        </div>
      )}
      {(!postSync.ready || !draftFilesLoaded) && !postSync.problem && !draftFileRecovery && (
        <p role="status">Loading draft…</p>
      )}
      {draft.quote && (
        <div>
          <QuotedPost quote={{ id: draft.quote.id, post: draft.quote }} />
          <button
            className={s.smallButton}
            disabled={busy}
            onClick={() => editDraft((d) => ({ ...d, quote: undefined }))}
          >
            Remove original
          </button>
        </div>
      )}
      {references(draft.references, (id) =>
        editDraft((d) => ({ ...d, references: d.references.filter((r) => r.id !== id) })),
      )}
      {draftFiles.map((file, index) => (
        <div key={`${pendingFileId(file)}-${index}`} className={s.chip}>
          <PendingComposerMedia file={file} />
          <Icon name={file.type.startsWith("image/") || file.type.startsWith("video/") ? "image" : "file"} size={16} />
          {file.name}
          <button
            className={s.iconButton}
            aria-label={`Remove ${file.name}`}
            onClick={() => dispatchComposer({ type: "removeFile", file })}
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      ))}
      {draft.artifactIds.map((id) => (
        <div key={id} className={s.chip}>
          <ComposerMedia id={id} />
          <Icon name="file" size={16} />
          Attached file
          <button
            className={s.iconButton}
            aria-label="Remove attachment"
            onClick={() => editDraft((d) => ({ ...d, artifactIds: d.artifactIds.filter((v) => v !== id) }))}
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      ))}
    </Composer>
  );

  return (
    <NativeWidgetCoordinator
      key={`${state.studioId}:${state.me.ownerId}`}
      studioId={state.studioId}
      feedIds={state.posts
        .slice(0, 30)
        .flatMap((p) => p.artifacts.filter((a) => a.kind === "native_widget").map((a) => a.id))}
    >
      <WidgetViewerContext.Provider value={state.me.ownerId}>
        <MentionActors.Provider value={mentionActors}>
          <RecentItemContext.Provider value={recordRecentItem}>
            <div
              className={s.app}
              data-view={view}
              data-cloud-root
              data-theme={light ? "light" : "dark"}
              data-sidebar="collapsed"
            >
              <Sidebar
                name={studioFilterLabel}
                studios={studioFilterItems}
                view={view}
                actorId={activeActor.id}
                unread={unread}
                messageBadge={
                  feed.loaded &&
                  state.isOwner &&
                  (view === "agent" && chats.chats ? (
                    <MessageCount unread={chats.chats.reduce((n, chat) => n + chat.unread, 0)} />
                  ) : (
                    <ChatBadge call={actions} feed={feed.snapshot} />
                  ))
                }
                agents={state.agents ?? []}
                apps={state.actors.filter((actor) => actor.kind === "app" && !actor.archived)}
                recentSpaces={recentSpaces}
                contactId={nav.location.personId ?? null}
                settings={<SettingsMenu theme={theme} onTheme={writeTheme} onSettings={() => navigate("settings")} />}
                onNavigate={navigate}
                onCompose={() => compose()}
                onFeed={selectFeed}
              />
              <main className={s.main}>
                <div ref={columns} className={s.columns} data-columns={view === "home" && columnTitle ? 2 : 1}>
                  <div ref={primaryColumn} className={s.column}>
                    <header className={s.header}>
                      {view === "home" && <div ref={recentHeaderSlot} className={s.recentHeader} />}
                      {view !== "home" &&
                        (nav.canGoBack ||
                          view === "profile" ||
                          view === "thread" ||
                          view === "people" ||
                          !!openSettings) && (
                          <IconButton
                            icon="back"
                            label="Back"
                            className={
                              view === "thread" || !!nav.location.personId || !!openSettings
                                ? ""
                                : s.redundantMobileBack
                            }
                            onClick={() => (openSettings && !nav.canGoBack ? nav.update({ section: null }) : goBack())}
                          />
                        )}
                      <SettingsMenu
                        mobile
                        theme={theme}
                        onTheme={writeTheme}
                        onSettings={() => navigate("settings")}
                        navigation={[
                          {
                            label: "Spaces",
                            icon: "square",
                            onSelect: () => navigate("spaces"),
                          },
                          {
                            label: "Contacts",
                            icon: "at",
                            onSelect: () => navigate("people"),
                          },
                          {
                            label: "Liked",
                            icon: "heart",
                            onSelect: () => navigate("liked"),
                          },
                          {
                            label: "Connections",
                            icon: "link",
                            onSelect: () => navigate("connections"),
                          },
                        ]}
                      />
                      {view === "home" ? (
                        <>
                          {/* The feed's title, not the Studio's name, like the iOS app. */}
                          <Menu
                            label={`Choose feed: ${feedTitle}`}
                            align="start"
                            className={s.feedTitle}
                            items={[
                              // Phones show no Studio name, so the Studio filter leads this menu.
                              ...studioFilterItems,
                              ...feedChoices(topics).map((choice, index) => ({
                                label: choice.label,
                                selected: choice.topic ? topic === choice.topic : !topic && mode === choice.mode,
                                separator: index === 0 && studioFilterItems.length > 0,
                                onSelect: () => selectFeed(choice.mode, choice.topic),
                              })),
                              ...(openTopic
                                ? [{ label: "Edit Topic…", separator: true, onSelect: () => setTopicEditor(openTopic) }]
                                : []),
                              { label: "New Topic…", separator: !openTopic, onSelect: () => setTopicEditor("new") },
                            ]}
                          >
                            {feedTitle}
                            <Icon name="chevron" size={16} />
                          </Menu>
                        </>
                      ) : view === "search" ? (
                        <SearchField
                          className={s.headerSearch}
                          label="Search your workspace"
                          placeholder="Search"
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                        />
                      ) : view === "people" && !nav.location.personId ? (
                        <SearchField
                          className={s.headerSearch}
                          label="Search contacts"
                          placeholder="Search contacts"
                          value={peopleQuery}
                          onChange={(e) => setPeopleQuery(e.target.value)}
                        />
                      ) : view === "spaces" ? (
                        <SearchField
                          className={s.headerSearch}
                          label="Search spaces"
                          placeholder="Search spaces"
                          value={spaceQuery}
                          onChange={(e) => setSpaceQuery(e.target.value)}
                        />
                      ) : (
                        <strong>
                          {view === "profile"
                            ? scopeAvailable
                              ? cloudActorDisplayName(activeActor)
                              : "Profile"
                            : {
                                agent: "Messages",
                                activity: "Activity",
                                spaces: "Spaces",
                                people: "Contacts",
                                liked: "Liked",
                                connections: "Connections",
                                settings: openSettings?.label ?? "Settings",
                                thread: "Thread",
                              }[view]}
                        </strong>
                      )}
                      {view === "activity" && (
                        <Menu
                          label="Activity filter"
                          className={s.headerFilter}
                          align="start"
                          items={[
                            {
                              label: "All",
                              selected: activityFilter === "all",
                              onSelect: () => setActivityFilter("all"),
                            },
                            {
                              label: "Unread",
                              selected: activityFilter === "unread",
                              onSelect: () => setActivityFilter("unread"),
                            },
                          ]}
                        >
                          {activityFilter === "all" ? "All" : "Unread"}
                          <Icon name="chevron" size={16} />
                        </Menu>
                      )}
                      {view === "spaces" && state.isOwner && (
                        <IconButton icon="plus" label="New space" onClick={() => setSpaceEditor("new")} />
                      )}
                      {view === "home" && (
                        <>
                          {/* Phones: your profile as a small avatar; Search is in the bottom bar, as in the iOS app. */}
                          <button
                            type="button"
                            aria-label="Your profile"
                            className={`${s.iconButton} ${s.mobileProfile}`}
                            onClick={() => navigate("profile")}
                          >
                            <Avatar actor={state.me} size={28} />
                          </button>
                          <Menu
                            label={columnTitle ? "Change second feed" : "Add a feed"}
                            className={`${s.iconButton} ${s.addColumn}`}
                            items={columnChoices}
                          >
                            <Icon name="plus" size={18} />
                          </Menu>
                        </>
                      )}
                      {view !== "spaces" && (view !== "people" || nav.location.personId) && (
                        <Menu
                          className={view === "home" ? `${s.iconButton} ${s.feedPageMenu}` : s.iconButton}
                          label="Page options"
                          items={[
                            ...(state.actors.some((a) => a.canPost)
                              ? [{ label: "New post", icon: "plus" as const, onSelect: () => compose() }]
                              : []),
                            {
                              label: "Search",
                              icon: "search",
                              onSelect: () => navigate("search"),
                            },
                            ...(view === "activity"
                              ? [
                                  {
                                    label: "Mark all read",
                                    icon: "check" as const,
                                    onSelect: () =>
                                      void run("notification.readAll", async () => {
                                        await actions("studio.notification.read");
                                        await refresh();
                                      }),
                                  },
                                ]
                              : []),
                          ]}
                        />
                      )}
                    </header>
                    {shownErrors.map(({ key, message }) => (
                      <div key={key} role="alert" className={`${s.alert} ${s.error}`}>
                        {message}
                        <button
                          className={s.iconButton}
                          aria-label="Dismiss error"
                          onClick={() => dismissShownError(key)}
                        >
                          <Icon name="close" size={16} />
                        </button>
                      </div>
                    ))}
                    <ScrollPanel
                      scrollKey={`${nav.key}:${postFilter}`}
                      // Profile tabs swap only the feed below them, so they are not a page transition.
                      transitionKey={`${view}:${scope}:${nav.location.postId}:${nav.location.personId}`}
                      navigationIndex={nav.index}
                      scrollTop={nav.scrollTop}
                      ready={
                        view === "thread"
                          ? !!thread.data
                          : (!["home", "profile", "liked"].includes(view) && !contactScope) ||
                            loadedFeedKey === feedKey ||
                            profileTabSwitch
                      }
                    >
                      {view === "thread" && thread.data && thread.error && (
                        <RefreshNotice message={thread.error} onRetry={() => void loadThread().catch(() => {})} />
                      )}
                      {view === "thread" &&
                        (focus && focus.id === nav.location.postId ? (
                          threadRoot ? (
                            // The whole conversation, oldest first, with the Post that was opened in place.
                            <>
                              {!("deleted" in threadRoot) && threadRoot.parentId && (
                                <p className={`${s.bio} ${s.muted}`}>Earlier context unavailable.</p>
                              )}
                              {[threadRoot, ...threadReplies].map((post, index, all) => {
                                const parentAuthor =
                                  !("deleted" in post) && post.parentId && post.parentId !== threadRoot.id
                                    ? threadAuthors.get(post.parentId)
                                    : undefined;
                                const rail = { incoming: index > 0, continues: index < all.length - 1 };
                                if (post.id !== focus.id) return postCard(post, "feed", rail, parentAuthor);
                                return (
                                  <div key={post.id} ref={focusedReply} className={s.threadFocus}>
                                    {postCard(post, "focused", rail, parentAuthor)}
                                    {!detail ? null : inlineReply ? (
                                      <div className={s.threadReplyComposer}>{composer}</div>
                                    ) : detail.destination.canPost !== false ? (
                                      <ReplyBar
                                        actor={state.me}
                                        onCompose={() => compose(detail)}
                                        prompt={`Reply to ${detail.author.name}…`}
                                      />
                                    ) : (
                                      <p className={`${s.bio} ${s.muted}`}>
                                        View only. Edit access is required to post or reply.
                                      </p>
                                    )}
                                  </div>
                                );
                              })}
                              {threadLoading && <LoadingPlaceholder label="Loading replies…" count={2} />}
                              {threadCursor && (
                                <InfiniteScroll
                                  cursor={threadCursor}
                                  enabled={!threadLoading}
                                  onLoad={thread.loadMore}
                                />
                              )}
                              {!threadLoading && !threadReplies.length && (
                                <p className={`${s.bio} ${s.muted}`}>No replies yet.</p>
                              )}
                              {/* Room to bring the last reply up to the middle of the screen. */}
                              <div className={s.threadEnd} aria-hidden />
                            </>
                          ) : detail ? (
                            <>
                              {detail.parentId && (
                                <>
                                  {(!threadContext.length ||
                                    (threadContext[0] &&
                                      !("deleted" in threadContext[0]) &&
                                      threadContext[0].parentId)) && (
                                    <p className={`${s.bio} ${s.muted}`}>Earlier context unavailable.</p>
                                  )}
                                  {threadContext.map((item, index) =>
                                    postCard(item, "context", { incoming: index > 0 }),
                                  )}
                                </>
                              )}
                              {postCard(detail, "focused", {
                                incoming: threadContext.length > 0,
                                continues: threadReplies.length > 0,
                              })}
                              {inlineReply ? (
                                <div className={s.threadReplyComposer}>{composer}</div>
                              ) : detail.destination.canPost !== false ? (
                                <ReplyBar
                                  actor={state.me}
                                  onCompose={() => compose(detail)}
                                  prompt={`Reply to ${detail.author.name}…`}
                                />
                              ) : (
                                <p className={`${s.bio} ${s.muted}`}>
                                  View only. Edit access is required to post or reply.
                                </p>
                              )}
                              {threadReplies.map((post, index) =>
                                postCard(post, "feed", { incoming: true, continues: index < threadReplies.length - 1 }),
                              )}
                              {threadLoading && <LoadingPlaceholder label="Loading replies…" count={2} />}
                              {threadCursor && (
                                <InfiniteScroll
                                  cursor={threadCursor}
                                  enabled={!threadLoading}
                                  onLoad={thread.loadMore}
                                />
                              )}
                              {!threadLoading && !threadReplies.length && (
                                <p className={`${s.bio} ${s.muted}`}>No replies yet.</p>
                              )}
                            </>
                          ) : (
                            postCard(focus)
                          )
                        ) : thread.error ? (
                          <div className={s.empty} role="alert">
                            <p>This thread is unavailable.</p>
                            <Button onClick={() => void loadThread().catch(() => {})}>Try again</Button>
                          </div>
                        ) : (
                          <LoadingPlaceholder label="Loading thread…" />
                        ))}
                      {view === "home" && (
                        <>
                          {state.actors.some((a) => a.canPost) && (
                            <InlineComposer actor={state.me} onCompose={() => compose()} />
                          )}
                          {state.agentSetup && !topic && <AgentSetupPost setup={state.agentSetup} />}
                        </>
                      )}
                      {view === "profile" &&
                        !scopeAvailable &&
                        (loadedFeedKey === feedKey ? (
                          <p className={s.bio} role="status">
                            This profile or space is unavailable.
                          </p>
                        ) : (
                          <LoadingPlaceholder label="Loading profile…" profile />
                        ))}
                      {view === "profile" && scopeAvailable && (
                        <>
                          <ProfileHeader
                            onAudience={activeActor.kind === "space" ? () => setSharing(true) : undefined}
                            actor={activeActor}
                            actions={
                              <>
                                {/* A person or agent's profile is theirs in Zo; a Space is edited by whoever made it, or an owner. */}
                                {managesActor && (
                                  <>
                                    <Button onClick={() => setSpaceEditor(activeActor)}>Edit</Button>
                                    <Button onClick={() => setSharing(true)}>People</Button>
                                  </>
                                )}
                                {/* The other way round: choose the Spaces one person or agent is in. */}
                                {(activeActor.kind === "person" || activeActor.kind === "agent") &&
                                  activeActor.id !== state.me.id &&
                                  managesSpaces &&
                                  !client.demo && <Button onClick={() => setPlacing(activeActor)}>Spaces</Button>}
                                {/* Anyone who can post in a Space can keep Zo resources with it. */}
                                {activeActor.kind === "space" && activeActor.canPost && (
                                  <Button onClick={() => setResourceSpace(activeActor)}>Add from Zo</Button>
                                )}
                              </>
                            }
                          />
                          {activeActor.id === state.me.id && accountMissing.photo && (
                            <div className={s.hint}>
                              Add a photo so people recognize you.{" "}
                              <button className={s.smallButton} onClick={() => setAccountEditor("edit")}>
                                Add
                              </button>
                            </div>
                          )}
                          {activeActor.kind === "space" && <ProfileLinks links={activeActor.links} />}
                          {activeActor.kind === "space" && (
                            <SpaceResourceChips
                              resources={spaceResourcesFor(activeActor.resources, "profile")}
                              onOpen={(resource) => openZoResource(resource, setToast)}
                              onRemove={(resource) => removeSpaceResource(activeActor, resource)}
                              busy={studioActions.busy("space")}
                            />
                          )}
                          {/* Only once this Space's feed has loaded, so another Space's Apps never show here. */}
                          {activeActor.kind === "space" &&
                            state.spaceApps &&
                            (loadedFeedKey === feedKey || profileTabSwitch) && (
                              <SpaceApps
                                apps={state.spaceApps}
                                onOpen={(app) => openArtifact(app, undefined, activeActor.id)}
                              />
                            )}
                          <Tabs
                            label="Profile content"
                            items={activeActor.kind === "space" ? spaceTabs : profileTabs}
                            value={profileTab}
                            onChange={(tab) => {
                              pageCount.current = 1;
                              setProfileTab(tab);
                            }}
                          />
                          {activeActor.kind === "space" && (profileTab === "apps" || profileTab === "files") && (
                            <SpaceResourceList
                              label={profileTab === "apps" ? "Websites" : "Files"}
                              resources={spaceResourcesFor(
                                activeActor.resources,
                                profileTab === "apps" ? "websites" : "files",
                              )}
                              onOpen={(resource) => openZoResource(resource, setToast)}
                              onRemove={(resource) => removeSpaceResource(activeActor, resource)}
                              busy={studioActions.busy("space")}
                            />
                          )}
                          {/* Under Space permissions a profile is never a destination, so your own
                    profile composes like Home and view-only applies to Spaces alone. */}
                          {profileTab === "posts" &&
                            (activeActor.canPost !== false ||
                            (activeActor.id === state.me.id && state.actors.some((a) => a.canPost)) ? (
                              <InlineComposer actor={state.me} onCompose={() => compose()} />
                            ) : (
                              activeActor.kind === "space" && (
                                <p className={`${s.bio} ${s.muted}`}>
                                  View only. Edit access is required to post or reply.
                                </p>
                              )
                            ))}
                        </>
                      )}
                      {/* The setup post already leads an empty Home. */}
                      {showsFeed &&
                        renderFeed(
                          // A Websites or Files tab that lists something from Zo is not empty.
                          (view === "home" && state.agentSetup && !topic) ||
                            (view === "profile" &&
                              (profileTab === "apps" || profileTab === "files") &&
                              spaceResourcesFor(activeActor.resources, profileTab === "apps" ? "websites" : "files")
                                .length > 0) ? null : view === "home" && topic ? (
                            <Empty
                              icon="square"
                              title={openTopic ? "Nothing in this Topic yet" : "This Topic is gone"}
                              text={
                                openTopic
                                  ? `Posts tagged ${openTopic.tags.join(" or ")} show up here.`
                                  : "Someone deleted it. Latest still shows every Post."
                              }
                            >
                              <button className={s.button} onClick={() => selectFeed("latest")}>
                                See Latest
                              </button>
                            </Empty>
                          ) : (
                            <Empty
                              icon="square"
                              title={
                                view === "liked"
                                  ? "Your liked posts live here"
                                  : view === "profile"
                                    ? `No ${profileTab === "apps" ? "websites" : profileTab} yet`
                                    : "A space for your ideas"
                              }
                              text={
                                view === "liked"
                                  ? "Like a post to find it here."
                                  : view === "profile" && (profileTab === "apps" || profileTab === "files")
                                    ? activeActor.canPost
                                      ? profileTab === "apps"
                                        ? "Add a Website from this workspace with Add from Zo."
                                        : "Files posted here show up in this tab. Add one already in Zo with Add from Zo."
                                      : "Nothing has been added here yet."
                                    : view === "profile" && profileTab === "media"
                                      ? "Photos and videos posted here show up in this tab."
                                      : view === "profile" && profileTab !== "posts" && profileTab !== "replies"
                                        ? "Zo Feed doesn’t show these yet."
                                        : writableSpaces.length
                                          ? "Share a thought, a question or an update with your workspace."
                                          : "You haven’t been added to a Space yet. A workspace owner, or whoever made a Space, can add you as a Viewer or an Editor."
                              }
                            >
                              {view !== "liked" &&
                                !(view === "profile" && profileTab !== "posts") &&
                                writableSpaces.length > 0 && (
                                  <button className={`${s.button} ${s.primary}`} onClick={() => compose()}>
                                    Create a post
                                  </button>
                                )}
                            </Empty>
                          ),
                        )}
                      {view === "people" && (
                        <PeopleDirectory
                          load={loadPeople}
                          selectedId={nav.location.personId ?? null}
                          spaceActorId={scope}
                          adding={addingContact}
                          onCloseAdd={() => setAddingContact(false)}
                          contactActions={state.isOwner ? contactActions : undefined}
                          onPerson={(personId) =>
                            nav.push({
                              ...nav.location,
                              view: "people",
                              personId,
                              scope: null,
                              postId: null,
                              artifactId: null,
                            })
                          }
                          onSpace={(id) => navigate("profile", id)}
                          query={peopleQuery}
                          agents={state.agents ?? []}
                          onAgent={(id) => navigate("profile", id)}
                          spaces={spaces}
                          profileTab={profileTab as (typeof profileTabs)[number]["id"]}
                          onProfileTab={(tab) => {
                            pageCount.current = 1;
                            setProfileTab(tab);
                          }}
                          onProfileResolved={resolveContact}
                          linkAccount={
                            state.isOwner
                              ? async (personId, account) => {
                                  await actions("person.link", { payload: { personId, ...account } });
                                }
                              : undefined
                          }
                          revealIdentifier={
                            state.isOwner
                              ? async (personId, identifierId) => {
                                  const result = (await actions("person.identifier.reveal", {
                                    payload: { personId, identifierId },
                                  })) as { data?: { value?: unknown } };
                                  if (typeof result.data?.value !== "string")
                                    throw new Error("Couldn’t show this. Try again.");
                                  return result.data.value;
                                }
                              : undefined
                          }
                          agentActions={state.isOwner ? agentActions : undefined}
                          appActions={state.isOwner ? appActions : undefined}
                          onAgentChanged={() => void refresh({ background: true })}
                        />
                      )}
                      {contactScope &&
                        renderFeed(
                          <p className={s.directoryEmpty}>
                            {profileTab === "replies" ? "No replies yet." : "No posts yet."}
                          </p>,
                        )}
                      {view === "spaces" && (
                        <SpaceDirectory
                          spaces={spaces.filter((space) => cloudStudioFilterIncludes(studioFilter.filter, space))}
                          query={spaceQuery}
                          onOpen={(id) => navigate("profile", id)}
                        />
                      )}
                      {view === "search" && (
                        <>
                          <Tabs
                            pills
                            label="Search types"
                            value={searchFilter}
                            onChange={setSearchFilter}
                            items={[
                              { id: "all", label: "All" },
                              { id: "space", label: "Spaces" },
                              { id: "profile", label: "Profiles" },
                              { id: "post", label: "Posts" },
                            ]}
                          />
                          <SearchResults results={searchResults} onOpen={openReference} />
                          {!searchResults.length && (
                            <Empty
                              icon="search"
                              title={query ? "No results" : "Find anything in your workspace"}
                              text="Search by name or something you remember."
                            />
                          )}
                        </>
                      )}
                      {view === "activity" && (
                        <>
                          {visibleNotifications.map((n) => (
                            <ActivityRow
                              key={n.id}
                              notification={n}
                              currentStudioId={state.studioId}
                              onOpen={(item) => openNotification(item.target, [item.id], item.studioId)}
                              onDecide={decideApproval}
                            />
                          ))}
                          {!visibleNotifications.length && (
                            <Empty
                              icon="heart"
                              title="You’re all caught up"
                              text="Tags, replies, new posts in spaces you follow, and your agents’ updates appear here."
                            />
                          )}
                        </>
                      )}
                      {view === "agent" && (
                        <ChatView
                          chat={chat}
                          actors={state.actors}
                          busy={studioActions.busy("chat")}
                          run={(work) => void run("chat", work)}
                          // Its own action, so a reaction never waits on a send and each one runs in turn.
                          change={async (work) => (await run("chat.message", work, { queue: true })) === "done"}
                          contacts={chatContacts}
                          onSelect={(id) => nav.push({ ...nav.location, chat: id, message: null })}
                          showMessageId={nav.location.message ?? null}
                          onMessageShown={(found) => {
                            // Shown once: the request is answered, and asking again for the same Message works.
                            nav.update({ message: null });
                            if (!found) setToast("That message isn’t available.");
                          }}
                          // Choosing a quote shows its original through the same request a search result makes.
                          onShowMessage={(id) => nav.update({ message: id })}
                          onAttach={(files) => void attach(files, true)}
                          onContext={(tab) => setPicker({ for: "chat", tab })}
                          onProfile={(item) =>
                            item.agentId && state.actors.some((a) => a.id === item.agentId)
                              ? navigate("profile", item.agentId)
                              : item.contactId
                                ? nav.push({
                                    ...nav.location,
                                    view: "people",
                                    personId: item.contactId,
                                    scope: null,
                                    postId: null,
                                    artifactId: null,
                                  })
                                : undefined
                          }
                          onArtifact={openArtifact}
                          onOpenReference={openReference}
                        />
                      )}
                      {view === "connections" && (
                        <ConnectionsView state={state} actions={actions} onAgent={(id) => navigate("profile", id)} />
                      )}
                      {view === "settings" && (
                        <SettingsPage
                          sections={settingsSections}
                          selected={nav.location.section ?? null}
                          onSelect={(section) => nav.push({ ...nav.location, section })}
                          busy={studioActions.busy("sign-out")}
                          onSignOut={
                            client.demo
                              ? undefined
                              : () =>
                                  void run("sign-out", async () => {
                                    const response = await client.request("/api/auth/sign-out", {
                                      method: "POST",
                                      headers: { "Content-Type": "application/json" },
                                      body: "{}",
                                    });
                                    if (!response.ok) throw new Error("Could not sign out. Try again.");
                                    window.location.assign("/");
                                  })
                          }
                        />
                      )}
                    </ScrollPanel>
                  </div>
                  {view === "home" && extraColumn && columnTitle && (
                    <FeedColumn
                      key={`${storedFeedColumn(extraColumn)}:${studioFilter.filter ?? ""}`}
                      source={extraColumn}
                      title={columnTitle}

                      postCard={(post) => postCard(post)}
                      studioFilter={studioFilter.filter}
                      studioId={initial.studioId}
                      principalId={initial.me.id}
                      refreshKey={refreshVersion}
                      onRemove={() => setExtraColumn(null)}
                    />
                  )}
                  {view === "home" && (
                    <RecentItemsSidebar
                      items={recentItems}
                      spaces={recentSpaceCandidates}
                      feedColumn={primaryColumn}
                      feedHeaderSlot={recentHeaderSlot}
                      onOpen={(item) => {
                        if (item.kind === "space") navigate("profile", item.id);
                        else {
                          recordRecentItem(item);
                          feedSignals.open(item.id);
                        }
                      }}
                      renderItem={(item) => (
                        <RecentItemSpaceContext.Provider value={item.spaceId}>
                          <ArtifactViewer
                            artifact={{
                              id: item.id,
                              name: item.name,
                              kind: "artifact",
                              url: client.artifactUrl(item.id),
                              versionId: null,
                            }}
                            appsAsLinks={embedded}
                            showFullSizeLink={false}
                          />
                        </RecentItemSpaceContext.Provider>
                      )}
                    />
                  )}
                </div>
              </main>
              <nav className={s.bottomNav} aria-label="Main navigation">
                {(
                  [
                    { id: "home", label: "Feed", icon: "home" },
                    { id: "spaces", label: "Spaces", icon: "square" },
                    { id: "create", label: "Create post", icon: "plus" },
                    { id: "people", label: "Contacts", icon: "at" },
                    { id: "search", label: "Search", icon: "search" },
                  ] as const
                ).map((n) => (
                  <button
                    key={n.id}
                    aria-label={n.label}
                    className={`${s.iconButton} ${view === n.id ? s.mobileSelected : ""} ${n.id === "create" ? s.createTab : ""}`}
                    onClick={() => (n.id === "create" ? compose() : navigate(n.id))}
                  >
                    <Icon name={n.icon} filled={view === n.id} />
                  </button>
                ))}
              </nav>
              <ToastStack
                toasts={[
                  ...toasts,
                  ...shownErrors.map(({ key, message }) => ({
                    id: `error:${key}`,
                    tone: "error" as const,
                    title: message,
                  })),
                ]}
                onOpen={(item) =>
                  item.target && openNotification(item.target, item.notificationIds ?? [], item.studioId)
                }
                onDismiss={dismissToast}
                onDecide={async (approvalId, studioId, decision, always) => {
                  // A decision that didn't save keeps its toast, so Allow can be tried again.
                  if (await decideApproval(approvalId, studioId, decision, always))
                    setToasts((current) => current.filter((item) => item.approval?.id !== approvalId));
                }}
                currentStudioId={state.studioId}
              />
              {commandSearch && (
                <CommandSearch
                  search={searchStudio}
                  searchMessages={searchMessages}
                  messageActor={messageActor}
                  onOpenMessage={(result) => {
                    setCommandSearch(false);
                    openMessage(result);
                  }}
                  onClose={() => setCommandSearch(false)}
                  onOpen={(reference) => {
                    setCommandSearch(false);
                    openReference(reference);
                  }}
                  onQuestion={(question) => {
                    setCommandSearch(false);
                    nav.push({
                      ...nav.location,
                      view: "search",
                      query: question,
                      scope: null,
                      postId: null,
                      artifactId: null,
                    });
                  }}
                  onCompose={() => {
                    setCommandSearch(false);
                    compose();
                  }}
                />
              )}
              {(openComposer?.mode === "dialog" || draft?.editing) && composer}
              {picker?.for === "post" && draft && mentionPeople && (
                <AddPicker
                  title="Add to post"
                  initialTab={picker.tab}
                  onClose={() => setPicker(null)}
                  tabs={postPickerTabs({
                    spaces: draft.parentId ? undefined : postSpaces,
                    canAddItems: canAttach,
                    chosenIds: draft.references.map((r) => r.id),
                    taggedIds: (draft.tags ?? []).map((t) => t.id),
                    searchPeople: mentionPeople,
                    searchItems,
                    onPerson: (person) => tagInDraft(person),
                    onSpace: (space) => tagInDraft(space),
                    onItem: (r) =>
                      editDraft((d) =>
                        r.kind === "artifact" || r.kind === "resource"
                          ? { ...d, references: [...d.references.filter((v) => v.id !== r.id), r] }
                          : d,
                      ),
                  })}
                />
              )}
              {picker?.for === "chat" && (
                <AddPicker
                  title="Add to message"
                  initialTab={picker.tab}
                  onClose={() => setPicker(null)}
                  tabs={messagePickerTabs({
                    actors: state.actors.filter((a) => !chat.hiddenMentions.has(a.id)),
                    chosenIds: chat.chatRefs.map((r) => r.id),
                    homeId: state.homeId,
                    searchItems,
                    onReference: chat.addChatItem,
                    audience: chats.transcript?.chat.kind === "person" ? "person" : "agent",
                  })}
                />
              )}
              {topicEditor && (
                <TopicEditorDialog
                  topic={topicEditor}
                  busy={studioActions.busy("topic")}
                  actions={actions}
                  run={(work) => void run("topic", work)}
                  refresh={refresh}
                  onClose={() => setTopicEditor(null)}
                  onSaved={(name) => selectFeed("latest", name)}
                  onDeleted={() => selectFeed("latest")}
                />
              )}
              {spaceEditor && (
                <SpaceEditorDialog
                  space={spaceEditor}
                  isOwner={
                    state.isOwner || (spaceEditor !== "new" && !spaceEditor.home && spaceEditor.ownerId === state.me.id)
                  }
                  busy={studioActions.busy("space")}
                  avatarPending={avatarPending}
                  onPending={setAvatarPending}
                  loadImages={spaceEditor === "new" ? undefined : imagesIn({ actorId: spaceEditor.id })}
                  actions={actions}
                  run={(work) => void run("space", work)}
                  refresh={refresh}
                  onClose={() => setSpaceEditor(null)}
                  onSaved={(id) => navigate("profile", id)}
                  // The deleted Space's page goes too. The Spaces list loads afresh; a list shown
                  // before reloads in full as soon as its check sees the Spaces changed.
                  onDeleted={() => {
                    setSpaceEditor(null);
                    navigate("spaces");
                  }}
                />
              )}
              {resourceSpace && (
                <AddPicker
                  title={`Add to ${resourceSpace.name}`}
                  initialTab="resources"
                  onClose={() => setResourceSpace(null)}
                  tabs={[
                    zoResourcesTab({
                      // A Space keeps the kinds Zo lets its people be given a view of.
                      search: async (query) =>
                        (await searchItems(query, "resource")).filter((resource) =>
                          (ZO_SPACE_RESOURCE_TYPES as readonly string[]).includes(resource.resourceType ?? ""),
                        ),
                      chosenIds: (resourceSpace.resources ?? []).map((resource) => resource.id),
                      onItem: (resource) => addSpaceResource(resourceSpace, resource),
                      note: "Kept on this Space’s page. Zo is asked to let this Space’s Viewers and Editors view it.",
                    }),
                  ]}
                />
              )}
              {placing && (
                <ActorSpacesDialog
                  actor={placing}
                  spaces={state.actors.filter((a) => a.kind === "space")}
                  actions={actions}
                  refresh={refresh}
                  onClose={() => setPlacing(null)}
                />
              )}
              {sharing && activeActor.kind === "space" && (
                <SpacePeopleDialog
                  space={activeActor}
                  canChange={managesActor}
                  actions={actions}
                  refresh={refresh}
                  onClose={() => setSharing(false)}
                />
              )}
              {accountDialog && account && (
                <AccountProfileDialog
                  account={account}
                  me={state.me}
                  prompt={accountDialog === "prompt"}
                  details={
                    accountDialog === "profile" ? { handle: state.me.handle, bio: state.me.bio ?? "" } : undefined
                  }
                  busy={studioActions.busy("account")}
                  onSave={saveAccount}
                  onClose={closeAccountEditor}
                />
              )}
              {profileEditor && (
                <ProfileEditorDialog
                  actor={activeActor}
                  busy={studioActions.busy("profile")}
                  avatarPending={avatarPending}
                  onPending={setAvatarPending}
                  loadImages={imagesIn({ actorId: activeActor.id })}
                  actions={actions}
                  run={(work) => void run("profile", work)}
                  refresh={refresh}
                  onClose={() => setProfileEditor(false)}
                  // The Owner's Agent controls live on Edit contact (ADR 0053, 31 October 2026); only its Owner sees setupLink.
                  agent={
                    activeActor.kind === "agent" &&
                    ownsActor &&
                    activeActor.setupLink !== undefined &&
                    agentActions?.setup
                      ? {
                          actions: agentActions,
                          onChanged: () => void refresh({ background: true }),
                          onToast: setupCopyToast,
                          onDeleted: () => {
                            setProfileEditor(false);
                            nav.push({
                              ...nav.location,
                              view: "people",
                              personId: null,
                              scope: null,
                              postId: null,
                              artifactId: null,
                            });
                            void refresh({ background: true });
                          },
                        }
                      : undefined
                  }
                />
              )}
              {likesPostId && (
                <PostLikesDialog
                  key={likesPostId}
                  postId={likesPostId}
                  actions={actions}
                  onClose={() => setLikesPostId(null)}
                />
              )}
              {postToMove && (
                <SpaceChoiceDialog
                  key={postToMove.id}
                  title="Move to"
                  label="Spaces to move the post to"
                  destinations={moveDestinations(postToMove)}
                  onClose={() => setPostToMove(null)}
                  onDestination={(space) =>
                    void run(`post:${postToMove.id}`, async () => {
                      await actions(
                        "studio.post.move",
                        { postId: postToMove.id, destinationId: space.id },
                        undefined,
                        studioOf(postToMove.destination.id),
                      );
                      setToast(`Moved to ${space.name}.`);
                      // A Space's own page no longer lists it; everywhere else shows where it is now.
                      await refresh();
                      if (view === "thread") await loadThread();
                    })
                  }
                />
              )}
              {viewer && viewer.id === nav.location.artifactId && isVisualMedia(viewer) && (
                <MediaViewer
                  key={viewer.id}
                  artifact={viewer}
                  media={viewerSource?.artifactId === viewer.id ? viewerSource.post.artifacts : [viewer]}
                  onClose={goBack}
                />
              )}
              {viewer && viewer.id === nav.location.artifactId && !isVisualMedia(viewer) && (
                <Dialog
                  title={viewer.name}
                  className={`${s.artifactSheet} ${viewer.kind === "native_widget" ? s.widgetSheet : ""}`}
                  onClose={() => {
                    setEditingArtifact(null);
                    goBack();
                  }}
                >
                  <div className={s.sheetBody}>
                    <ArtifactViewer
                      key={viewerReloads}
                      appsAsLinks={embedded}
                      artifact={viewer}
                      onLiveUrl={(url) => setViewerLive(url ? { artifactId: viewer.id, url } : null)}
                      onAccess={(access) => setViewerAccess({ artifactId: viewer.id, ...access })}
                      actions={
                        <>
                          <button className={s.button} onClick={() => setEditingArtifact(nav.key)}>
                            Edit appearance
                          </button>
                          {accessAction && (
                            <button
                              className={s.button}
                              disabled={studioActions.busy("artifact.access")}
                              onClick={accessAction.onSelect}
                            >
                              {accessAction.label}
                            </button>
                          )}
                        </>
                      }
                    />
                  </div>
                  <ArtifactSheetControls
                    name={viewer.name}
                    url={
                      viewerLive?.artifactId === viewer.id ? viewerLive.url : new URL(viewer.url, location.origin).href
                    }
                    shareUrl={
                      viewerLive?.artifactId === viewer.id
                        ? viewerLive.url
                        : new URL(`/a/${encodeURIComponent(viewer.id)}`, location.origin).href
                    }
                    onClose={() => {
                      setEditingArtifact(null);
                      goBack();
                    }}
                    onReload={() => setViewerReloads((n) => n + 1)}
                    actions={[
                      { label: "Edit appearance", icon: "palette", onSelect: () => setEditingArtifact(nav.key) },
                      ...(accessAction ? [accessAction] : []),
                    ]}
                    onCopied={() => setToast("Link copied.")}
                    drawerOpen={viewerDrawer}
                    onDrawer={viewerSource?.artifactId === viewer.id ? setViewerDrawer : undefined}
                  />
                  {viewerSource?.artifactId === viewer.id && drawerPost && (
                    <ArtifactPostDrawer open={viewerDrawer} onOpen={setViewerDrawer}>
                      <PostCard
                        post={drawerPost}
                        {...postChangeControls(drawerPost)}
                        hiddenArtifactId={viewer.id}
                        busy={studioActions.busy(`post:${viewerSource.post.id}`)}
                        onAction={handlePostAction}
                        onActor={(id) => navigate("profile", id)}
                        onArtifact={openArtifact}
                        onReference={openReference}
                        onActivitySubject={activitySubject}
                      />
                    </ArtifactPostDrawer>
                  )}
                </Dialog>
              )}
              {viewer && viewer.id === nav.location.artifactId && editingArtifact === nav.key && (
                <Dialog title="Artifact appearance" onClose={() => setEditingArtifact(null)}>
                  <form
                    className={s.bio}
                    onSubmit={(event) => {
                      event.preventDefault();
                      const data = new FormData(event.currentTarget);
                      void run("artifact.appearance", async () => {
                        const avatarUrl = data.has("avatarUrl")
                          ? String(data.get("avatarUrl") || "") || null
                          : (viewer.avatarUrl ?? null);
                        await actions("studio.artifact.appearance.update", {
                          artifactId: viewer.id,
                          avatarUrl,
                        });
                        setViewer({ ...viewer, avatarUrl });
                        if (view === "thread") await loadThread();
                        setEditingArtifact(null);
                        await refresh();
                      });
                    }}
                  >
                    <AppearancePicker
                      kind="artifact"
                      name={viewer.name}
                      seed={viewer.id}
                      value={viewer.avatarUrl ?? null}
                      defaultIcon={artifactType(viewer).icon}
                      onPending={setAvatarPending}
                      loadImages={imagesIn({ artifactId: viewer.id })}
                    />
                    <div className={s.dialogFooter}>
                      <span />
                      <button
                        className={`${s.button} ${s.primary}`}
                        disabled={studioActions.busy("artifact.appearance") || avatarPending}
                      >
                        Save appearance
                      </button>
                    </div>
                  </form>
                </Dialog>
              )}
            </div>
          </RecentItemContext.Provider>
        </MentionActors.Provider>
      </WidgetViewerContext.Provider>
    </NativeWidgetCoordinator>
  );
}

/** A search result or reference chip shows the same badge as the thing itself. */
