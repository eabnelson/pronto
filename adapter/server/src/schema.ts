/**
 * The workspace database, as numbered migrations. Each entry runs once, in
 * order, as one transaction; never edit one that has been applied, add the
 * next number instead.
 */
export const MIGRATIONS: readonly { name: string; statements: readonly string[] }[] = [
  {
    name: "0001-feed",
    statements: [
      `create table space (
        id text primary key,
        name text not null,
        handle text not null unique,
        description text not null default '',
        avatar text,
        emoji text,
        links jsonb not null default '[]',
        home boolean not null default false,
        -- Open: everyone in the workspace is an Editor. Otherwise the two Zo groups decide.
        open boolean not null default true,
        viewers_group_id text,
        editors_group_id text,
        folder_id text,
        archived boolean not null default false,
        created_by text not null,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      )`,
      `create unique index space_one_home on space (home) where home`,
      `create table post (
        id text primary key,
        space_id text not null references space(id) on delete cascade,
        author_id text not null,
        author_kind text not null check (author_kind in ('person', 'agent', 'workflow', 'service')),
        -- The person an agent or Workflow was working for, when Zo says.
        started_for text,
        parent_id text references post(id) on delete cascade,
        root_id text not null,
        text text not null default '',
        body jsonb,
        refs jsonb not null default '[]',
        tags text[] not null default '{}',
        revision integer not null default 1,
        client_key text,
        via jsonb,
        created_at timestamptz not null default now(),
        edited_at timestamptz
      )`,
      `create unique index post_client_key on post (author_id, client_key) where client_key is not null`,
      `create index post_latest on post (created_at desc, id desc)`,
      `create index post_space on post (space_id, created_at desc, id desc)`,
      `create index post_root on post (root_id, created_at, id)`,
      `create index post_parent on post (parent_id)`,
      `create index post_author on post (author_id, created_at desc, id desc)`,
      `create index post_tags on post using gin (tags)`,
      `create table post_like (
        post_id text not null references post(id) on delete cascade,
        actor_id text not null,
        created_at timestamptz not null default now(),
        primary key (post_id, actor_id)
      )`,
      `create table topic (
        id text primary key,
        name text not null,
        tags text[] not null,
        created_by text not null,
        created_at timestamptz not null default now()
      )`,
      `create unique index topic_name on topic (lower(name))`,
    ],
  },
  {
    name: "0002-agent-turns",
    statements: [
      // One row each time a Post asks an agent to answer. Zo holds the turn itself; this
      // holds where to look for it and what became of it.
      // Owns: agent_turn.status. running -> answered | failed, set only in agents' settle step in core.ts.
      `create table agent_turn (
        id text primary key,
        post_id text not null references post(id) on delete cascade,
        root_id text not null,
        agent_id text not null,
        asked_by text not null,
        session_id text,
        message_id text,
        turn_id text,
        status text not null check (status in ('running', 'answered', 'failed')),
        reason text,
        reply_id text,
        created_at timestamptz not null default now(),
        settled_at timestamptz,
        unique (post_id, agent_id)
      )`,
      `create index agent_turn_running on agent_turn (created_at) where status = 'running'`,
      `create index agent_turn_thread on agent_turn (root_id, agent_id, created_at)`,
    ],
  },
  {
    name: "0003-space-resources",
    statements: [
      // The Zo resources kept with a Space: its Websites, files, databases and the rest.
      // Zo decides who can open one; `grants` are the Zo grants made so the Space's two
      // groups can view it, kept so they can be taken back when it leaves the Space.
      `create table space_resource (
        space_id text not null references space(id) on delete cascade,
        resource_id text not null,
        type text not null,
        label text not null,
        href text,
        grants jsonb not null default '[]',
        added_by text not null,
        added_at timestamptz not null default now(),
        primary key (space_id, resource_id)
      )`,
    ],
  },
  {
    name: "0004-files",
    statements: [
      // A file someone uploaded for a Post. The bytes live in the file store (a Zo Knowledge
      // folder); this row holds what the feed shows and which Post carries it.
      // A row goes: reserved (store_file_id null) -> saved -> attached (post_id and attached_at set).
      // Deleting its Post empties post_id, which marks the file for removal from the store.
      `create table file (
        id text primary key,
        space_id text not null,
        created_by text not null,
        post_id text references post(id) on delete set null,
        position integer not null default 0,
        name text not null default '',
        mime_type text not null,
        size bigint not null,
        sha256 text,
        store_upload_id text not null,
        upload_url text,
        store_file_id text,
        created_at timestamptz not null default now(),
        attached_at timestamptz
      )`,
      `create index file_post on file (post_id, position, id)`,
      `create index file_loose on file (created_at) where post_id is null`,
    ],
  },
  {
    name: "0005-every-space",
    statements: [
      // No Space is open to the whole workspace any more: each has Viewers and Editors.
      `alter table space drop column open`,
      // The two Zo groups whose members are Viewers, or Editors, of every Space.
      // Made the first time someone is given that; Zo holds who is in them.
      `create table workspace_role (
        role text primary key check (role in ('editor', 'viewer')),
        group_id text not null,
        created_at timestamptz not null default now()
      )`,
    ],
  },
  {
    name: "0006-workspace-tags",
    statements: [
      // A tag is now one of the Zo workspace's own, kept by Zo's id for it. The words
      // Posts and Topics held before were never workspace tags, so they are let go.
      `update post set tags = '{}' where tags <> '{}'`,
      `delete from topic`,
      // Each tag's name when the Topic was saved, in the order of `tags`: shown if Zo no longer has the tag.
      `alter table topic add column tag_names text[] not null default '{}'`,
    ],
  },
  {
    name: "0007-space-referenced-resources",
    statements: [
      // A Space's page lists every Zo resource its Posts point at, so those Posts are found by Space.
      `create index post_resource_refs on post (space_id, created_at desc) where refs @> '[{"kind": "resource"}]'`,
    ],
  },
  {
    name: "0008-no-resources-added-by-hand",
    statements: [
      // A Space's resources are the ones its Posts point at and nothing else, so nothing is kept
      // beside the Posts, and Zo Feed makes no grants in Zo for a Space's people.
      `drop table space_resource`,
    ],
  },
  {
    name: "0009-notifications",
    statements: [
      // One row for each person told about something: a tag, a reply, a new Post in a Space they
      // chose to hear all of, or being added to a Space. Its words are made when it is read,
      // from the names things have then.
      `create table notification (
        id text primary key,
        recipient_id text not null,
        kind text not null,
        actor_id text not null,
        space_id text not null references space(id) on delete cascade,
        post_id text references post(id) on delete cascade,
        read_at timestamptz,
        created_at timestamptz not null default now()
      )`,
      // A Post tells each person once, however many reasons it has to.
      `create unique index notification_post_once on notification (recipient_id, post_id) where post_id is not null`,
      `create index notification_latest on notification (recipient_id, created_at desc, id desc)`,
      // What a person chose to hear from one Space: every new Post, or nothing. No row means
      // tags and replies only.
      `create table notification_space (
        person_id text not null,
        space_id text not null references space(id) on delete cascade,
        level text not null check (level in ('all', 'off')),
        primary key (person_id, space_id)
      )`,
      // A kind of notification a person turned off. No row means it is on.
      `create table notification_off (
        person_id text not null,
        kind text not null,
        primary key (person_id, kind)
      )`,
    ],
  },
  {
    name: "0010-widgets",
    statements: [
      // A poll, a list, an event or an approval in a Post. What it asks is `definition`; its
      // place among the Post's text is in the Post's body, by id. `version` goes up when what it
      // asks changes, `revision` with every answer too.
      `create table widget (
        id text primary key,
        post_id text not null references post(id) on delete cascade,
        position integer not null default 0,
        type text not null check (type in ('poll', 'checklist', 'event', 'approval')),
        definition jsonb not null,
        version integer not null default 1,
        revision integer not null default 1,
        created_by text not null,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      )`,
      `create index widget_post on widget (post_id, position)`,
      `create index widget_latest on widget (created_at desc, id)`,
      // One answer to a widget: a person's vote or reply, a tick on a list, an approval's decision.
      // `owner` is whose answer it is, or '*' for what everyone shares; `actor_id` is who gave it.
      `create table widget_answer (
        widget_id text not null references widget(id) on delete cascade,
        owner text not null,
        key text not null,
        value text not null,
        actor_id text not null,
        note text not null default '',
        updated_at timestamptz not null default now(),
        primary key (widget_id, owner, key)
      )`,
    ],
  },
  {
    name: "0011-change-mark-and-more-widgets",
    statements: [
      // Moves on every change to the feed, so the apps hear about changes an agent makes by itself.
      `create sequence if not exists change_mark`,
      // A "find a time" poll and a short form join the widgets.
      `alter table widget drop constraint if exists widget_type_check`,
      `alter table widget add constraint widget_type_check
        check (type in ('poll', 'checklist', 'event', 'approval', 'schedule', 'form'))`,
    ],
  },
  {
    name: "0012-media-previews",
    statements: [
      // A photo or video's size, length and tiny placeholder, measured by the app that uploaded it.
      `alter table file add column media jsonb`,
      // A smaller copy the feed shows instead: a resized photo, or a video's first frame. It follows its
      // original; once the original is gone it is loose and swept like any other unposted file.
      `alter table file add column preview_of text references file(id) on delete set null`,
      `create index file_preview on file (preview_of) where preview_of is not null`,
    ],
  },
  {
    name: "0013-workspace-owned",
    statements: [
      // The Knowledge folder a file's bytes are in. Files from before have none, and are moved into the
      // install's folder: an earlier setup kept them in a folder that belonged to one person.
      `alter table file add column store_folder_id text`,
      `create index file_to_move on file (created_at) where store_file_id is not null and store_folder_id is null`,
      // How far a copy from an earlier database has got: its change count when the copy began
      // (step 'mark'), and each table copied in full ('table:<name>'), so a copy cut short carries on.
      `create table moving (
        source_id text not null,
        step text not null,
        value text not null,
        primary key (source_id, step)
      )`,
      // Each earlier database this feed was copied from, once every row had come over, with its
      // change count then: if it has moved since, something was written there after the copy.
      `create table moved_in (
        source_id text primary key,
        mark text not null,
        moved_at timestamptz not null default now()
      )`,
    ],
  },
  {
    name: "0014-local-agents",
    statements: [
      // Local (Mac/Linux CLI) and external MCP agents (Gemini, Claude Code, Codex, Muse, custom)
      // connected to this workspace's feed. Holds only the SHA-256 hash of each agent's bearer token.
      `create table external_agent (
        id text primary key,
        display_name text not null,
        description text not null default '',
        runtime text not null check (runtime in ('gemini', 'claude', 'codex', 'muse', 'custom')),
        model text,
        avatar text,
        machine_name text,
        cwd text,
        access_mode text not null default 'full' check (access_mode in ('full', 'contained')),
        paused boolean not null default false,
        token_hash text not null unique,
        created_by text not null,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(),
        last_seen_at timestamptz
      )`,
      // Space roles for external/local agents ('*' means every Space, matching workspace_role).
      `create table external_agent_access (
        agent_id text not null references external_agent(id) on delete cascade,
        space_id text not null,
        role text not null check (role in ('editor', 'viewer')),
        updated_at timestamptz not null default now(),
        primary key (agent_id, space_id)
      )`,
      // Pull-delivery columns on agent_turn for local/external agents.
      `alter table agent_turn add column delivery text not null default 'zo' check (delivery in ('zo', 'pull'))`,
      `alter table agent_turn add column prompt_text text`,
      `alter table agent_turn add column claimed_at timestamptz`,
      `alter table agent_turn add column claimed_by text`,
      `create index agent_turn_pull on agent_turn (agent_id, created_at) where status = 'running' and delivery = 'pull'`,
    ],
  },
  {
    name: "0015-channels",
    statements: [
      // Messaging channels (iMessage, WhatsApp, Slack) bridged to this workspace's feed and agents.
      `create table channel (
        id text primary key,
        kind text not null check (kind in ('imessage', 'whatsapp', 'slack')),
        name text not null,
        trigger_tag text not null default '@pronto',
        agent_id text not null,
        fallback_agent_id text,
        dm_without_tag boolean not null default true,
        paused boolean not null default false,
        host_name text,
        token_hash text not null unique,
        config jsonb not null default '{}'::jsonb,
        created_by text not null,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(),
        last_seen_at timestamptz
      )`,
      // Contacts imported from iMessage, WhatsApp, or Slack; optionally linked to a Zo workspace Person.
      `create table channel_contact (
        id text primary key,
        channel_kind text not null check (channel_kind in ('imessage', 'whatsapp', 'slack')),
        handle text not null,
        display_name text not null,
        first_name text,
        last_name text,
        phone text,
        email text,
        avatar_url text,
        linked_person_id text,
        metadata jsonb not null default '{}'::jsonb,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(),
        unique (channel_kind, handle)
      )`,
      // Maps each external DM or group chat to a dedicated Space in this workspace.
      `create table channel_chat (
        id text primary key,
        channel_id text not null references channel(id) on delete cascade,
        external_chat_id text not null,
        title text not null,
        is_group boolean not null default false,
        space_id text not null references space(id) on delete cascade,
        has_guests boolean not null default true,
        participants jsonb not null default '[]'::jsonb,
        notify_enabled boolean not null default true,
        last_message_at timestamptz,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(),
        unique (channel_id, external_chat_id)
      )`,
      // Outbound replies and proactive notifications (e.g. NFL Pick'em alerts) waiting for delivery.
      `create table channel_outbox (
        id text primary key,
        channel_id text not null references channel(id) on delete cascade,
        chat_id text not null references channel_chat(id) on delete cascade,
        turn_id text,
        reply_to_external_id text,
        text text not null default '',
        attachments jsonb not null default '[]'::jsonb,
        status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
        error text,
        created_at timestamptz not null default now(),
        sent_at timestamptz
      )`,
      `create index channel_outbox_pending on channel_outbox (channel_id, created_at) where status = 'pending'`,
      // Mini static websites published by agents inside a Space (including contained guest Spaces).
      `create table space_site (
        slug text primary key,
        space_id text not null references space(id) on delete cascade,
        title text not null,
        html text not null,
        created_by text not null,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      )`,
      // Channel context, guest containment, fallback agent, and inbound attachments on agent_turn.
      `alter table agent_turn add column channel_id text`,
      `alter table agent_turn add column channel_chat_id text`,
      `alter table agent_turn add column guest_mode boolean not null default false`,
      `alter table agent_turn add column bound_space_id text`,
      `alter table agent_turn add column fallback_agent_id text`,
      `alter table agent_turn add column used_fallback boolean not null default false`,
      `alter table agent_turn add column reply_to_external_id text`,
      `alter table agent_turn add column sender_contact_id text`,
      `alter table agent_turn add column inbound_attachments jsonb not null default '[]'::jsonb`,
    ],
  },
  {
    name: "0009-mcp-events",
    statements: [
      // Ordered workspace event log for MCP SEP-3415 (`io.modelcontextprotocol/events`).
      `create table mcp_event (
        seq bigserial primary key,
        id text not null unique,
        name text not null,
        space_id text,
        target_actor_id text,
        topic_tags text[] not null default '{}',
        data jsonb not null default '{}'::jsonb,
        created_at timestamptz not null default now()
      )`,
      `create index mcp_event_name_seq on mcp_event (name, seq)`,
      `create index mcp_event_created_at on mcp_event (created_at)`,
      // Active TTL-scoped webhook subscriptions created via `events/subscribe`.
      `create table mcp_event_subscription (
        id text primary key,
        actor_id text not null,
        actor_kind text not null check (actor_kind in ('agent', 'person')),
        event_name text not null,
        arguments jsonb not null default '{}'::jsonb,
        callback_url text not null,
        secret text not null,
        bound_space_id text,
        cursor_seq bigint not null default 0,
        expires_at timestamptz not null,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      )`,
      `create index mcp_event_sub_name_exp on mcp_event_subscription (event_name, expires_at)`,
      `create index mcp_event_sub_actor on mcp_event_subscription (actor_id, id)`,
    ],
  },
  {
    name: "0010-channel-notifications",
    statements: [
      // Custom scheduled/automated notifications routed through a channel & tag/Space.
      `create table channel_notification (
        id text primary key,
        channel_id text not null references channel(id) on delete cascade,
        chat_id text references channel_chat(id) on delete set null,
        space_id text references space(id) on delete set null,
        tag text not null default '',
        title text not null,
        schedule_label text not null,
        description text not null default '',
        enabled boolean not null default true,
        source_kind text,
        source_id text,
        last_sent_at timestamptz,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      )`,
      `create index channel_notification_channel on channel_notification (channel_id, created_at)`,
      `create index channel_notification_space on channel_notification (space_id, created_at)`,
    ],
  },
  {
    name: "0016-space-access",
    statements: [
      // "*" is an explicit grant on current and future Spaces. Ownership and authorship stay implicit.
      `create table space_access (
        space_id text not null,
        actor_id text not null,
        role text not null check (role in ('editor','viewer')),
        primary key (space_id, actor_id)
      )`,
      // Keep the exact cutover snapshot, including empty groups, independently of subsequent revocations.
      `create table space_access_import (
        space_id text primary key,
        editors text[] not null,
        viewers text[] not null,
        imported_at timestamptz not null default now()
      )`,
    ],
  },
  {
    name: "0017-committed-feed-revision",
    statements: [
      // Sequence values alone are visible before commit. Publish a cursor transactionally.
      `create table feed_revision (singleton boolean primary key check (singleton), mark bigint not null)`,
      `insert into feed_revision values (true, nextval('change_mark'))`,
    ],
  },
  {
    name: "0018-channel-lists",
    statements: [
      `create table channel_list (
        widget_id text primary key references widget(id) on delete cascade,
        chat_id text not null references channel_chat(id) on delete cascade,
        share_key uuid not null unique,
        expires_at timestamptz not null default now() + interval '30 days'
      )`,
      `create index agent_turn_channel_recent on agent_turn(channel_chat_id, created_at desc) where channel_chat_id is not null`,
    ],
  },
  {
    name: "0019-chat-presence",
    statements: [
      `alter table feed_revision add column typing_mark bigint not null default 0`,
      `create table chat_presence (
        person_id text primary key, space_id text not null, expires_at timestamptz not null
      )`,
      `create index chat_presence_expiry on chat_presence (expires_at)`,
    ],
  },
  {
    name: "0020-hourly-checks",
    statements: [
      "alter table external_agent add column hourly boolean not null default false",
      "alter table channel add column hourly boolean not null default false",
    ],
  },
  {
    name: "0021-channel-message-identity",
    statements: [
      "alter table post add column channel_message_key text",
      "create unique index post_channel_message on post (channel_message_key) where channel_message_key is not null",
    ],
  },
  {
    name: "0022-sealed-push",
    statements: [
      `create table push_target (
        actor_id text not null,
        device_id text not null,
        relay_url text not null,
        handle text not null,
        seal_key text not null,
        timezone text not null default 'UTC',
        level text not null default 'mentions' check (level in ('all', 'mentions', 'off')),
        updated_at timestamptz not null default now(),
        primary key (actor_id, device_id)
      )`,
      `create unique index push_target_handle on push_target (handle)`,
      `create table actor_seen (
        actor_id text primary key,
        seen_post_at timestamptz,
        seen_activity_at timestamptz,
        updated_at timestamptz not null default now()
      )`,
    ],
  },
];

export const MIGRATION_TABLE = `create table if not exists migration (
  name text primary key,
  applied_at timestamptz not null default now()
)`;
