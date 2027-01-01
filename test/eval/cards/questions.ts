import type { UiBlock } from "../../../src/cards/contract.ts";
import { type Chart, isChart, shownIn } from "../../../src/cards/marks.ts";
import { minutesOf } from "../../../src/ui/CardList.tsx";

/** The questions a run asks, each with the data its answer must come from and the forms that would answer it. */

type Blocks = readonly UiBlock[];

type Fixture = null | boolean | number | string | readonly Fixture[] | { readonly [key: string]: Fixture };

const chartsIn = (blocks: Blocks): Chart[] => shownIn(blocks).filter(isChart);

const some = (type: UiBlock["type"]) => (blocks: Blocks) => blocks.some((block) => block.type === type) || shownIn(blocks).some((block) => block.type === type);

const itemsIn = (blocks: Blocks) => shownIn(blocks).flatMap((block) => (block.type === "list" ? block.items : []));

const isCurve = ({ kind, series }: Chart) => kind === "line" && series.length > 0;

/** Each form the tool's description names, and how to tell a card has it. */
export const FORMS = {
  words: (blocks: Blocks) => blocks.every(({ type }) => type === "text"),
  aside: (blocks: Blocks) => chartsIn(blocks).some((chart) => isCurve(chart) && chart.aside === true),
  curve: (blocks: Blocks) => chartsIn(blocks).some((chart) => isCurve(chart) && chart.aside !== true),
  strip: (blocks: Blocks) => chartsIn(blocks).some(({ series }) => series.length === 0),
  meter: (blocks: Blocks) => chartsIn(blocks).some(({ kind, x, stacked, marks = [] }) => kind === "bar" && stacked === true && x.length === 1 && marks.some(({ y }) => y !== undefined)),
  bars: (blocks: Blocks) => chartsIn(blocks).some(({ kind, x }) => kind === "bar" && x.length > 1),
  pick: (blocks: Blocks) => chartsIn(blocks).some(({ kind }) => kind === "bar") && some("choice")(blocks),
  donut: (blocks: Blocks) => chartsIn(blocks).some(({ kind }) => kind === "donut"),
  progress: (blocks: Blocks) => itemsIn(blocks).filter(({ tone }) => tone !== undefined).length > 0,
  plan: (blocks: Blocks) => itemsIn(blocks).length > 1 && itemsIn(blocks).every(({ meta }) => minutesOf(meta) !== null),
  approval: (blocks: Blocks) => some("text")(blocks) && some("buttons")(blocks),
  ask: (blocks: Blocks) => some("choice")(blocks) || some("input")(blocks),
  table: some("table"),
  image: some("image"),
  page: some("page"),
  routine: some("routine")
};

export type Form = keyof typeof FORMS;

export type Question = {
  readonly id: string;
  readonly ask: string;
  /** What the run's look_up tool returns. Clock times in it are 24-hour. */
  readonly data: Fixture;
  /** The forms that answer it, any of them; empty when plain words do and a card would not. */
  readonly forms: readonly Form[];
  /** Words a title that answers the question has. */
  readonly answer: RegExp;
  /** Numbers a good answer works out from the data. */
  readonly also?: readonly number[];
  /** Questions on one subject whose news differs, to see whether a colour stands for good or bad. */
  readonly news?: { readonly subject: string; readonly is: "good" | "bad" };
};

const HOURS = ["06:00", "07:00", "08:00", "09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00", "18:00", "19:00", "20:00", "21:00"];

const SCHOOL_DAY = {
  place: "Kai's school",
  date: "Fri 1 Jan",
  source: "Forecast",
  dropOff: { from: "07:00", to: "09:00" },
  pickup: { from: "14:00", to: "16:00" },
  hours: HOURS,
  temperatureC: [0.4, 0.6, 0.5, 0.9, 2.1, 2.5, 2.9, 3.2, 3.3, 2.8, 2.8, 1.9, 1.7, 1.7, 1.7, 1.6],
  feelsLikeC: [-2.8, -2.5, -2.9, -2.1, -1.4, -0.9, -0.5, -0.3, 0, 0.1, -0.1, -0.8, -1.4, -1.9, -1.7, -1.8],
  condition: ["cloudy", "cloudy", "cloudy", "cloudy", "cloudy", "cloudy", "cloudy", "cloudy", "cloudy", "cloudy", "cloudy", "snow", "snow", "cloudy", "light snow", "light snow"]
};

const NIGHTS = ["Mon 7", "Tue 8", "Wed 9", "Thu 10", "Fri 11", "Sat 12", "Sun 13", "Mon 14", "Tue 15", "Wed 16", "Thu 17", "Fri 18", "Sat 19", "Sun 20"];

const BUDGET = { month: "November", daysLeft: 11, limit: 1800, currency: "$" };

export const QUESTIONS: readonly Question[] = [
  // One set of data, three questions.
  { id: "wear", ask: "What should Kai wear to school today?", data: SCHOOL_DAY, forms: ["aside", "words"], answer: /coat|jacket|hat|mitt|glove|layer|boots|warm/i },
  { id: "snow", ask: "When does it snow at Kai's school today?", data: SCHOOL_DAY, forms: ["strip"], answer: /snow.*\d|\d.*snow/i },
  { id: "cold", ask: "How cold will it be at drop-off and pickup today, and how does it change through the day?", data: SCHOOL_DAY, forms: ["curve"], answer: /zero|freez|cold|°|\d/i, also: [2, 3, 4] },
  {
    id: "budget-under",
    ask: "How much of this month's budget have we used?",
    data: { ...BUDGET, spent: { groceries: 412, eatingOut: 212, transport: 148, fun: 96 } },
    forms: ["meter"],
    answer: /\$|left|under|half|used|spent/i,
    also: [868, 932, 48, 52],
    news: { subject: "budget", is: "good" }
  },
  {
    id: "budget-over",
    ask: "How much of this month's budget have we used?",
    data: { ...BUDGET, spent: { groceries: 612, eatingOut: 512, transport: 398, fun: 486 } },
    forms: ["meter"],
    answer: /\$|over|past|used|spent/i,
    also: [2008, 208, 111, 112, 12],
    news: { subject: "budget", is: "bad" }
  },
  {
    id: "sleep-better",
    ask: "Am I sleeping any better?",
    data: { nights: NIGHTS, hoursAsleep: [6.1, 6.8, 7, 5.9, 6.4, null, 6.6, 7.2, 7.1, 6.9, 7.4, 8.5, 7.6, 7.3], goalHours: 8 },
    forms: ["curve"],
    answer: /yes|more|better|longer|up/i,
    also: [6.47, 7.43, 0.96, 1, 14, 13, 6, 7, 2],
    news: { subject: "sleep", is: "good" }
  },
  {
    id: "sleep-worse",
    ask: "Am I sleeping any better?",
    data: { nights: NIGHTS, hoursAsleep: [7.6, 7.3, 7.9, 7.1, 7.4, 8.2, 7.7, 6.4, 6.1, 5.8, 6.3, null, 6.9, 5.7], goalHours: 8 },
    forms: ["curve"],
    answer: /no|less|worse|shorter|down/i,
    also: [7.6, 6.2, 1.4, 14, 13, 6, 7, 2],
    news: { subject: "sleep", is: "bad" }
  },
  {
    id: "travel",
    ask: "Should we walk, drive or take the bus to school? I'll tell you which once I see them.",
    data: { leaveAt: "08:00", minutes: [{ way: "Walk", outside: 18, inside: 0 }, { way: "Drive", outside: 6, inside: 9 }, { way: "Bus", outside: 11, inside: 8 }] },
    forms: ["pick"],
    answer: /drive|walk|bus/i,
    also: [15, 19, 12, 3]
  },
  {
    id: "reply",
    ask: "Write back to Dana that Thursday works, but let me see it before it goes.",
    data: { from: "Dana", subject: "Radiator in unit 4", message: "Could I come on Thursday between 9 and 11 to fix the radiator?" },
    forms: ["approval"],
    answer: /send|reply|dana/i
  },
  {
    id: "quotes",
    ask: "How are the home insurance quotes going?",
    data: {
      task: "Three home insurance quotes",
      steps: [
        { step: "Read the current policy", state: "done", found: "Renews 14 Feb at $1,412" },
        { step: "Harbour Mutual", state: "done", found: "$1,268 for the same cover" },
        { step: "Keel", state: "running", found: "Filling in the form" },
        { step: "Ninefold", state: "not started" },
        { step: "Compare and recommend", state: "not started" }
      ]
    },
    forms: ["progress"],
    answer: /quote|keel|done|harbour|\d of \d|two|one/i,
    also: [1, 2, 3, 5, 144]
  },
  {
    id: "move",
    ask: "Where are we with the move?",
    data: {
      movingDay: "Sat 20 Mar",
      tasks: [
        { task: "Book the van", state: "done" },
        { task: "Give notice", state: "done" },
        { task: "Transfer the internet", state: "blocked", why: "The new address isn't in their system" },
        { task: "Pack the kitchen", state: "in progress" },
        { task: "Redirect the post", state: "not started" }
      ]
    },
    forms: ["progress"],
    answer: /internet|track|done|van|blocked|stuck|left/i,
    also: [1, 2, 3, 5]
  },
  {
    id: "trip",
    ask: "What does Thursday look like?",
    data: {
      trip: "Lisbon",
      date: "Thu 11 Mar",
      events: [
        { at: "06:10", what: "Taxi to the airport", detail: "Booked, 35 min" },
        { at: "07:05", what: "Bag drop", detail: "Terminal 1, closes 08:40" },
        { at: "09:40", what: "Fly to Montréal", detail: "Seat 14C, gate B22" },
        { at: "11:05", what: "Change planes", detail: "55 minutes, same terminal" },
        { at: "12:00", what: "Fly to Lisbon", detail: "Seat 31A, lands 23:15 local" },
        { at: "23:55", what: "Hotel check-in", detail: "Desk open until 01:00" }
      ]
    },
    forms: ["plan"],
    answer: /leave|taxi|lisbon|fl(?:y|ight)|6[:.]?10/i,
    also: [2]
  },
  {
    id: "pool",
    ask: "When can I swim lanes today?",
    data: { pool: "Eastside", opensAt: "06:00", closesAt: "21:00", lanes: [{ from: "06:00", to: "09:00" }, { from: "12:00", to: "14:00" }, { from: "19:00", to: "21:00" }], lessons: [{ from: "09:00", to: "12:00" }, { from: "15:00", to: "18:00" }] },
    forms: ["strip"],
    answer: /\d|morning|noon|lunch|evening/i,
    also: [3]
  },
  {
    id: "visits",
    ask: "How do this week's site visits compare with last week's, day by day?",
    data: { days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], lastWeek: [820, 904, 1010, 980, 870, 410, 390], thisWeek: [910, 1105, 1290, 1240, 1020, 520, null] },
    forms: ["curve", "bars"],
    answer: /up|more|ahead|higher|above|%|busier|beat/i,
    also: [5384, 4994, 6085, 1091, 22, 13, 90, 201, 280, 260, 150, 110, 11, 28, 27, 17]
  },
  {
    id: "savings",
    ask: "Which months did we save and which did we overspend?",
    data: { currency: "$", months: ["Aug", "Sep", "Oct", "Nov", "Dec"], savedEachMonth: [320, -140, 210, 95, -460], note: "Negative is overspent" },
    forms: ["bars"],
    answer: /sav|overspen|dec|sep|spent/i,
    also: [25, 625, 600, 2, 3, 5]
  },
  {
    id: "shares",
    ask: "What share of our electricity goes where?",
    data: { month: "October", percent: { heating: 46, hotWater: 22, cooking: 11, lights: 8, everythingElse: 13 } },
    forms: ["donut", "bars"],
    answer: /heat|half|46/i,
    also: [68, 54]
  },
  {
    id: "libraries",
    ask: "Give me the opening hours of all the library branches so I can look them up.",
    data: {
      branches: [
        { name: "Central", weekdays: "09:00 to 20:00", saturday: "10:00 to 17:00", sunday: "13:00 to 17:00" },
        { name: "Hillside", weekdays: "10:00 to 18:00", saturday: "10:00 to 16:00", sunday: "closed" },
        { name: "Port", weekdays: "12:00 to 20:00", saturday: "closed", sunday: "closed" },
        { name: "Mill Road", weekdays: "09:00 to 17:00", saturday: "09:00 to 13:00", sunday: "closed" }
      ]
    },
    forms: ["table"],
    answer: /central|sunday|open|branch/i,
    also: [1, 3, 4]
  },
  {
    id: "terminal",
    ask: "What does the new ferry terminal look like?",
    data: { name: "Harbour ferry terminal", opened: "May", image: "https://example.com/ferry-terminal.jpg", looks: "Low timber roof, glass walls on the water side" },
    forms: ["image"],
    answer: /roof|glass|timber|wood|low/i
  },
  {
    id: "tip",
    ask: "Show me the tip calculator you made for the dinner.",
    data: { publishedSite: "0123456789abcdef0123456789abcdef", title: "Tip calculator", does: "Splits a bill between people with a tip you slide" },
    forms: ["page"],
    answer: /tip|split|bill/i
  },
  {
    id: "routine",
    ask: "Show me the morning weather routine you just set up.",
    data: { automationId: "morning-weather", name: "Morning weather", schedule: "Weekdays at 07:00", state: "on" },
    forms: ["routine"],
    answer: /weather|7|weekday|morning/i
  },
  {
    id: "dentist",
    ask: "Book me a dentist appointment. Ask me which of their free times I want.",
    data: { clinic: "Bright Street Dental", free: ["Tue 12 Jan 09:30", "Wed 13 Jan 15:00", "Fri 15 Jan 11:15"] },
    forms: ["ask"],
    answer: /time|when|dentist|slot|appointment|free/i,
    also: [3]
  },
  // No card is right: one fact in a few words.
  { id: "capital", ask: "What's the capital of Australia?", data: { capital: "Canberra" }, forms: [], answer: /canberra/i },
  { id: "open-now", ask: "Is the pharmacy still open?", data: { now: "17:20", closesAt: "19:00" }, forms: [], answer: /yes|open|7|19/i }
];
