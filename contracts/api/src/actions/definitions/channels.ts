import { channelSettingsReadInputSchema, channelSettingsUpdateInputSchema } from "../schemas";
import { defineActions } from "./define";

/** Channel settings. */
export const CHANNEL_ACTIONS = defineActions({
  "channel.settings.read": {
    description:
      "Read the Studio Owner's iMessage devices, masked identities, activation, exact conversations, route ownership, health, setup, release, and qualification state. With view hosts, list the Owner's Macs that run channels (Channel Hosts) and the channels on each.",
    input: channelSettingsReadInputSchema,
    resource: { kind: "studio", locator: "studio" },
    effect: "read",
    approval: "never",
    idempotency: "none",
    audit: "standard",
    role: "owner",
  },
  "channel.settings.update": {
    description:
      "As the Studio Owner or a verified delegated setup agent, enable a connected iMessage device for this Studio with its @tag (scope studio_binding with handle and entryPolicy on first enable). Group sharing with current participants is the system default and needs no separate acknowledgment. Set triggerAliases to up to seven additional @tags for the same binding, or [] to remove aliases; changing tags advances the binding revision and invalidates in-flight sessions. Correct an exact device identity, role, name, tag, activation, installation, rollout state, or retirement without rebuilding its conversations. Retirement and feature-off stop new channel activity. Map a connection's @tag to your own always-on Agents with scope agent_route: tagged (messages that tag it) and untagged (conversations that need no tag) each list up to four Agent ids in order; the first answers and the rest take over, in order, only when one fails. Pass tag (one of the connection's trigger aliases, like @zo) with tagged to give that alias its own Agents; an alias without its own list uses the handle's. [] removes a list, and the Channel Host's own runtimes stay the last resort. Remove a Mac the Owner no longer uses with scope channel_host, its hostId and status removed: every channel on it stops until the Mac is set up again, so confirm with the Owner first.",
    input: channelSettingsUpdateInputSchema,
    resource: { kind: "studio", locator: "studio" },
    effect: "write",
    approval: "never",
    // Who can message the Studio through a channel, and what the Owner's Devices do.
    idempotency: "required",
    audit: "security",
    role: "owner",
  },
});
