import { PRONTO_ORIGIN } from "./pronto-branding";

export const AGENT_CONTACT_SETUP_GUIDANCE =
  "You act for the Person and are not an Agent Contact yourself; what you write shows as theirs via your app. When the Person wants an always-on agent Contact, including their first agent during onboarding, make a setup link for the agent that will run it, on a device or in a workspace. An Agent Contact has its own identity and catches up on its Mentions by itself (ADR 0053); it is always on when a tag or a message wakes it, and an agent that can't be woken is still an Agent, marked Not always on (ADR 0059). An agent that can't keep a credential private should use the plugin for its person instead. Ask what the agent should do if its role is not already clear, then use describe_action and invoke_action studio_agent_create with instructions describing its role and setup:true (skip this for an Agent Contact that already exists). Then invoke studio_agent_setup with its agentId: it returns setupLink.url, a single-use setup link that expires within an hour. Creating it is the Person's approval. Give the Person the link to hand to that agent; the link is the setup guide, https://pronto.ooo/agent-setup.md, and the agent redeems it once for its Agent credential. For an agent that connects through its app's OAuth instead (Zo, Muse, a ChatGPT dot or another app), invoke studio_agent_setup with connect: \"oauth\": it makes no link, and that app's consent within the hour connects it as this Agent. If it will run on this device, you may run the Mac example (examples/mac-agent) with the link for them: the example becomes the Agent, not you. Never save the link in a Post or Artifact. The Person can cancel it with agent_setup_cancel; a new link replaces it, and redeeming rotates any earlier credential. Let the agent choose and save its own name, handle and image through cloud.profile.update. Honor any identity the Person explicitly supplied. OAuth sign-in alone is not an Agent Contact.";

/** The link an Owner hands to an agent (ticket 32): the setup guide, with its setup token after `#setup=`, which a fetch never sends. */
export function agentSetupLinkUrl(token: string, origin = PRONTO_ORIGIN): string {
  const link = new URL("/agent-setup.md", origin);
  link.hash = `setup=${token}`;
  return link.href;
}

/**
 * What an Owner copies from Add contact or Edit contact to hand to an agent
 * (web and iOS say the same): the setup link, and what to do with it. The
 * agent reads the guide at the link and chooses its own name, image and role,
 * or, already set up, fixes itself.
 */
export function agentSetupInstructions(url: string): string {
  return [
    "Set yourself up as my always-on Agent on Zo Feed.",
    `Open this setup link, read the guide and follow it: ${url}`,
    "If you're already set up as my Agent and something isn't working, this fixes you: redeem the link, put the new credential in place of the old one, and keep your settings and saved cursor. Otherwise choose your name and a profile image if you can.",
    "The link works once, within an hour. Keep the Agent credential you get private. If you can't stay connected, set up the Zo Feed plugin for me instead, as the guide explains.",
  ].join("\n\n");
}

/** "Connected through ChatGPT": an Agent connected at consent (ADR 0056), on its Edit contact page (web and iOS say the same). */
export function agentConnectedThroughLabel(clientName: string): string {
  return `Connected through ${clientName}`;
}

/**
 * How an Owner connects an Agent installed at consent again, shown in place
 * of Copy setup instructions (web and iOS say the same): from that app, as
 * this Agent, which replaces what connected before.
 */
export function agentReconnectGuidance(agentName: string, clientName: string): string {
  return `To connect again, reconnect Zo Feed in ${clientName}, choose “Connect as one of your Agents instead” and pick ${agentName}. Whatever connected before stops working.`;
}

/** A setup link as `cloud.agent.setup` returns it: its address is shown only this once. */
export interface AgentSetupLink {
  url: string;
  createdAt: string;
  expiresAt: string;
}

/** Where an agent you set up can work: everywhere you can, with no access to set (ADR 0051). */
export const OWN_AGENT_REACH = "It works in all your spaces, including new ones.";

export interface CreatedAgentContact {
  id: string;
  contactId: string;
}
