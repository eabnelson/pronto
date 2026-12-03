import { SAVOR_RECIPES_URL } from "./savor";

type Conversation = {
  /**
   * `replyTo` quotes an earlier line of the same conversation, by its position.
   * `edited` marks a line its author changed, and `reaction` is the emoji the
   * other member of the chat reacted to it with.
   */
  messages: {
    mine: boolean;
    text: string;
    artifactId?: string;
    postId?: string;
    replyTo?: number;
    edited?: true;
    reaction?: string;
  }[];
  replies: string[];
  /** The chat opens with its Agent typing an answer to the last line: the first of `replies`, a moment later. */
  typing?: true;
};

/**
 * What a sample person you message in the demo answers, after typing a
 * moment (ticket 25). The web and native demo share these lines.
 */
export const DEMO_PERSON_REPLIES = [
  "Sounds good. I’ll check and get back to you.",
  "Yes! Thursday works for me.",
  "Got it, thanks.",
];

/** Authored conversations for fictional people. The web and native demo share these lines. */
export const DEMO_CONVERSATIONS: Record<string, Conversation> = {
  christine: {
    messages: [
      { mine: false, text: "Pizza came out much better this time. The bottom actually stayed crisp." },
      { mine: true, text: "Nice. Small squares for the market?" },
      {
        mine: false,
        text: "That’s what I’m thinking. And the focaccia sandwiches. Can you bring the cream plates on Thursday?",
      },
      { mine: true, text: "Yep, plates and linen are in the bag.", reaction: "❤️" },
      { mine: false, text: "Perfect. I’ll make the cookie cake too so Jules can shoot all three." },
    ],
    replies: [
      "Yes, let’s try it. I’ll add it to the notes before Thursday.",
      "I can do that. Send me a photo when you get a chance.",
      "Okay, I’ll handle the food. Can you take the packaging?",
    ],
  },
  clara: {
    messages: [
      { mine: false, text: "The oak table is still available. It’s 60 inches, not 72." },
      { mine: true, text: "That should fit. Can they hold it until Saturday?" },
      { mine: false, text: "Until noon. We can put it in the Wagoneer if we bring a blanket." },
      { mine: true, text: "Let’s do it. I’ll measure the doorway again tonight." },
    ],
    replies: [
      "Yep. I saved the link here so we don’t lose it.",
      "That works. I’ll ask about the pickup window.",
      "I like that one too. Let’s check the measurements first.",
    ],
  },
  john: {
    messages: [
      { mine: false, text: "Saturday tennis? I have the courts booked." },
      { mine: true, text: "I’m in. Priya still need a partner?" },
      { mine: false, text: "Yep. Put yourselves on the board and I’ll sort the first round." },
      { mine: true, text: "I’ll add us now. Bringing the caps too." },
      { mine: false, text: "Great. I’ll bring extra balls. Mine are looking pretty sad." },
    ],
    replies: [
      "Works for me. I’ll put it in the group.",
      "Yep, I’m in. Just tell me what time.",
      "Sounds good. I’ll bring the extra balls.",
    ],
  },
  mom: {
    messages: [
      { mine: false, text: "Would Saturday work for Dad’s birthday dinner?" },
      { mine: true, text: "Yes! I’ll take care of the gift." },
      { mine: false, text: "Thank you. He wants lasagna. Says that’s enough of a celebration." },
      { mine: true, text: "Very on brand. I’ll come early and help." },
    ],
    replies: [
      "Sounds good, love. Let me know what time you’re coming.",
      "Thank you! I’ll make enough for everyone.",
      "No need to bring anything. Well, maybe a bottle of red.",
    ],
  },
  dad: {
    messages: [
      { mine: false, text: "How’s the Jeep running?" },
      { mine: true, text: "Good. Oil changed. Tires are next before Maine." },
      { mine: false, text: "Check the spare too. Nobody ever checks the spare." },
      { mine: true, text: "Fair point. Added it to the list." },
    ],
    replies: [
      "That works. Just tell me when to be there.",
      "Good idea. Let me know how it goes.",
      "I can help with that when I’m over.",
    ],
  },
  dev: {
    messages: [
      { mine: false, text: "Counted the club boxes. 18 caps, 19 tees." },
      { mine: true, text: "How are we looking on mediums?" },
      { mine: false, text: "Six left. I put the size counts next to the sales numbers." },
      { mine: true, text: "Thanks. Let’s bring those to tennis before ordering more." },
    ],
    replies: [
      "I can take that. I’ll check the count before we order.",
      "Yep, I’ll update the sheet after the meetup.",
      "Makes sense. I’ll ask the printer what the minimum is.",
    ],
  },
  jules: {
    messages: [
      { mine: false, text: "Thursday morning still good for the Savor photos?" },
      { mine: true, text: "Yep. Christine is making the pizza and sandwiches." },
      { mine: false, text: "Lovely. Let’s start at 9 while that window is doing its thing." },
      { mine: true, text: "I’ll bring the cream plates." },
    ],
    replies: [
      "That should work. I’ll send a couple of references.",
      "Yes, let’s keep it simple. The food can do most of the work.",
      "9 works for me. I’ll bring the camera.",
    ],
  },
  priya: {
    messages: [
      { mine: false, text: "John said you might be up for doubles?" },
      { mine: true, text: "Absolutely. Fair warning, my serve is a work in progress." },
      { mine: false, text: "Same. We’ll be fine. Want to take court 2?" },
    ],
    replies: ["I’m in. See you there.", "Perfect. I’ll add it to the board.", "Works for me. Coffee after?"],
  },
  "demo-agent-dot": {
    messages: [
      { mine: true, text: "Did we ever use that hotel credit?" },
      {
        mine: false,
        text: "Not yet. There’s $100 available, and the Maine guesthouse is in the comparison.",
        reaction: "👍",
      },
      { mine: true, text: "That could be **useful**.", edited: true },
      { mine: true, text: "Don’t book anything yet." },
      {
        mine: false,
        text: "Nothing booked.\n\n- Hotel credit: **$100** available\n- Lower-cost stay: **$50** left in the trip fund",
        replyTo: 3,
      },
    ],
    replies: [
      "Let me check the dates and the credit before you book.",
      "I’ll add that to the comparison. Nothing booked yet.",
      "The trip fund is separate from your monthly investing.",
    ],
  },
  "demo-agent-zo": {
    messages: [
      { mine: true, text: "Can you pull the Savor numbers together every Monday?" },
      {
        mine: false,
        text: "Set up. Sign-ups and orders go into one sheet at 8 every Monday, and I’ll post the summary in Savor.",
      },
      { mine: true, text: "Perfect. Flag anything that sells out." },
      { mine: false, text: "Will do. The cookie cake sold out by 11 last Saturday." },
      { mine: true, text: "Can you add the market sign-ups too?" },
    ],
    typing: true,
    replies: [
      "I’ll add that to Monday’s sheet.",
      "That runs on a schedule now, so you don’t need to ask again.",
      "Done. The summary will be in Savor.",
    ],
  },
  "demo-agent-muse": {
    messages: [
      { mine: true, text: "Can you keep the Savor packaging references with the design stuff?" },
      {
        mine: false,
        text: `Saved the **maroon pattern** and food photos in Design. The published recipes are in the [Savor recipe library](${SAVOR_RECIPES_URL}).`,
        artifactId: "s-tart-photo",
        postId: "f-packaging",
      },
      { mine: true, text: "I like the cream paper. Nothing too busy." },
      { mine: false, text: "Agreed. The wordmark and a little pattern are enough." },
    ],
    replies: [
      "I’ll save a couple of options in Design.",
      "The cream paper works well with the maroon pattern.",
      "I’d keep that one simple. Want a second option beside it?",
    ],
  },
};
