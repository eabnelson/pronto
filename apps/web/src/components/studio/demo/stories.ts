import type { CloudActor, CloudAttachment, CloudPost, CloudResolvedReference } from "@zo-feed/contracts";
import media from "../../../../public/demo/pronto/media.json";
import { LANDING_SPACES } from "../landing-spaces";
import { SAVOR_RECIPES_URL, SAVOR_WEBSITE_URL } from "./savor";
import { person, christine, clara, john, dad, mom, dev, jules, priya, dot, muse, zo } from "./people";
export { agent, agents, person, people, christine, clara, john, dad, mom, dev, jules, priya } from "./people";

// Activity, membership and finances are invented. Savor assets/recipes, approved car photos and club branding are real sources.
export const studioName = "Zo Feed";
/** A made-up podcast episode, shared with the tracking a copied link carries. */
export const DEMO_EPISODE_URL =
  "https://podcasts.example.test/episode/0a1B2c3D4e5F6g7H?si=o-6AbCdEfGhIjKlMnOpQ&utm_source=copy-link";
/** A made-up page that gives no preview. */
export const DEMO_PARKING_URL = "https://parking.example.test/lots/north?level=2&ref=share";
/** A made-up guide with a long tracked link, which starts a long back-and-forth with Muse in Home. */
export const DEMO_SEED_GUIDE_URL =
  "https://gardening.example.test/guides/seed-starting-indoors-under-lights-for-beginners?utm_source=newsletter&utm_medium=email&utm_campaign=spring";
/** A made-up article Muse cites in its reply, with a dark preview image. */
export const DEMO_LIGHT_ARTICLE_URL = "https://growlights.example.test/articles/how-far-should-a-grow-light-be";
const DARK_PREVIEW_IMAGE =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAIAAABt+uBvAAAAjklEQVR42u3QIREAAAgEsNcIItA/Jg2QqN0twVI9HKJAkCBBggQJEiQIQYIECRIkSJAgBAkSJEiQIEGCECRIkCBBggQJEoQgQYIECRIkSBCCBAkSJEiQIEEIEiRIkCBBggQJQpAgQYIECRIkCEGCBAkSJEiQIAQJEiRIkCBBggQhSJAgQYIECRKEIEGC/iw57phqd7/Z4QAAAABJRU5ErkJggg==";
/** Previews for the links in the demo's profiles and Posts, which the demo never fetches. */
export const demoLinkPreviews: Record<
  string,
  { url: string; title: string; description?: string; siteName?: string; image?: string; unavailable?: boolean }
> = {
  [DEMO_EPISODE_URL]: {
    url: DEMO_EPISODE_URL,
    title: "Pack light, stay longer",
    description: "How to plan a slow weekend away: what to bring, what to leave, and what to book first.",
    siteName: "The Long Weekend",
  },
  [DEMO_PARKING_URL]: { url: DEMO_PARKING_URL, title: "parking.example.test", unavailable: true },
  [DEMO_LIGHT_ARTICLE_URL]: {
    url: DEMO_LIGHT_ARTICLE_URL,
    title: "How far should a grow light be from seedlings? A chart for LED panels, tubes and bulbs",
    description:
      "Distance, hours and heat for seedlings under LED lights, with a chart for each kind of light and what to change when stems get long and thin.",
    siteName: "Grow Lights Weekly",
    image: DARK_PREVIEW_IMAGE,
  },
  [SAVOR_WEBSITE_URL]: {
    url: SAVOR_WEBSITE_URL,
    title: "Savor · Cook Together",
    description:
      "Plan a cooking night with friends in different kitchens. Pick a recipe together and get a printed recipe card in the mail.",
    siteName: "savor.cooking",
    image: media.savorIcon,
  },
  [SAVOR_RECIPES_URL]: {
    url: SAVOR_RECIPES_URL,
    title: "Savor recipes",
    description:
      "Browse recipes made for cooking together, including sheet-pan pizza, focaccia sandwiches, and salted chocolate chunk cookie cake.",
    siteName: "savor.cooking",
  },
};
export const spaces: CloudActor[] = LANDING_SPACES.map((item) => ({
  id: item.id,
  kind: "space",
  name: item.name,
  handle: item.id.replaceAll("-", "_"),
  emoji: item.emoji,
  bio: item.bio,
  visibility: "private",
  ownerId: person.ownerId,
  spaceId: item.id,
  avatarUrl: item.id === "lake-park" ? media.clubLogo : item.id === "savor" ? media.savorIcon : null,
  verified: false,
  audience: { viewers: item.viewers, editors: item.editors },
  ...(item.id === "savor" ? { links: [SAVOR_WEBSITE_URL, SAVOR_RECIPES_URL] } : {}),
}));
const byId = (id: string) => spaces.find((item) => item.id === id)!;
const savor = byId("savor"),
  club = byId("lake-park"),
  design = byId("design"),
  car = byId("my-car");
const travel = byId("travel"),
  coast = byId("coast-trip"),
  apartment = byId("apartment"),
  family = byId("family");
const money = byId("family-budget"),
  investing = byId("investing"),
  friends = byId("friends"),
  health = byId("health"),
  garden = byId("garden");
const ref = (actor: CloudActor): CloudResolvedReference => ({
  kind: actor.kind === "space" ? "space" : "profile",
  id: actor.id,
  handle: actor.handle,
  label: actor.name,
  available: true,
});
const post = (value: Pick<CloudPost, "id" | "text" | "author" | "destination"> & Partial<CloudPost>): CloudPost => ({
  createdAt: "2026-10-22T14:00:00Z",
  parentId: null,
  revision: 1,
  references: [],
  artifacts: [],
  liked: false,
  likes: 2,
  replies: 0,
  workId: null,
  workState: null,
  ...value,
});
const file = (id: string, name: string): CloudAttachment => ({
  id,
  name,
  kind: "document",
  url: `/demo/artifacts/${id}`,
  versionId: null,
  mimeType: name.endsWith(".csv") ? "text/csv" : "text/markdown",
});
const widget = (id: string, name: string): CloudAttachment => ({
  ...file(id, name),
  kind: "app",
  mimeType: "text/html",
  presentation: { version: 1, shape: "square" },
});
const photo = (
  id: string,
  name: string,
  path: string,
  shape: "landscape" | "portrait" = "landscape",
): CloudAttachment => ({
  id,
  name,
  kind: "uploaded_document",
  url: `/demo/pronto/${path}`,
  mimeType: "image/jpeg",
  versionId: null,
  presentation: { version: 1, shape },
});

export const feed: CloudPost[] = [
  post({
    id: "f-market",
    author: christine,
    destination: savor,
    text: "Thinking pizza squares, focaccia sandwiches, and cookie cake for the market. Enough choice without turning our kitchen upside down. @aaron, can you look at the menu?",
    references: [ref(person)],
    artifacts: [
      photo("s-sandwich-photo", "Savor · focaccia sandwiches.jpg", "savor/sandwich.jpg"),
      file("s-market", "Market pop-up · menu.md"),
    ],
    likes: 5,
  }),
  post({
    id: "f-muse-packaging",
    author: muse,
    destination: design,
    text: "Saved three packaging directions for Savor in the Design Library: cream with the maroon pattern, plain kraft with a stamp, and a recipe-card wrap. Cream still feels most like you.",
    artifacts: [widget("demo-design", "Design Library"), file("s-packaging", "Savor packaging · three directions.md")],
    likes: 4,
  }),
  post({
    id: "f-muse-recipes",
    author: muse,
    destination: savor,
    text: "The recipe card set is done. I’ve spent the last two weeks rewriting all 12 Savor recipes in one format, with Jules’s photos on each. @christine, can you check the cookie cake quantities before we print?",
    references: [ref(christine)],
    artifacts: [file("s-recipe-cards", "Savor recipe cards · all 12.md")],
    likes: 6,
  }),
  post({
    id: "f-menu-cards",
    author: christine,
    destination: savor,
    text: "@muse can you pull a few menu card layouts that go with the cream packaging? Nothing fancy, just enough to read from across the table.",
    references: [ref(muse)],
    likes: 3,
  }),
  post({
    id: "f-coast-split",
    author: john,
    destination: coast,
    text: "@dot can you split the Cannon Beach deposit four ways? Nothing gets paid until everyone’s in.",
    references: [ref(dot)],
    artifacts: [file("s-coast", "Cannon Beach · group plan.md")],
    likes: 2,
  }),
  post({
    id: "f-dot-houses",
    author: dot,
    destination: coast,
    text: "Done watching Cannon Beach listings. I’ve tracked 14 houses since early October and two still fit: sleeps six, a real kitchen, under $250 a night each. @clara, you said you’d make the call.",
    references: [ref(clara)],
    artifacts: [file("s-coast-houses", "Cannon Beach · two houses left.md")],
    likes: 3,
  }),
  post({
    id: "f-pairings",
    author: john,
    destination: club,
    text: "Who’s in for Saturday tennis? Add your partner to the board. No partner is fine too—Dev and I can sort it out.",
    artifacts: [widget("demo-pairings", "Lake Park doubles")],
    likes: 6,
  }),
  post({
    id: "f-car-ticket",
    author: muse,
    destination: car,
    text: "Hey @aaron I went ahead and paid off that parking ticket. It was due in two days and would have doubled in price.",
    references: [ref(person)],
    artifacts: [file("s-ticket", "Parking ticket · paid receipt.md")],
    likes: 1,
  }),
  post({
    id: "f-muse-maine",
    author: muse,
    destination: travel,
    text: "Sketched a slow Saturday for Maine: bikes to the lighthouse, lobster rolls at noon, the coastal walk before dinner. Works from the inn or the guesthouse.",
    artifacts: [file("s-maine-day", "Maine · a slow Saturday.md")],
    likes: 3,
  }),
  post({
    id: "f-car-tires",
    author: dot,
    destination: car,
    text: "Tire rotation is booked for Saturday at 9, before Maine. @john, you said you could drop Aaron back after tennis?",
    references: [ref(john)],
    likes: 1,
  }),
  post({
    id: "f-muse-garden",
    author: muse,
    destination: garden,
    text: "Six weeks of notes on the balcony herbs are in. The basil does best by the south window, and the rosemary wants about half the water it’s been getting. @mom, does that match what you’ve seen?",
    references: [ref(mom)],
    artifacts: [file("s-garden-notes", "Balcony herbs · six weeks of notes.md")],
    likes: 2,
  }),
  post({
    id: "f-zo-weekly",
    author: zo,
    destination: savor,
    text: "Monday numbers for Savor: 12 new people, 31 orders, and the cookie cake sold out by 11. Last week’s sign-ups and orders are in one sheet now, and I’ll refresh it every Monday morning.",
    likes: 2,
  }),
  post({
    id: "f-recipe",
    author: christine,
    destination: savor,
    text: "Left the pizza in a few minutes longer. Finally got the bottom crisp. Going to try cutting it into little squares for Saturday.",
    artifacts: [
      photo("s-tart-photo", "Savor · sheet-pan pizza.jpg", "savor/pizza.jpg"),
      file("s-recipe", "Sheet-pan pizza · test notes.md"),
    ],
    likes: 7,
  }),
  post({
    id: "f-muse-cookie",
    author: muse,
    destination: savor,
    text: "Three cookie cake ideas for Thursday’s shoot: brown butter, tahini swirl, or the classic with flaky salt. @christine, the classic photographs best on the cream plate.",
    references: [ref(christine)],
    artifacts: [file("s-cookie-ideas", "Cookie cake · three takes.md")],
    likes: 5,
  }),
  post({
    id: "f-design",
    author: person,
    destination: design,
    text: "A few things I don’t want to lose: Savor’s recipe-card pattern, food photos, and the club tee. Different projects, same pile of references.",
    likes: 3,
  }),
  post({
    id: "f-shoot",
    author: christine,
    destination: savor,
    text: "Jules can do Thursday, 9–12. @aaron, can you bring the cream plates? I’ll make the pizza and sandwiches. Cookie cake if I get my act together.",
    references: [ref(person)],
    artifacts: [
      photo("s-cookie-photo", "Savor · cookie cake reference.jpg", "savor/cookie.jpg"),
      file("s-shoot", "Savor photo shoot · shot list.md"),
    ],
    likes: 3,
  }),
  post({
    id: "f-merch",
    author: dev,
    destination: club,
    text: "Counted the boxes: 18 caps, 19 tees. Mediums are getting low. Put the costs and sales in here too so we know where we stand.",
    artifacts: [widget("demo-merch", "Club merch · stock & sales")],
    likes: 4,
  }),
  post({
    id: "f-points",
    author: zo,
    destination: money,
    text: "There’s still $100 in hotel credit available. I added it to the guesthouse option in @travel. @clara, guesthouse or the inn? Nothing booked.",
    references: [ref(travel), ref(clara)],
    artifacts: [widget("demo-money", "Everyday money"), file("s-budget", "Monthly spending plan.csv")],
    likes: 1,
  }),
  post({
    id: "f-family",
    author: mom,
    destination: family,
    text: "Saturday for Dad’s birthday? I’m making lasagna. He says no surprises, so please don’t all arrive holding balloons.",
    likes: 4,
  }),
  post({
    id: "f-growth",
    author: christine,
    destination: savor,
    text: "12 more people joined Savor this week. Looks like the pizza video brought a few friends along. Nice little week.",
    artifacts: [widget("demo-savor", "Savor · members")],
    likes: 6,
  }),
  post({
    id: "f-partners",
    author: person,
    destination: club,
    text: "Would love to get three local partners on board for the club. Coffee shop’s a yes. @dev, what do you think of the tennis-shop idea?",
    references: [ref(dev)],
    artifacts: [file("s-partners", "Club partnerships · goal & next steps.md")],
    likes: 3,
  }),
  post({
    id: "f-apartment",
    author: clara,
    destination: apartment,
    text: "This is the table I meant. 60 inches, $280, and they’ll hold it until Saturday noon. I think it actually fits this time.",
    artifacts: [widget("demo-home", "A table for the apartment")],
    likes: 2,
  }),
  post({
    id: "f-car-photo",
    author: person,
    destination: car,
    text: "Still makes me happy every time I walk back to it. Wood panels and all.",
    artifacts: [photo("s-car-photo", "The Wagoneer · by the canal.jpg", "wagoneer-01.jpg")],
    likes: 8,
  }),
  post({
    id: "f-trip-plan",
    author: clara,
    destination: travel,
    text: "Saved two places for Maine. Bikes, a coastal walk, and very little else. Can we pick one this week before I find twelve more?",
    artifacts: [widget("demo-trip", "Maine · weekend choices")],
    likes: 4,
  }),
  post({
    id: "f-car-service",
    author: dot,
    destination: car,
    text: "Oil and filter done at 142,180 miles. $119.76, receipt filed. Tires and the spare are next before Maine.",
    artifacts: [
      widget("demo-car", "The Wagoneer · service history"),
      file("s-car-repair", "Oil & filter · service receipt.md"),
    ],
    likes: 1,
  }),
  post({
    id: "f-packaging",
    author: person,
    destination: savor,
    text: "Christine, put the recipe cards in @design. Cream with the Savor pattern looks good to me.",
    references: [ref(design)],
    likes: 3,
  }),
  post({
    id: "f-trip-booked",
    author: john,
    destination: coast,
    text: "Put my Friday arrival in the Cannon Beach plan. Mostly voting for whichever house has the better kitchen. @dot, keep a running total so we can settle up after?",
    references: [ref(dot)],
    likes: 4,
  }),
  post({
    id: "f-investing",
    author: dot,
    destination: investing,
    text: "Finished the year-to-date review I’ve been working through since September: ten months of contributions and fees reconciled, and the Maine pot kept separate. Fees are down to 0.12%. @aaron, one decision left: keep the extra $100 a month going in?",
    references: [ref(person)],
    artifacts: [
      widget("demo-investing", "Investment snapshot"),
      file("s-investing-review", "Investing · year-to-date review.md"),
    ],
    likes: 2,
  }),
  post({
    id: "f-health",
    author: person,
    destination: health,
    text: "Got three workouts in. Keeping next week about the same, plus tennis if my legs cooperate. @muse, can you fit it around the Savor shoot?",
    references: [ref(muse)],
    artifacts: [file("s-health", "This week · movement.md")],
    likes: 1,
  }),
  post({
    id: "f-sleep",
    author: muse,
    destination: health,
    text: "Thursday is clear around the Savor shoot. The rest of the week’s walks and workouts are in your notes.",
    likes: 0,
  }),
  post({
    id: "f-friends",
    author: person,
    destination: friends,
    text: "Pasta at ours next Friday? Bring something to drink. There’s a decent chance we’ll have a dining table by then.",
    likes: 4,
  }),
  post({
    id: "f-car-night",
    author: person,
    destination: car,
    text: "Two more from the camera roll. Apparently I have a type.",
    artifacts: [
      photo("s-car-night", "The Wagoneer · evening.jpg", "wagoneer-02.jpg", "portrait"),
      photo("s-car-white", "Another wood-paneled favorite.jpg", "wagoneer-03.jpg"),
    ],
    likes: 5,
  }),
];

/** Fictional, readable source documents. No real Studio content is bundled. */
export const shelf = [
  {
    id: "s-market",
    name: "Market pop-up · menu",
    file: "menu.md",
    space: savor,
    body: "# Saturday’s Savor menu\n\nMarket · 9 AM–1 PM\n\n- Grandma-Style Sheet Pan Pizza, cut into small squares\n- Crispy Chicken Grinder Focaccia Sandwiches, half portions\n- Salted Chocolate Chunk Cookie Cake, sliced\n\nChristine: cooking and final quantities.\nAaron: menu cards, packaging, and setup.\n\nThursday: try all three together. We still need to decide the sandwich portion size.",
  },
  {
    id: "s-recipe",
    name: "Sheet-pan pizza · test notes",
    file: "recipe.md",
    space: savor,
    body: "# Grandma-Style Sheet Pan Pizza · test notes\n\nChristine: the longer bake helped the bottom. Let it rest before cutting so the cheese stays put.\n\nFor the market, try small squares instead of full slices. Aaron is checking whether the paper sleeves fit.\n\nNext test: photograph a whole tray and a cut square on the cream plate.",
  },
  {
    id: "s-shoot",
    name: "Savor photo shoot · shot list",
    file: "shoot.md",
    space: savor,
    body: "# Thursday’s Savor shoot\n\n9 AM–noon · Greenpoint\n\nChristine: pizza, focaccia sandwiches, cookie cake.\nAaron: cream plates, linen, and the real Savor recipe cards.\nJules: camera. Start by the window at 9.\n\nShots to get:\n- Whole pizza tray, then a square in hand\n- Focaccia sandwich, whole and cut\n- Cookie cake on the small cream plate\n- Menu cards and packaging beside the food\n\nKeep the table simple. The maroon pattern can be a small detail.",
  },
  {
    id: "s-packaging",
    name: "Savor packaging · three directions",
    file: "packaging.md",
    space: design,
    body: "# Savor packaging · three directions\n\n1. Cream paper with the maroon Savor pattern. Wordmark small, bottom corner.\n2. Plain kraft with a single maroon stamp. Cheapest, and quick to make by hand.\n3. A recipe-card wrap: the card folds around the sleeve and goes home with the food.\n\nMuse’s pick: cream. It matches the plates for Thursday’s shoot and keeps the pattern as a detail.",
  },
  {
    id: "s-maine-day",
    name: "Maine · a slow Saturday",
    file: "maine.md",
    space: travel,
    body: "# Maine · a slow Saturday\n\n9 AM: coffee, then bikes to the lighthouse.\nNoon: lobster rolls by the harbor.\n2 PM: nap or a book. No plans on purpose.\n5 PM: the coastal walk while the light is good.\n7 PM: dinner somewhere with a table outside.\n\nWorks from either the inn or the guesthouse.",
  },
  {
    id: "s-cookie-ideas",
    name: "Cookie cake · three takes",
    file: "cookie.md",
    space: savor,
    body: "# Cookie cake · three takes\n\n- Brown butter: deeper flavor, darker top.\n- Tahini swirl: looks great sliced, a little less familiar.\n- Classic with flaky salt: the crowd pleaser, and the clean edges photograph best.\n\nFor the shoot: one whole cake, one slice on the small cream plate, crumbs left in.",
  },
  {
    id: "s-recipe-cards",
    name: "Savor recipe cards · all 12",
    file: "recipe-cards.md",
    space: savor,
    body: "# Savor recipe cards\n\nAll 12 recipes in one format: what you need, the steps, one note from the table, and a photo from Jules.\n\nDone: sheet-pan pizza, focaccia sandwiches, cookie cake, and nine more from the archive.\n\nTo check before printing:\n- Cookie cake: is it 1 or 1¼ cups of brown sugar? The two versions disagree.\n- Focaccia: rise time says 2 hours on one card and overnight on another.\n\nPrint size: 4 × 6 on cream stock.",
  },
  {
    id: "s-coast-houses",
    name: "Cannon Beach · two houses left",
    file: "houses.md",
    space: coast,
    body: "# Cannon Beach · two houses left\n\nTracked since October 3: 14 listings, 12 ruled out (too small, no real kitchen, or over budget).\n\n1. Haystack cottage. Sleeps 6, big kitchen, a 5-minute walk to the beach. $238 a night.\n2. Tolovana house. Sleeps 6, a smaller kitchen but a deck with a grill. $221 a night.\n\nBoth hold the dates until Friday. Nothing booked.",
  },
  {
    id: "s-garden-notes",
    name: "Balcony herbs · six weeks of notes",
    file: "garden.md",
    space: garden,
    body: "# Balcony herbs · six weeks\n\nBasil: grew fastest by the south window. Pinch the tops weekly.\nRosemary: leaves browned after heavy watering. Every 10 days looks right.\nThyme: fine anywhere. Leave it alone.\n\nNext: bring the rosemary in when nights drop under 40°F.",
  },
  {
    id: "s-investing-review",
    name: "Investing · year-to-date review",
    file: "investing.md",
    space: investing,
    body: "# Year-to-date review\n\nJanuary to October: $400 a month, plus $100 extra since June.\nFees: 0.12%, down from 0.31% after the fund switch in April.\nMaine savings: kept in its own pot, $1,050 so far.\n\nDecision for Aaron: keep the extra $100 a month, or move it to Maine until the trip.",
  },
  {
    id: "s-ticket",
    name: "Parking ticket · paid receipt",
    file: "receipt.md",
    space: car,
    body: "# Parking ticket · paid\n\nAmount: $65.00\nStatus: paid by Muse, two days before it would have doubled to $130\nConfirmation: DEMO-PARK-1042\nSaved in The Wagoneer.",
  },
  {
    id: "s-car-repair",
    name: "Oil & filter · service receipt",
    file: "service.md",
    space: car,
    body: "# The Wagoneer · service record\n\nOdometer: 142,180 miles\nOil and filter: $68\nLabor: $42\nTax: $9.76\nTotal: $119.76\n\nCompleted: oil and filter, fluid check.\nNext: tire rotation and front-brake inspection before Maine.",
  },
  {
    id: "s-partners",
    name: "Club partnerships · goal & next steps",
    file: "partners.md",
    space: club,
    body: "# Lake Park · a few local partners\n\nGoal: three partners for this season.\n\nCoffee shop: yes.\nTennis shop: waiting to hear.\nPrint studio: Dev is asking about a small merch run.\n\nAaron: keep the pitch to one page.\nDev: check what the tennis shop would want to bring.\nJohn: suggest a beginner-friendly golf format.\n\nSomething small that people actually enjoy is the aim.",
  },
  {
    id: "s-coast",
    name: "Cannon Beach · group plan",
    file: "coast.md",
    space: coast,
    body: "# Cannon Beach with friends\n\nA house with a decent kitchen, a walk near Haystack Rock, and a long lunch.\n\nJohn: Friday afternoon arrival.\nClara: save two houses, then stop looking.\nAaron: compare the full price and the rental car.\n\nWe’ll choose dates once everyone’s added their availability.",
  },
  {
    id: "s-budget",
    name: "Monthly spending plan",
    file: "budget.csv",
    space: money,
    body: "Category,Planned\nRent and bills,2850\nGroceries,480\nTransport,240\nEating out,300\nMaine savings,350\nEmergency savings,400\nInvesting,400\n\nTotal planned: $5,020. Project expenses stay separate from personal spending.",
  },
  {
    id: "s-health",
    name: "This week · movement",
    file: "movement.md",
    space: health,
    body: "# This week\n\nMonday: strength, 35 minutes.\nWednesday: strength, 40 minutes.\nSaturday: tennis with friends.\nWalk when there’s time. Keep Friday flexible.",
  },
];
export const demoArtifactText = Object.fromEntries(shelf.map((item) => [item.id, item.body]));
export const threadReplies = [
  {
    parentId: "f-menu-cards",
    author: muse,
    text: "Saved three in Design: a single card, a folded one, and a small tent card. The folded one fits the paper sleeves.",
  },
  { parentId: "f-menu-cards", author: person, text: "Folded one. Christine, want to print a test on Thursday?" },
  {
    parentId: "f-coast-split",
    author: dot,
    text: "Split it: $212.50 each. Everyone’s share is in the group plan. Nothing paid yet.",
  },
  { parentId: "f-coast-split", author: clara, text: "I’m in. Thanks, Dot." },
  { parentId: "f-car-tires", author: john, text: "Yep. I’ll swing by after tennis and we can grab lunch." },
  {
    parentId: "f-muse-recipes",
    author: christine,
    text: "It’s 1¼ cups. I’ll fix the focaccia rise time too, it should say overnight.",
  },
  {
    parentId: "f-dot-houses",
    author: clara,
    text: "Haystack cottage. The kitchen wins. Thanks for sticking with this one, Dot.",
  },
  {
    parentId: "f-dot-houses",
    author: dot,
    text: "Holding it for the dates. I’ll post the deposit split once everyone’s confirmed.",
  },
  { parentId: "f-muse-garden", author: mom, text: "That’s exactly it. Rosemary likes to be ignored a little." },
  {
    parentId: "f-market",
    author: person,
    text: "Pizza and the focaccia feel right. Let’s see how they hold up in the paper sleeves.",
  },
  { parentId: "f-market", author: christine, text: "Yep. I’ll bring another batch over on Sunday." },
  { parentId: "f-recipe", author: person, text: "That bottom looks so much better. Keeping the longer bake." },
  {
    parentId: "f-shoot",
    author: jules,
    text: "9 works. That window should be good then. I’ll send a couple of references.",
  },
  {
    parentId: "f-shoot",
    author: muse,
    text: "Added a shot list note: start with the cookie cake while the window light is softest.",
  },
  { parentId: "f-shoot", author: person, text: "Plates and linen are in the bag. Christine, cookie cake tonight?" },
  { parentId: "f-pairings", author: priya, text: "I’m in. Anyone still need a partner?" },
  { parentId: "f-pairings", author: person, text: "John, Priya and I can take court 2." },
  { parentId: "f-merch", author: john, text: "I’ll bring the caps to golf. People keep asking about them." },
  { parentId: "f-family", author: dad, text: "Lasagna’s good. And I meant it about no surprises." },
  { parentId: "f-family", author: person, text: "Saturday works. Gift is handled." },
  {
    parentId: "f-trip-plan",
    author: muse,
    text: "If it helps: the smaller inn is a ten-minute ride from the lighthouse, so the slow Saturday plan works without the car.",
  },
  { parentId: "f-trip-plan", author: person, text: "Smaller inn gets my vote. More room for bikes and lunch." },
  { parentId: "f-apartment", author: person, text: "Measured again. It fits. Let’s grab it Saturday." },
  { parentId: "f-packaging", author: christine, text: "Yes to the cream cards. Saved them with Jules’s references." },
  { parentId: "f-friends", author: clara, text: "I’ll bring a salad. Hopefully also a table." },
];
