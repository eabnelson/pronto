import type { CloudActor } from "@zo-feed/contracts";
import portraits from "../../../../public/demo/pronto/portraits.json";
import agentLogos from "../../../../public/demo/agents/logos.json";

/** Approved display names with invented profiles, photos, identifiers and activity. */
function character(id: keyof typeof portraits, name: string, bio: string): CloudActor {
  return {
    id,
    kind: "person",
    name,
    handle: name.toLowerCase(),
    bio,
    visibility: "private",
    ownerId: id === "aaron" ? "demo-owner" : "demo-" + id,
    spaceId: null,
    avatarUrl: portraits[id],
    verified: false,
    audience: { viewers: 1, editors: 1 },
  };
}
export const person = character(
  "aaron",
  "Aaron",
  "Greenpoint, Brooklyn. Cooking, design, and a few things in progress.",
);
export const christine = character(
  "christine",
  "Christine",
  "Recipes, photo shoots, and getting Savor out into the world.",
);
export const clara = character("clara", "Clara", "Saving places for our next trip. Usually has a furniture find.");
export const john = character("john", "John", "Tennis, golf, and a good lunch afterward.");
export const dad = character("dad", "Dad", "Happy to leave the birthday plans to everyone else.");
export const mom = character("mom", "Mom", "Family dinners and making sure everyone can get there.");
export const dev = character("dev", "Dev", "Helping make Lake Park Sports Club happen.");
export const jules = character("jules", "Jules", "Photos, good light, and things worth saving.");
export const priya = character("priya", "Priya", "Always up for another set.");
export const people = [person, christine, clara, john, dad, mom, dev, jules, priya];

function demoAgent(name: string, avatarUrl: string | null, bio: string): CloudActor {
  const handle = name.toLowerCase().replaceAll(" ", "_");
  return {
    id: "demo-agent-" + handle,
    kind: "agent",
    name,
    handle,
    bio,
    avatarUrl,
    ownerId: person.ownerId,
    spaceId: null,
    visibility: "private",
    verified: false,
    audience: { viewers: 1, editors: 1 },
    connected: true,
    lastConnectedAt: null,
  };
}
export const muse = demoAgent(
  "Muse",
  agentLogos.muse,
  "Helps with trip ideas, recipes, creative projects, and the errands in between.",
);
export const dot = demoAgent(
  "Dot",
  agentLogos.dot,
  "Your ChatGPT Dot. Keeps money, car paperwork, and everyday errands moving.",
);
export const zo = demoAgent("Zo", agentLogos.zo, "Aarons Zo Workspace agent. Can scale infinitely");
const researchBot = demoAgent("Research Bot", null, "Collects research for upcoming projects.");
export const agents = [muse, dot, zo, researchBot];
export const agent = dot;
