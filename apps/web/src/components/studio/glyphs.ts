/**
 * The Zo Feed icon set: Hugeicons, by glyph name. The web's `Icon` and the
 * iOS app's generated asset catalog (apps/ios/scripts/generate-glyphs.ts) both
 * read this map, so a glyph looks the same on every surface.
 *
 * The channels' own marks (`imessage`, `whatsapp`, `slack`) are drawn in
 * their brands' colors from `brand-marks.ts`, on every surface; the entries
 * here name them, and give `Glyph` its type.
 */
import {
  Add01Icon,
  CloudDownloadIcon,
  Download01Icon,
  AddressBookIcon,
  UserAdd01Icon,
  BadgeIcon,
  Edit02Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  ArrowUp02Icon,
  FullScreenIcon,
  ChevronsLeftRightIcon,
  Remove01Icon,
  Attachment01Icon,
  Bookmark01Icon,
  Cancel01Icon,
  BubbleChatIcon,
  RepostIcon,
  ArrowDown01Icon,
  Tick02Icon,
  Image01Icon,
  Link01Icon,
  SmartPhone01Icon,
  WhatsappIcon,
  SlackIcon,
  Clock01Icon,
  FavouriteIcon,
  File01Icon,
  Home01Icon,
  MenuTwoLineIcon,
  Moon02Icon,
  MoreHorizontalIcon,
  Search01Icon,
  SentIcon,
  SlidersHorizontalIcon,
  SquareRoundCornerIcon,
  StopIcon,
  Sun01Icon,
  UserIcon,
  User02Icon,
  Folder01Icon,
  Briefcase01Icon,
  CodeIcon,
  Globe02Icon,
  BookOpen01Icon,
  MusicNote01Icon,
  Film01Icon,
  Camera01Icon,
  PaintBoardIcon,
  BulbIcon,
  StarIcon,
  SparklesIcon,
  Rocket01Icon,
  Airplane01Icon,
  Car01Icon,
  Coffee01Icon,
  Restaurant01Icon,
  Plant01Icon,
  Dumbbell01Icon,
  ShoppingBag01Icon,
  Calendar03Icon,
  ChartHistogramIcon,
  Coins01Icon,
  Shield01Icon,
  Key01Icon,
  GameController03Icon,
  Mortarboard01Icon,
  ToolsIcon,
  GiftIcon,
  Compass01Icon,
  MapsIcon,
  DashboardSquare01Icon,
  Pdf01Icon,
  FileSpreadsheetIcon,
  Presentation01Icon,
  FileZipIcon,
  FileBracesIcon,
  FileScriptIcon,
  FileTextIcon,
  File02Icon,
  GitBranchIcon,
  AtIcon,
  LayoutTwoColumnIcon,
  Notification01Icon,
  NotificationOff01Icon,
  ColumnDeleteIcon,
  SquareLock02Icon,
  Mail01Icon,
  WifiDisconnected01Icon,
  Alert02Icon,
  Refresh01Icon,
  Logout03Icon,
  Delete02Icon,
  Copy01Icon,
  Layers01Icon,
  InboxIcon,
  PlayIcon,
  AudioWave01Icon,
  CheckmarkCircle02Icon,
  CancelCircleIcon,
  MessageQuestionIcon,
  ArrowUpRight01Icon,
  LaptopIcon,
  ServerStack01Icon,
  PauseIcon,
  Pulse01Icon,
} from "@hugeicons/core-free-icons";

/** Hugeicons' paper plane turned to point right, like the Threads Messages icon. */
const messagesBody = {
  d: "M20.783 12.149C20.895 9.121 6.082 2 4.687 3.413C3.105 5.016 6.887 9.779 7.739 11.295C8.252 12.207 8.238 12.603 7.655 13.514C5.017 17.639 3.708 19.695 4.521 20.584C5.818 22 20.674 15.104 20.783 12.149Z",
  stroke: "currentColor",
  strokeLinejoin: "round",
  strokeWidth: "1.5",
  key: "0",
};
const messagesFold = {
  d: "M8.068 12.081L12.754 12.081",
  stroke: "currentColor",
  strokeLinecap: "round",
  strokeLinejoin: "round",
  strokeWidth: "1.5",
  key: "1",
};
const MessagesIcon = [
  ["path", messagesBody],
  ["path", messagesFold],
] as typeof SentIcon;
/** Filled when selected; the fold line is cut out of the fill. */
const MessagesFilledIcon = [
  ["path", messagesBody],
  ["path", { ...messagesFold, style: { stroke: "var(--canvas)" } }],
] as typeof SentIcon;

/** A full-size badge with an independently sized, straight check. */
const VerifiedIcon = [
  ...BadgeIcon,
  ...Tick02Icon.map(
    ([tag, attributes]) =>
      [
        tag,
        {
          ...attributes,
          transform: "translate(12 12) scale(0.74) translate(-12 -12)",
          key: "verified-check",
        },
      ] as const,
  ),
];

/**
 * The iMessage mark from Simple Icons (CC0, simple-icons 16.33.0), since the
 * free Hugeicons set has none. It is a filled logo, so the inline style
 * keeps the `Icon` stroke from thickening it, and it is inset to sit at the
 * same visual size as the stroked icons.
 */
const IMessageIcon = [
  [
    "path",
    {
      d: "M5.285 0A5.273 5.273 0 0 0 0 5.285v13.43A5.273 5.273 0 0 0 5.285 24h13.43A5.273 5.273 0 0 0 24 18.715V5.285A5.273 5.273 0 0 0 18.715 0ZM12 4.154a8.809 7.337 0 0 1 8.809 7.338A8.809 7.337 0 0 1 12 18.828a8.809 7.337 0 0 1-2.492-.303A8.656 7.337 0 0 1 5.93 19.93a9.929 7.337 0 0 0 1.54-2.155 8.809 7.337 0 0 1-4.279-6.283A8.809 7.337 0 0 1 12 4.154",
      fill: "currentColor",
      transform: "translate(12 12) scale(0.84) translate(-12 -12)",
      style: { stroke: "none" },
      key: "0",
    },
  ],
] as unknown as typeof SentIcon;

/**
 * Claude's mark from Simple Icons (CC0, simple-icons 16.33.0), shown after
 * "via" for Posts from Claude and Claude Code. Filled and inset like iMessage.
 */
const ClaudeIcon = [
  [
    "path",
    {
      d: "m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z",
      fill: "currentColor",
      transform: "translate(12 12) scale(0.84) translate(-12 -12)",
      style: { stroke: "none" },
      key: "0",
    },
  ],
] as unknown as typeof SentIcon;

/**
 * OpenAI's mark from Simple Icons (CC0, simple-icons 13.0.0, before it was
 * withdrawn there), shown after "via" for Posts from Codex and ChatGPT.
 */
const OpenAIIcon = [
  [
    "path",
    {
      d: "M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z",
      fill: "currentColor",
      transform: "translate(12 12) scale(0.84) translate(-12 -12)",
      style: { stroke: "none" },
      key: "0",
    },
  ],
] as unknown as typeof SentIcon;

export const glyphs = {
  home: Home01Icon,
  compose: Edit02Icon,
  back: ArrowLeft01Icon,
  agent: SentIcon,
  messages: MessagesIcon,
  plus: Add01Icon,
  heart: FavouriteIcon,
  profile: UserIcon,
  people: AddressBookIcon,
  personAdd: UserAdd01Icon,
  at: AtIcon,
  verified: VerifiedIcon,
  search: Search01Icon,
  reply: BubbleChatIcon,
  repost: RepostIcon,
  share: SentIcon,
  more: MoreHorizontalIcon,
  file: File01Icon,
  close: Cancel01Icon,
  arrow: ArrowRight01Icon,
  expand: FullScreenIcon,
  widgetExpand: ChevronsLeftRightIcon,
  minimize: Remove01Icon,
  sun: Sun01Icon,
  moon: Moon02Icon,
  square: SquareRoundCornerIcon,
  bookmark: Bookmark01Icon,
  settings: SlidersHorizontalIcon,
  stop: StopIcon,
  menu: MenuTwoLineIcon,
  attachment: Attachment01Icon,
  chevron: ArrowDown01Icon,
  check: Tick02Icon,
  image: Image01Icon,
  link: Link01Icon,
  clock: Clock01Icon,
  folder: Folder01Icon,
  briefcase: Briefcase01Icon,
  code: CodeIcon,
  globe: Globe02Icon,
  book: BookOpen01Icon,
  music: MusicNote01Icon,
  film: Film01Icon,
  camera: Camera01Icon,
  palette: PaintBoardIcon,
  bulb: BulbIcon,
  star: StarIcon,
  sparkles: SparklesIcon,
  rocket: Rocket01Icon,
  plane: Airplane01Icon,
  car: Car01Icon,
  coffee: Coffee01Icon,
  restaurant: Restaurant01Icon,
  plant: Plant01Icon,
  fitness: Dumbbell01Icon,
  shopping: ShoppingBag01Icon,
  calendar: Calendar03Icon,
  chart: ChartHistogramIcon,
  coins: Coins01Icon,
  shield: Shield01Icon,
  key: Key01Icon,
  game: GameController03Icon,
  graduation: Mortarboard01Icon,
  tools: ToolsIcon,
  gift: GiftIcon,
  compass: Compass01Icon,
  map: MapsIcon,
  app: DashboardSquare01Icon,
  pdf: Pdf01Icon,
  spreadsheet: FileSpreadsheetIcon,
  presentation: Presentation01Icon,
  archive: FileZipIcon,
  json: FileBracesIcon,
  markdown: FileScriptIcon,
  text: FileTextIcon,
  document: File02Icon,
  repository: GitBranchIcon,
  imessage: IMessageIcon,
  claude: ClaudeIcon,
  openai: OpenAIIcon,
  whatsapp: WhatsappIcon,
  slack: SlackIcon,
  columnAdd: LayoutTwoColumnIcon,
  bell: Notification01Icon,
  bellOff: NotificationOff01Icon,
  columnRemove: ColumnDeleteIcon,
  lock: SquareLock02Icon,
  mail: Mail01Icon,
  phone: SmartPhone01Icon,
  mac: LaptopIcon,
  /** A Device that isn't a Mac: a machine known from what its Agent reports (ADR 0065). */
  machine: ServerStack01Icon,
  pause: PauseIcon,
  health: Pulse01Icon,
  offline: WifiDisconnected01Icon,
  alert: Alert02Icon,
  send: MessagesIcon,
  sendMessage: ArrowUp02Icon,
  refresh: Refresh01Icon,
  /** A newer Zo Feed server is ready for the workspace. */
  update: CloudDownloadIcon,
  logout: Logout03Icon,
  delete: Delete02Icon,
  copy: Copy01Icon,
  spaces: Layers01Icon,
  inbox: InboxIcon,
  play: PlayIcon,
  audio: AudioWave01Icon,
  done: CheckmarkCircle02Icon,
  cancelled: CancelCircleIcon,
  question: MessageQuestionIcon,
  external: ArrowUpRight01Icon,
  download: Download01Icon,
} as const;
export type Glyph = keyof typeof glyphs;

/** Selected-state variants, drawn filled. */
export const filledGlyphs: Partial<Record<Glyph, typeof SentIcon>> = {
  profile: User02Icon,
  messages: MessagesFilledIcon,
};
