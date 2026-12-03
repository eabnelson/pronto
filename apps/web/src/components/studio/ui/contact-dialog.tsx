"use client";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { cloudAvatarImageUrl, type CloudActor, type PeopleGraph } from "@zo-feed/contracts";
import { Dialog } from "./dialog";
import { ToastStack } from "./notifications";
import type { ToastItem } from "../notification-toasts";
import { IdentityBadge } from "./identity-badge";
import { AppContactFields } from "./app-contact-fields";
import { useAppContact, type AppContactActions } from "../use-app-contact";
import { Button, Tabs } from "./primitives";
import { LinkAccountButton, type AccountReference } from "./contact-account";
import { ContactDeviceSettings } from "./devices-section";
import { AgentAccount, type AgentContactActions } from "./agent-contact-fields";
import { type AgentSetupLink as MadeSetupLink, type CreatedAgentContact } from "../../../shared/agent-contact-setup";
import {
  AGENT_SETUP_PATHS,
  MAC_AGENT_DOWNLOAD,
  agentSetupHandoff,
  agentSetupPrompt,
  SUPPORTED_AGENTS_HEADING,
  type AgentSetupPath,
  type AgentSetupPathId,
  type CopiedAgentSetupPathId,
  type HostedAgentSetupPathId,
  type LinkedAgentSetupPathId,
} from "../../../shared/agent-setup-paths";
import { useZoInstallationSection, ZoAgentSetup } from "./zo-agent-setup";
import { useDeleteContact } from "./delete-contact";
import { TAG_FIELD } from "./identity-fields";
import { acceptsPhoto, PHOTO_OPEN_ERROR, PHOTO_TYPE_ERROR, squarePhoto } from "./square-photo";
import {
  contactIdentifier,
  existingContactId,
  invalidIdentifierMessage,
  PHONE_HINT,
  type ContactIdentifierInput,
  type ContactIdentifierKind,
} from "./contact-identifiers";
import { Icon } from "../icons";
import { PRONTO_MAC_DOWNLOAD_LINK } from "../../../shared/pronto-mac-release";
import s from "../studio-app.module.css";

type Contact = PeopleGraph["people"][number];

/** What `person.update` takes: the owner's own name, photo and tag for a Contact. */
export interface ContactChanges {
  displayName: string;
  /** A photo picked for them, or null to remove it; left out, it stays. */
  photo?: string | null;
  /** Their tag in this Studio, without the @ (ADR 0055); left out, it stays. */
  tag?: string;
}

/** One of the owner's phone numbers or emails for a Contact, masked, from `person.read`. */
export interface ContactIdentifier {
  id: string;
  kind: "phone" | "email" | "opaque";
  maskedValue: string;
  /** Only `owner_managed` ones are the owner's to remove; others came from a channel. */
  source: string;
}

/**
 * Adding Contacts and keeping their phone numbers and emails: the owner's
 * `person.create`, `person.read`, `person.identifier.assign` and
 * `person.identifier.remove`, one phone number or email per assign.
 */
export interface ContactActions {
  /** Returns the new Contact's id. */
  create: (contact: { displayName: string; photo?: string; identifiers: ContactIdentifierInput[] }) => Promise<string>;
  identifiers: (personId: string) => Promise<ContactIdentifier[]>;
  assign: (personId: string, identifier: ContactIdentifierInput) => Promise<void>;
  remove: (personId: string, identifierId: string) => Promise<void>;
  /** Delete contact (`person.archive`); without it, Edit contact has no Delete contact. */
  archive?: ((personId: string) => Promise<void>) | undefined;
}

const KINDS: readonly { kind: ContactIdentifierKind; label: string; add: string; placeholder: string; type: string }[] =
  [
    { kind: "phone", label: "Phone numbers", add: "Add phone number", placeholder: "+1 415 555 0123", type: "tel" },
    { kind: "email", label: "Emails", add: "Add email", placeholder: "name@example.com", type: "email" },
  ];

/** A failed save, and the Contact to open when a phone number or email is already theirs. */
interface Failure {
  message: string;
  existingPersonId?: string | undefined;
}
const failureOf = (error: unknown, fallback: string): Failure => ({
  message: error instanceof Error && error.message ? error.message : fallback,
  existingPersonId: existingContactId(error),
});

function FailureNotice({ failure, onOpenContact }: { failure: Failure; onOpenContact: (personId: string) => void }) {
  return (
    <div className={s.identityError} role="alert">
      <p>{failure.message}</p>
      {failure.existingPersonId && (
        <Button className={s.smallButton} onClick={() => onOpenContact(failure.existingPersonId!)}>
          Open that contact
        </Button>
      )}
    </div>
  );
}

/**
 * Add contact, or Edit contact for `person`: the owner's own name and photo
 * for them, their tag in this Studio, and their phone numbers and emails
 * (ADR 0029, ADR 0055).
 */
export function ContactDialog({
  person,
  actions,
  agentActions,
  appActions,
  editContact,
  linkAccount,
  onClose,
  onSaved,
  onOpenContact,
  kind,
  agentAccount,
  onAgentChanged,
  onDeleted,
}: {
  /** Edit this Contact; without one, add a new Contact. */
  person?: Contact;
  /** Adding needs these; editing without them keeps to name and photo. */
  actions?: ContactActions | undefined;
  agentActions?: AgentContactActions | undefined;
  appActions?: AppContactActions | undefined;
  editContact?: ((personId: string, changes: ContactChanges) => Promise<void>) | undefined;
  /** The owner links a Contact with no account to someone's account by hand (person.link). */
  linkAccount?: ((personId: string, account: AccountReference) => Promise<void>) | undefined;
  onClose: () => void;
  /**
   * After saving: the Contact saved, to reload and open. An Agent added from
   * Add contact passes `open: false`: it has no name or photo until it sets
   * itself up, so the dialog closes to the list instead of its empty page.
   */
  onSaved: (personId: string, options?: { open: boolean }) => void;
  onOpenContact: (personId: string) => void;
  /** Start as this kind of Contact. */
  kind?: "agent" | undefined;
  /** Editing the Owner's own Agent: its profile, for its Agent controls (ADR 0053, 31 October 2026). */
  agentAccount?: CloudActor | undefined;
  /** The Agent's status changed: reload it. */
  onAgentChanged?: (() => void) | undefined;
  /** After Delete contact: the Contact is gone, so its page is too. */
  onDeleted?: (() => void) | undefined;
}) {
  const [saving, setSaving] = useState(false),
    [failure, setFailure] = useState<Failure | null>(null),
    // A photo picked in the dialog, or null once removed; undefined keeps the saved one.
    [photo, setPhoto] = useState<string | null | undefined>(undefined),
    [preparing, setPreparing] = useState(false),
    [name, setName] = useState(person ? (person.nickname ?? person.name) : ""),
    // Their tag in this Studio, which the Owner sets like a nickname (ADR 0055).
    [tag, setTag] = useState(person?.tag ?? ""),
    // Adding: the phone numbers and emails typed so far, one field each.
    [drafts, setDrafts] = useState<Record<ContactIdentifierKind, string[]>>({ phone: [""], email: [""] });
  const upload = useRef<HTMLInputElement>(null);
  const [contactKind, setContactKind] = useState<"person" | "agent" | "app">(person?.kind ?? kind ?? "person");
  const isAgent = contactKind === "agent" && !person;
  const isApp = contactKind === "app";
  const app = useAppContact(appActions, person?.id, isApp);
  /** Where the agent runs (ADR 0056): the path whose prompt Add contact copies. */
  const [agentPath, setAgentPath] = useState<AgentSetupPathId | null>(null);
  /** The Agent made from Add contact for a Mac or Zo path, and its setup link. */
  /**
   * The Agent this dialog added and what was made for it last: its setup link ("link") or, for an
   * app that connects through OAuth, its pending connection ("oauth"). Each replaces the other.
   */
  const createdForInstinct = useRef(false);
  const [created, setCreated] = useState<
    (CreatedAgentContact & { link?: MadeSetupLink; mode?: "link" | "oauth" }) | null
  >(null);
  /** The prompt copied, and whether it reached the clipboard; shown until Done. */
  const [prompt, setPrompt] = useState<{ path: CopiedAgentSetupPathId; text: string; copied: boolean } | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  /** Add contact → Agent → Zo: Zo Feed runs the install (ticket 06); the Agent's Contact once it made one. */
  const [zo, setZo] = useState<{ contactId: string | null } | null>(null);
  const zoApi = agentActions?.zo;
  /** Editing a Zo Agent: Repair and Remove when Zo Feed installed it. */
  const [zoReads, setZoReads] = useState(0);
  const zoInstallation = useZoInstallationSection({
    api: zoApi,
    agentId: person ? agentAccount?.id : undefined,
    runtime: agentAccount?.agentRuntime,
    onChanged: onAgentChanged,
    onOpenContact,
    reads: zoReads,
  });
  /** Delete contact, for a person or an Agent; an App's posting is its own (ADR 0045). The Owner's own Zo Agent is removed from Zo first. */
  const deletion = useDeleteContact({
    target:
      person && person.kind !== "app" && !person.owner && onDeleted
        ? {
            personId: person.id,
            name: person.name,
            kind: person.kind === "agent" ? "agent" : "person",
            agentId: agentAccount?.id,
          }
        : undefined,
    zo: zoApi,
    archive: actions?.archive,
    onDeleted: () => onDeleted?.(),
    onZoChanged: () => {
      setZoReads((n) => n + 1);
      onAgentChanged?.();
    },
  });
  // A photo you chose for them, which you can remove.
  const hasChosenPhoto = photo === undefined ? person?.hasPhoto === true : photo !== null;
  // Any photo they show, yours or their own, so a photo never offers "Add photo".
  const shownPhoto = photo === undefined ? (person?.avatarUrl ?? null) : photo;
  const showsPhoto = cloudAvatarImageUrl(shownPhoto, person?.id) !== null;
  const choosePhoto = async (file: File) => {
    setFailure(null);
    if (!acceptsPhoto(file)) {
      setFailure({ message: PHOTO_TYPE_ERROR });
      return;
    }
    setPreparing(true);
    try {
      setPhoto(await squarePhoto(file));
    } catch {
      setFailure({ message: PHOTO_OPEN_ERROR });
    } finally {
      setPreparing(false);
    }
  };
  const save = async () => {
    const displayName = name.trim();
    if (isApp && !person) {
      if (app.createdId) onSaved(app.createdId);
      return;
    }
    if (isAgent || !displayName || saving || preparing) return;
    if (isAgent && displayName.length > 80) {
      setFailure({ message: "Use a name of 80 characters or fewer for your agent." });
      return;
    }
    setFailure(null);
    if (person) {
      if (!editContact) return;
      setSaving(true);
      try {
        if (isApp) await app.saveSpaces();
        const newTag = tag.trim().replace(/^@/u, "").toLowerCase();
        await editContact(person.id, {
          displayName,
          ...(photo !== undefined ? { photo } : {}),
          ...(person.tag && newTag && newTag !== person.tag ? { tag: newTag } : {}),
        });
        onSaved(person.id);
      } catch (error) {
        setFailure(failureOf(error, "Couldn’t save this contact. Try again."));
      } finally {
        setSaving(false);
      }
      return;
    }
    if (!actions) return;
    const identifiers: ContactIdentifierInput[] = [];
    for (const { kind } of KINDS) {
      for (const text of drafts[kind].filter((value) => value.trim())) {
        const identifier = contactIdentifier(kind, text);
        if (!identifier) {
          setFailure({ message: invalidIdentifierMessage(kind, text) });
          return;
        }
        if (
          !identifiers.some(
            (known) => known.kind === kind && known.value.toLowerCase() === identifier.value.toLowerCase(),
          )
        )
          identifiers.push(identifier);
      }
    }
    setSaving(true);
    try {
      onSaved(await actions.create({ displayName, ...(photo ? { photo } : {}), identifiers }));
    } catch (error) {
      setFailure(failureOf(error, "Couldn’t add this contact. Try again."));
    } finally {
      setSaving(false);
    }
  };
  /**
   * Add contact → Agent asks where the agent runs (ADR 0059) and copies that
   * path's one prompt. Every path adds the Agent Contact first, with its own
   * identity. The Mac paths make its single-use setup link (the Owner's
   * approval); the apps that connect through OAuth (Muse, ChatGPT dots, Other)
   * make its pending connection, so their consent connects them as this Agent.
   * The agent chooses its own name, image and role when it sets up. Zo copies
   * nothing: Zo Feed runs its install (Sign in to Zo).
   */
  const copyAgentInstructions = async () => {
    if (!agentPath || agentPath === "zo" || saving) return;
    const path = AGENT_SETUP_PATHS.find((item) => item.id === agentPath)!;
    setFailure(null);
    setSaving(true);
    try {
      let text: string;
      const instinct = path.id === "instinct";
      const prior = createdForInstinct.current === instinct ? created : null;
      if (path.connects === "link") {
        if (!agentActions?.setup) return;
        const agent =
          prior ??
          (await agentActions.create({
            instructions: "",
            deferPublication: true,
            ...(instinct ? { provider: "instinct" } : {}),
          }));
        if (!prior) {
          createdForInstinct.current = instinct;
          setCreated(agent);
        }
        // The link made last is reused only while it is still the Agent's one: a pending connection
        // made after it replaced it, so switching back makes a new link.
        let link: MadeSetupLink;
        try {
          link = prior?.mode === "link" && prior.link ? prior.link : await agentActions.setup(agent.id);
        } catch {
          setFailure({ message: "Couldn’t make the setup link. Try again." });
          return;
        }
        setCreated({ id: agent.id, contactId: agent.contactId, link, mode: "link" });
        text = agentSetupPrompt({ path: path.id as LinkedAgentSetupPathId, url: link.url, agentId: agent.id });
      } else {
        if (!agentActions?.connect) return;
        const agent = prior ?? (await agentActions.create({ instructions: "", deferPublication: true }));
        if (!prior) {
          createdForInstinct.current = instinct;
          setCreated(agent);
        }
        // Likewise a pending connection, which a link made after it replaced.
        try {
          if (prior?.mode !== "oauth") await agentActions.connect(agent.id);
        } catch {
          setFailure({ message: "Couldn’t start the connection. Try again." });
          return;
        }
        setCreated({ id: agent.id, contactId: agent.contactId, mode: "oauth" });
        text = agentSetupPrompt({
          path: path.id as HostedAgentSetupPathId,
          agentId: agent.id,
          ...(typeof location === "undefined" ? {} : { origin: location.origin }),
        });
      }
      let copied = true;
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        copied = false;
      }
      setPrompt({ path: agentPath, text, copied });
    } catch (error) {
      setFailure(failureOf(error, "Couldn’t add this agent. Try again."));
    } finally {
      setSaving(false);
    }
  };
  const giveTo = agentSetupHandoff;
  const pathChoice = (path: AgentSetupPath) => (
    <label key={path.id} className={s.settingsChoice}>
      <span className={s.agentPathLabel}>
        {path.icon ? (
          <Image
            src={`/agent-icons/${path.icon}.png`}
            alt=""
            width={32}
            height={32}
            unoptimized
            className={s.agentPathIcon}
          />
        ) : (
          <span className={`${s.agentPathIcon} ${s.agentPathFallback}`}>
            <Icon name="agent" size={20} />
          </span>
        )}
        <span>
          <strong>{path.label}</strong>
          <small>{path.detail}</small>
        </span>
      </span>
      <input
        type="radio"
        className={s.choiceRadio}
        name="agent-setup-path"
        value={path.id}
        checked={agentPath === path.id}
        onChange={() => {
          setAgentPath(path.id);
          setFailure(null);
        }}
      />
    </label>
  );
  const chosenPath = AGENT_SETUP_PATHS.find((path) => path.id === agentPath);
  const offersMacDownload = agentPath === "claude-code" || agentPath === "codex";
  // The Zo path runs Zo Feed's own install instead of copying a prompt.
  const runsZo = agentPath === "zo";
  return (
    <Dialog
      title={
        deletion.view
          ? "Delete contact"
          : zo
            ? "Connect a Zo agent"
            : prompt
              ? "Set up your Agent"
              : person
                ? "Edit contact"
                : "Add contact"
      }
      onClose={() => {
        if (zo) {
          if (zo.contactId) onSaved(zo.contactId, { open: false });
          else onClose();
          return;
        }
        if (deletion.busy) return;
        if (!saving && !app.busy) {
          if (app.createdId) onSaved(app.createdId);
          else if (created) onSaved(created.contactId, { open: false });
          else onClose();
        }
      }}
    >
      {deletion.view ? (
        deletion.view
      ) : zo && zoApi ? (
        <ZoAgentSetup
          api={zoApi}
          mode={{ kind: "install" }}
          onAgent={(contactId) => setZo({ contactId })}
          onOpenContact={(contactId) => onSaved(contactId)}
          onDone={(contactId) => {
            if (contactId) onSaved(contactId, { open: false });
            else setZo(null);
          }}
        />
      ) : prompt ? (
        <>
          <div className={s.field}>
            <p role="status">
              {prompt.copied ? "Setup instructions copied." : "Copy these setup instructions."} {giveTo(prompt.path)}{" "}
              The Agent will appear in Contacts once setup finishes.
            </p>
            <textarea
              className={s.input}
              rows={8}
              readOnly
              aria-label="Setup instructions"
              value={prompt.text}
              onFocus={(event) => event.currentTarget.select()}
            />
          </div>
          <div className={s.dialogFooter}>
            <Button
              onClick={() =>
                void navigator.clipboard
                  .writeText(prompt.text)
                  .then(() =>
                    setToasts([{ id: crypto.randomUUID(), tone: "plain", title: "Setup instructions copied" }]),
                  )
                  .catch(() =>
                    setToasts([
                      {
                        id: crypto.randomUUID(),
                        tone: "error",
                        title: "Couldn’t copy. Select the instructions and copy them instead.",
                      },
                    ]),
                  )
              }
            >
              Copy again
            </Button>
            <Button
              variant="primary"
              onClick={() => (created ? onSaved(created.contactId, { open: false }) : onClose())}
            >
              Done
            </Button>
          </div>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {/* What kind of contact, first: a person, an agent, or an app. */}
          {!person && (
            <div className={s.field}>
              <fieldset disabled={app.busy || !!app.createdId || saving} style={{ border: 0, padding: 0, margin: 0 }}>
                <Tabs
                  pills
                  label="Contact type"
                  items={[
                    { id: "person", label: "Person" },
                    ...(agentActions ? [{ id: "agent", label: "Agent" }] : []),
                    ...(appActions ? [{ id: "app", label: "App" }] : []),
                  ]}
                  value={contactKind}
                  onChange={(value) => {
                    setContactKind(value as typeof contactKind);
                    setFailure(null);
                  }}
                />
              </fieldset>
            </div>
          )}
          {!isAgent && (
            <>
              <div className={s.identityAvatar}>
                <IdentityBadge
                  value={showsPhoto ? shownPhoto : null}
                  name={name.trim() || person?.name || "New contact"}
                  seed={person?.id ?? "new-contact"}
                  size={72}
                  round
                />
                <div>
                  <button
                    type="button"
                    className={s.button}
                    disabled={preparing || app.busy || !!app.createdId}
                    onClick={() => upload.current?.click()}
                  >
                    {preparing ? "Preparing photo…" : showsPhoto ? "Change photo" : "Add photo"}
                  </button>
                  {hasChosenPhoto && (
                    <button
                      type="button"
                      className={s.button}
                      disabled={preparing || app.busy || !!app.createdId}
                      onClick={() => setPhoto(null)}
                    >
                      Remove photo
                    </button>
                  )}
                </div>
                <input
                  ref={upload}
                  type="file"
                  hidden
                  accept="image/png,image/jpeg,image/webp,image/heic,image/heif,.heic,.heif"
                  aria-label="Upload photo"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void choosePhoto(file);
                    event.target.value = "";
                  }}
                />
              </div>
              <label className={s.field}>
                Name
                <input
                  className={s.input}
                  name="name"
                  disabled={app.busy || !!app.createdId}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={isAgent ? 80 : isApp && !person ? 100 : 200}
                  required
                  autoFocus={!person}
                  placeholder="What you call them"
                />
              </label>
              {person?.tag && (
                <label className={s.field}>
                  Tag
                  <div className={s.handleInput}>
                    <span aria-hidden="true">@</span>
                    <input
                      className={s.input}
                      name="tag"
                      required
                      {...TAG_FIELD}
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      disabled={app.busy}
                      value={tag}
                      onChange={(e) => setTag(e.target.value)}
                    />
                  </div>
                  <small className={s.muted}>Unique in this Studio. Their old tag keeps working here.</small>
                </label>
              )}
            </>
          )}
          {isAgent && (
            <div className={s.field}>
              <p className={s.muted}>
                An Agent has its own identity: people tag it and message it, and it answers as itself. To use an AI app
                as yourself, add it in Connections instead.
              </p>
              <fieldset className={s.settingsChoices} style={{ padding: 0 }} disabled={saving}>
                <legend className={s.settingsGroupTitle}>Where does your agent run?</legend>
                <div role="radiogroup" aria-label="Where does your agent run?">
                  <p className={s.settingsGroupTitle}>{SUPPORTED_AGENTS_HEADING}</p>
                  {AGENT_SETUP_PATHS.filter((path) => path.supported).map(pathChoice)}
                  {AGENT_SETUP_PATHS.filter((path) => !path.supported).map(pathChoice)}
                </div>
              </fieldset>
              {runsZo ? (
                <>
                  <p className={s.muted}>
                    Sign in to Zo, pick one of your Zo agents and name it. Zo Feed connects it, and it says hello in
                    your Chat.
                  </p>
                  <div className={s.profileControls}>
                    <Button
                      variant="primary"
                      disabled={!zoApi}
                      onClick={() => {
                        setFailure(null);
                        setZo({ contactId: null });
                      }}
                    >
                      Sign in to Zo
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  {/* Claude Code or Codex on a Mac: Zo Feed for Mac adds it in one click, so the download comes first (ADR 0065). */}
                  {offersMacDownload && (
                    <>
                      <p className={s.muted}>{MAC_AGENT_DOWNLOAD.note}</p>
                      <div className={s.profileControls}>
                        <a className={`${s.button} ${s.primary}`} href={PRONTO_MAC_DOWNLOAD_LINK}>
                          {MAC_AGENT_DOWNLOAD.label} <Icon name="external" size={14} />
                        </a>
                      </div>
                    </>
                  )}
                  <p className={s.muted}>
                    {offersMacDownload
                      ? MAC_AGENT_DOWNLOAD.otherMachines
                      : "Copy the setup instructions and give them to your agent. It sets itself up and chooses its name, photo and what it does."}
                  </p>
                  <div className={s.profileControls}>
                    <Button
                      variant={offersMacDownload ? "outline" : "primary"}
                      disabled={
                        saving ||
                        !chosenPath ||
                        !(chosenPath.connects === "link" ? agentActions?.setup : agentActions?.connect)
                      }
                      onClick={() => void copyAgentInstructions()}
                    >
                      {saving ? "Copying…" : "Copy setup instructions"}
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}
          {isApp && appActions && (
            <AppContactFields app={app} name={name} photo={shownPhoto} adding={!person} onSaved={onSaved} />
          )}
          {person && !isApp && actions && (
            <ContactInfoFields personId={person.id} actions={actions} onOpenContact={onOpenContact} />
          )}
          {!person &&
            !isAgent &&
            !isApp &&
            actions &&
            KINDS.map(({ kind, label, add, placeholder, type }) => (
              <fieldset className={s.field} key={kind}>
                <legend className={s.contactInfoLegend}>{label}</legend>
                {drafts[kind].map((value, index) => (
                  <div className={s.contactInfoRow} key={index}>
                    <input
                      className={s.input}
                      type={type}
                      aria-label={kind === "phone" ? `Phone number ${index + 1}` : `Email ${index + 1}`}
                      value={value}
                      placeholder={placeholder}
                      autoComplete="off"
                      onChange={(e) =>
                        setDrafts((all) => ({
                          ...all,
                          [kind]: all[kind].map((item, at) => (at === index ? e.target.value : item)),
                        }))
                      }
                    />
                    {drafts[kind].length > 1 && (
                      <Button
                        className={s.smallButton}
                        aria-label={`Remove ${kind === "phone" ? "phone number" : "email"} ${index + 1}`}
                        onClick={() =>
                          setDrafts((all) => ({ ...all, [kind]: all[kind].filter((_, at) => at !== index) }))
                        }
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                ))}
                <Button
                  className={s.smallButton}
                  disabled={drafts[kind].length >= 10}
                  onClick={() => setDrafts((all) => ({ ...all, [kind]: [...all[kind], ""] }))}
                >
                  {add}
                </Button>
                {kind === "phone" && <small className={s.muted}>{PHONE_HINT}</small>}
              </fieldset>
            ))}
          <p className={`${s.field} ${s.muted}`}>
            {person
              ? "Your name and photo for them show in your Studio, in place of their own. Their account and access stay the same."
              : isApp
                ? "This App can create Posts only in the Spaces you choose. Give the copied instructions to a coding agent working on your app."
                : isAgent
                  ? "Adding this contact shares nothing. Choose its access in a space’s Permissions."
                  : "Only you see what you add here. People you add by email or phone can sign in to Zo Feed after verifying their account. Saving a Contact does not share a Space; choose what they can see from a Space’s Permissions."}
          </p>
          {person && agentAccount && agentActions?.setup && (
            <AgentAccount
              key={agentAccount.credential ? "set-up" : "not-set-up"}
              name={agentAccount.name}
              runtime={agentAccount.agentRuntime}
              credential={agentAccount.credential}
              lastConnectedAt={agentAccount.lastConnectedAt}
              connectedNow={agentAccount.connectedNow}
              setupLink={agentAccount.setupLink}
              setup={() => agentActions.setup!(agentAccount.id)}
              cancel={agentActions.cancel && (() => agentActions.cancel!(agentAccount.id))}
              update={agentActions.update && (() => agentActions.update!(agentAccount.id))}
              revoke={agentActions.revoke && (() => agentActions.revoke!(agentAccount.id))}
              setupInstead={zoInstallation}
              onChanged={onAgentChanged}
              onToast={(title, tone) =>
                setToasts((items) => [...items, { id: crypto.randomUUID(), title, tone: tone ?? "plain" }])
              }
            />
          )}
          {/* Where it runs: its model and access, when a Device Zo Feed manages runs it (ADR 0065). */}
          {person && agentAccount?.credential && agentActions?.device && (
            <ContactDeviceSettings actions={agentActions.device} agentId={agentAccount.id} />
          )}
          {failure && <FailureNotice failure={failure} onOpenContact={onOpenContact} />}
          {(!isApp || person || app.createdId) && !isAgent && (
            <div className={s.dialogFooter}>
              {deletion.button ?? <span />}
              <Button variant="primary" disabled={saving || preparing || app.busy || !name.trim()} type="submit">
                {saving ? "Saving…" : isApp && !person && app.createdId ? "Done" : person ? "Save" : "Add contact"}
              </Button>
            </div>
          )}
        </form>
      )}
      {/* Their account links when they sign in; by hand only while it hasn't (ADR 0029). Outside the form: its own dialog has a form. */}
      {person && linkAccount && (
        <div className={s.contactLinkSection}>
          <LinkAccountButton person={person} link={linkAccount} onLinked={() => onSaved(person.id)} />
        </div>
      )}
      <ToastStack toasts={toasts} onDismiss={(id) => setToasts((items) => items.filter((item) => item.id !== id))} />
    </Dialog>
  );
}

/**
 * An existing Contact's phone numbers and emails. Each add or remove saves
 * as it is made, one `person.identifier.*` call at a time.
 */
function ContactInfoFields({
  personId,
  actions,
  onOpenContact,
}: {
  personId: string;
  actions: ContactActions;
  onOpenContact: (personId: string) => void;
  /** Start as this kind of Contact. */
  kind?: "agent" | undefined;
}) {
  const [listed, setListed] = useState<{ personId: string; items: ContactIdentifier[] } | null>(null);
  const [version, setVersion] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [typed, setTyped] = useState<Record<ContactIdentifierKind, string>>({ phone: "", email: "" });
  useEffect(() => {
    let current = true;
    actions
      .identifiers(personId)
      .then((items) => {
        if (current) {
          setListed({ personId, items });
          setLoadError(false);
        }
      })
      .catch(() => {
        if (current) setLoadError(true);
      });
    return () => {
      current = false;
    };
  }, [actions, personId, version]);
  const items = listed?.personId === personId ? listed.items : null;
  // Set at once, so Enter pressed again before the next render can't add the same one twice.
  const saving = useRef(false);
  const run = async (work: () => Promise<void>, fallback: string) => {
    // A repeat while one saves is the same change, already on its way; Add and Remove show it's saving.
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await work();
      setVersion((n) => n + 1);
    } catch (error) {
      setFailure(failureOf(error, fallback));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  const add = (kind: ContactIdentifierKind) => {
    const text = typed[kind];
    if (!text.trim()) return;
    const identifier = contactIdentifier(kind, text);
    if (!identifier) {
      setFailure({ message: invalidIdentifierMessage(kind, text) });
      return;
    }
    void run(
      async () => {
        await actions.assign(personId, identifier);
        setTyped((all) => ({ ...all, [kind]: "" }));
      },
      `Couldn’t add this ${kind === "phone" ? "phone number" : "email"}. Try again.`,
    );
  };
  return (
    <section aria-label="Phone numbers and emails" className={s.contactInfo}>
      {loadError && !items && (
        <p className={`${s.field} ${s.muted}`} role="alert">
          Couldn’t load their phone numbers and emails.{" "}
          <button type="button" className={s.smallButton} onClick={() => setVersion((n) => n + 1)}>
            Try again
          </button>
        </p>
      )}
      {KINDS.map(({ kind, label, add: addLabel, placeholder, type }) => {
        const mine = items?.filter((item) => item.kind === kind) ?? [];
        return (
          <div className={s.field} key={kind}>
            <strong className={s.contactInfoLegend}>{label}</strong>
            {items === null && !loadError && <small className={s.muted}>Loading…</small>}
            {items !== null && mine.length === 0 && <small className={s.muted}>None yet.</small>}
            <ul className={s.contactEditList}>
              {mine.map((item) => (
                <li className={s.contactInfoRow} key={item.id}>
                  <span>{item.maskedValue}</span>
                  {item.source === "owner_managed" ? (
                    <Button
                      className={s.smallButton}
                      disabled={busy}
                      aria-label={`Remove ${item.maskedValue}`}
                      onClick={() =>
                        void run(() => actions.remove(personId, item.id), "Couldn’t remove this. Try again.")
                      }
                    >
                      Remove
                    </Button>
                  ) : (
                    <small className={s.muted}>From a conversation</small>
                  )}
                </li>
              ))}
            </ul>
            <div className={s.contactInfoRow}>
              <input
                className={s.input}
                type={type}
                aria-label={addLabel}
                placeholder={placeholder}
                value={typed[kind]}
                autoComplete="off"
                onChange={(e) => setTyped((all) => ({ ...all, [kind]: e.target.value }))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    add(kind);
                  }
                }}
              />
              <Button className={s.smallButton} disabled={busy || !typed[kind].trim()} onClick={() => add(kind)}>
                Add
              </Button>
            </div>
          </div>
        );
      })}
      <p className={`${s.field} ${s.muted}`}>Phone numbers and emails save as you add or remove them.</p>
      {failure && <FailureNotice failure={failure} onOpenContact={onOpenContact} />}
    </section>
  );
}
