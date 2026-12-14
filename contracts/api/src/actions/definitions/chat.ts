import { cloudActionSchemas } from "../../studio";
import { defineAppActions } from "./define";

/** Chat with one Contact (ADR 0029). */
export const CHAT_ACTIONS = defineAppActions({
  "chat.list": {
    description:
      "List the authenticated participant's private Chats and their members. Each member identity distinguishes a person from an Agent. A Person sees their own Chats, one per Contact. A Person can request view unread for just the total unread Message count. An enrolled Agent Contact sees only its existing permitted conversations, with opaque chat IDs, conversationId, counterpart and destination, plus, in its Owner's own Studio, its Chat with its Owner before it starts (conversationId null); jobs have no Chat access. In the Agent view, limit and after paginate conversations and nextCursor continues them. Keep IDs from the same participant view; do not construct them.",
    input: cloudActionSchemas["chat.list"],
    resource: { kind: "studio", locator: "studio" },
    effect: "read",
    approval: "never",
    idempotency: "none",
    audit: "standard",
    // Participant checks in the Chat handler retain its private audience.
    spaceAccess: "view",
  },
  "chat.read": {
    description:
      "Read private Messages by chatId from your own chat.list result. Each Message identifies its author by the same member ID as chat.list. A Message's body lists its parts in order, and one that quotes another carries replyTo with the quoted id, author and a preview. editedAt is set once its author changed it, unsent is true once they took it back (it then has no content), and reactions lists each emoji with the members who reacted. A Person may also use contactId. A Person's read also returns typing: the member IDs of the Chat's other members who are typing now, which is the Chat's Agent while it holds the lease on one of their messages. For continuous history, pass history: {} and follow previousCursor with history.before for earlier Messages. Reading a history page marks the incoming Messages on that page read. An enrolled Agent reads only conversations it participates in. In the Agent view, limit and after paginate oldest-first messages; nextCursor continues them. To page by Message number, start with after set to the string 0 and pass each returned nextCursor. Agent reads do not mark the Person's Chat read. Top-level limit and after apply only to the Agent participant view.",
    input: cloudActionSchemas["chat.read"],
    resource: { kind: "studio", locator: "studio" },
    effect: "read",
    approval: "never",
    idempotency: "none",
    audit: "standard",
    // Participant checks in the Chat handler retain its private audience.
    spaceAccess: "view",
  },
  "chat.send": {
    description:
      "Send a private Message as the authenticated participant. A Person uses chatId or contactId; a message to an Agent is its Mention of kind message, announced on its connection and answered in that Chat with agent.mention.reply. An enrolled Agent must use a chatId from its own participant view and can continue only an existing permitted conversation; the one Chat it may start is with its own Owner, by that Chat's chatId from chat.list, as the hello after connecting. It cannot start a Chat with anyone else or impersonate its Owner. Answer a message with agent.mention.reply, not this action. Pass afterMessageId, the newest Message you read, to send only if nothing newer has landed in the Chat; newer_message means read it again. Pass text, or body for ordered parts: text, links, photos, videos and files, never Widgets. A file sent to an Agent must be in the Chat's Space. Upload a new file for the message with forMessage in artifact.upload.prepare, so unsending the message deletes it. A file sent to a person must be kept in your Home; send an Artifact kept in another Space in references, which the person sees only if they already have access to it. references to a person are Posts and Artifacts. replyToId quotes a Message in the same Chat. Keep the same clientId when retrying an identical Agent Message. Unsent text stays in the composer; there is no draft step. An Agent answering a message may also post wherever its sender can edit, when that helps.",
    input: cloudActionSchemas["chat.send"],
    resource: { kind: "studio", locator: "studio" },
    effect: "write",
    approval: "never",
    idempotency: "required",
    audit: "standard",
    spaceAccess: "edit",
  },
  "chat.message.edit": {
    description:
      "Edit a Message you sent, by its id from chat.read. Only its author can. Pass text to replace its words and keep its files and references, or body for its ordered parts: text, links, photos, videos and files, never Widgets, with the same file rules as chat.send. An edit that changes nothing is refused, and so is one that leaves the Message empty: unsend it instead. Readers see Edited beside the time. Editing a message to an Agent does not ask it again; it reads the current text when it opens the Mention. An unsent Message can't be edited. An enrolled Agent edits its own Messages with its own credential.",
    input: cloudActionSchemas["chat.message.edit"],
    resource: { kind: "studio", locator: "studio" },
    effect: "write",
    approval: "never",
    idempotency: "required",
    audit: "standard",
    spaceAccess: "edit",
  },
  "chat.message.unsend": {
    description:
      "Unsend a Message you sent, by its id from chat.read. Only its author can. Its text, parts, quote and reactions are removed for every reader, files uploaded for it (artifact.upload.prepare with forMessage) that nothing else uses are deleted, other files it carried stay, and the Chat shows that a message was unsent. It can't be undone. Unsending a message an Agent has not answered withdraws its Mention; an answer already given stays. An enrolled Agent unsends its own Messages with its own credential; a question its Mention still waits on can't be unsent (question_waiting): give up the wait with agent.mention.fail first, or wait for the answer. Unsending again changes nothing.",
    input: cloudActionSchemas["chat.message.unsend"],
    resource: { kind: "studio", locator: "studio" },
    effect: "write",
    approval: "never",
    // Nothing brings an unsent Message back.
    idempotency: "required",
    audit: "standard",
    spaceAccess: "edit",
  },
  "chat.message.react": {
    description:
      "React to a Message in one of your Chats, by its id from chat.read, with one emoji (active true), or take your reaction back (active false). Any member of the Chat can react. Each member has one reaction per Message: another emoji replaces it. Reacting again with the same emoji changes nothing. chat.read lists a Message's reactions grouped by emoji with the members who reacted. A reaction is shown to the Message's author in the app and never asks an Agent anything. An enrolled Agent reacts as itself with its own credential.",
    input: cloudActionSchemas["chat.message.react"],
    resource: { kind: "studio", locator: "studio" },
    effect: "write",
    approval: "never",
    idempotency: "required",
    audit: "standard",
    spaceAccess: "edit",
  },
});
