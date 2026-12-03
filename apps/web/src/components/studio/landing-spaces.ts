/** Broad, short examples for the landing's “for …” line. */
export const LANDING_EXAMPLES = [
  "your projects",
  "your friends",
  "your family",
  "your trips",
  "your ideas",
  "your home",
  "your hobbies",
  "your everyday life",
] as const;

export interface LandingSpace {
  id: string;
  name: string;
  phrase: string;
  emoji: string;
  avatarUrl?: string;
  bio: string;
  visibility: "private";
  viewers: number;
  editors: number;
}

/** Fictional Spaces, shared by the production-screen web and native demos. */
export const LANDING_SPACES: readonly LandingSpace[] = [
  {
    id: "savor",
    name: "Savor",
    phrase: "your projects",
    emoji: "🍅",
    bio: "Cooking nights with friends in different kitchens, recipes to make together, and printed cards in the mail.",
    visibility: "private",
    viewers: 3,
    editors: 3,
  },
  {
    id: "lake-park",
    name: "Lake Park Sports Club",
    phrase: "your hobbies",
    emoji: "🎾",
    bio: "Golf, tennis, club merch, and a few good reasons to get together.",
    visibility: "private",
    viewers: 5,
    editors: 5,
  },
  {
    id: "design",
    name: "Design",
    phrase: "your ideas",
    emoji: "🎨",
    bio: "Interiors, packaging, typography, and little details worth keeping.",
    visibility: "private",
    viewers: 3,
    editors: 3,
  },
  {
    id: "my-car",
    name: "The Wagoneer",
    phrase: "your car",
    emoji: "🚙",
    bio: "Wood panels, maintenance, receipts, and the occasional parking ticket.",
    visibility: "private",
    viewers: 1,
    editors: 1,
  },
  {
    id: "travel",
    name: "Maine & Acadia",
    phrase: "your trips",
    emoji: "🌲",
    bio: "A long weekend with Clara. Coastal walks, carriage roads, and time to slow down.",
    visibility: "private",
    viewers: 2,
    editors: 2,
  },
  {
    id: "coast-trip",
    name: "Cannon Beach",
    phrase: "your trips",
    emoji: "🌊",
    bio: "A coast weekend with friends: arrival plans, a shared house, and saved places.",
    visibility: "private",
    viewers: 4,
    editors: 4,
  },
  {
    id: "apartment",
    name: "Greenpoint apartment",
    phrase: "your home",
    emoji: "🪴",
    bio: "A dining table, balcony plants, and whatever needs fixing next.",
    visibility: "private",
    viewers: 2,
    editors: 2,
  },
  {
    id: "family",
    name: "Family",
    phrase: "your family",
    emoji: "🎂",
    bio: "Dad’s birthday, Mom’s dinner plans, and finding a weekend together.",
    visibility: "private",
    viewers: 4,
    editors: 4,
  },
  {
    id: "friends",
    name: "Friends",
    phrase: "your friends",
    emoji: "🍝",
    bio: "Dinner ideas, weekend plans, and who’s bringing what.",
    visibility: "private",
    viewers: 5,
    editors: 5,
  },
  {
    id: "family-budget",
    name: "Personal finances",
    phrase: "your finances",
    emoji: "💰",
    bio: "Bills, savings goals, travel benefits, and the everyday numbers.",
    visibility: "private",
    viewers: 1,
    editors: 1,
  },
  {
    id: "investing",
    name: "Investing",
    phrase: "your future",
    emoji: "📈",
    bio: "Contributions, allocation, and research to return to.",
    visibility: "private",
    viewers: 1,
    editors: 1,
  },
  {
    id: "health",
    name: "Health",
    phrase: "your health",
    emoji: "💚",
    bio: "Movement, sleep, and a little more consistency.",
    visibility: "private",
    viewers: 1,
    editors: 1,
  },
  {
    id: "garden",
    name: "Balcony garden",
    phrase: "your hobbies",
    emoji: "🌱",
    bio: "Herbs for the kitchen and things that survived the week.",
    visibility: "private",
    viewers: 2,
    editors: 2,
  },
  {
    id: "book-club",
    name: "Book club",
    phrase: "your friends",
    emoji: "📚",
    bio: "Clara’s shared reading list and the next get-together.",
    visibility: "private",
    viewers: 4,
    editors: 4,
  },
];
