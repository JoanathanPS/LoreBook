import type { QuizQuestion, RecallQuestion } from "@/lib/ai/generate";
import type { GradingAttempt } from "@/lib/grade/types";
import type { VivaReport } from "@/lib/viva/types";

/**
 * Sample study material for the signed-out demo at /try, written from the
 * demo course's own source (OpenStax University Physics Vol. 2, ch. 1-4,
 * CC BY 4.0). Page numbers are pages of that uploaded PDF, the same ones the
 * demo chat cites. Nothing here calls AI or the database.
 *
 * `station` matches a line-map station by name (see scripts/seed-demo.ts). If
 * the map is redrawn with other names, the quiz still works but won't fill it.
 */

const TEMPERATURE = "Temperature and Thermal Equilibrium";
const HEAT = "Heat Capacity and Internal Energy";
const PHASE = "Phase Changes and Latent Heat";
const TRANSFER = "Heat Transfer Mechanisms";
const GASES = "Kinetic Molecular Theory and Ideal Gases";
const FIRST_LAW = "Thermodynamic Processes and the First Law";
const ENTROPY = "Entropy, Heat Engines, and Refrigerators";

export const DEMO_CARDS = [
  {
    topic: TEMPERATURE,
    front: "What does the zeroth law of thermodynamics say?",
    back: "If A is in equilibrium with B, and B with C, then A is in equilibrium with C. It is why thermometers work.",
  },
  {
    topic: HEAT,
    front: "\\(Q = mc\\Delta T\\): when does it not apply?",
    back: "During a phase change. Heat goes in, but the temperature stays the same.",
  },
  {
    topic: PHASE,
    front: "Ice is melting at 0 °C and you keep heating it. What happens to its temperature?",
    back: "Nothing, until all the ice has melted. Each kilogram takes 333 kJ to melt.",
  },
  {
    topic: TRANSFER,
    front: "Why does a tile floor feel colder than a carpet in the same room?",
    back: "They are at the same temperature. Tile conducts heat away from your foot faster.",
  },
  {
    topic: FIRST_LAW,
    front: "State the first law, with its signs.",
    back: "\\(\\Delta E_{int} = Q - W\\). \\(Q\\) is positive when heat is added. \\(W\\) is positive when the system does work.",
  },
  {
    topic: ENTROPY,
    front: "What is the efficiency of a Carnot engine?",
    back: "\\(e = 1 - T_c / T_h\\), with both temperatures in kelvin.",
  },
].map((c, i) => ({ ...c, id: `demo-card-${i}` }));

export const DEMO_QUIZ: Array<QuizQuestion & { station: string }> = [
  {
    station: FIRST_LAW,
    prompt: "A gas absorbs 500 J of heat and does 200 J of work. How much does its internal energy change?",
    choices: ["+700 J", "+300 J", "−300 J", "+200 J"],
    correctIndex: 1,
    explanation: "\\(\\Delta E_{int} = Q - W = 500 - 200 = 300\\) J. The work leaves the gas, so you subtract it. (p. 111)",
  },
  {
    station: PHASE,
    prompt: "You slowly heat a mix of ice and water at 0 °C. What happens to its temperature while some ice is left?",
    choices: ["It rises steadily", "It falls a little", "It stays at 0 °C", "It jumps to 4 °C"],
    correctIndex: 2,
    explanation: "The heat goes into melting the ice, so the temperature stays at 0 °C until the ice is gone. (p. 23)",
  },
  {
    station: ENTROPY,
    prompt: "What is the best possible efficiency of an engine working between 500 K and 300 K?",
    choices: ["30%", "40%", "60%", "100%"],
    correctIndex: 1,
    explanation: "\\(e = 1 - T_c/T_h = 1 - 300/500 = 0.4\\). Real engines get less than this. (p. 151)",
  },
  {
    station: GASES,
    prompt: "The absolute temperature of an ideal gas becomes 4 times higher. What happens to the rms speed of its molecules?",
    choices: ["It stays the same", "It doubles", "It becomes 4 times higher", "It becomes 16 times higher"],
    correctIndex: 1,
    explanation: "\\(v_{rms} = \\sqrt{3RT/M}\\), so the speed goes up with the square root of \\(T\\), and \\(\\sqrt{4} = 2\\). (p. 76)",
  },
  {
    station: TRANSFER,
    prompt: "Why does fur keep an animal warm?",
    choices: [
      "Fur makes its own heat",
      "Fur is a good conductor",
      "It traps air in small pockets, which carry heat very slowly",
      "It stops all radiation",
    ],
    correctIndex: 2,
    explanation: "Air conducts heat poorly, and the pockets are too small for convection to get going. (p. 38)",
  },
];

export const DEMO_REEL: {
  title: string;
  cards: Array<{ hook: string; body: string; visual_hint: string | null }>;
  recall: RecallQuestion[];
} = {
  title: "Why no engine is 100% efficient",
  cards: [
    {
      hook: "This lawn mower wastes 75% of its heat",
      body: "It is rated 25% efficient. For every 4 joules of heat it takes in, 1 becomes work and 3 go into the air.",
      visual_hint: "Heat engines",
    },
    {
      hook: "Every engine needs a hot side and a cold side",
      body: "Heat flows from hot to cold. The engine takes some of it as work on the way.",
      visual_hint: "Hot → engine → cold",
    },
    {
      hook: "You can't get out more than you put in",
      body: "Work out equals heat in, minus the heat dumped on the cold side. That is the first law.",
      visual_hint: "First law",
    },
    {
      hook: "You can't even break even",
      body: "An engine that runs in a cycle can never turn all its heat into work. That is the second law.",
      visual_hint: "Second law",
    },
    {
      hook: "Carnot worked out the limit",
      body: "Best efficiency = 1 − cold ÷ hot, in kelvin. Between 500 K and 300 K, that is 40%.",
      visual_hint: "e = 1 − Tc / Th",
    },
  ],
  recall: [
    { statement: "An engine with no friction could be 100% efficient.", isTrue: false },
    { statement: "The Carnot limit depends only on the two temperatures.", isTrue: true },
    { statement: "An engine's work equals all the heat it takes in.", isTrue: false },
  ],
};

export interface DemoMockQuestion {
  topic: string;
  question: string;
  marks: number;
  markScheme: string[];
  page: number;
}

export const DEMO_MOCK: DemoMockQuestion[] = [
  {
    topic: "First law",
    question: "State the first law of thermodynamics and explain the sign of each term.",
    marks: 3,
    markScheme: [
      "Writes \\(\\Delta E_{int} = Q - W\\)",
      "\\(Q\\) is positive when heat is added to the system",
      "\\(W\\) is positive when the system does work",
    ],
    page: 111,
  },
  {
    topic: "Heat engines",
    question: "An engine absorbs 800 J from a hot reservoir and dumps 600 J to a cold one in each cycle. Find the work done and the efficiency.",
    marks: 2,
    markScheme: ["\\(W = Q_h - Q_c = 200\\) J", "\\(e = W/Q_h = 200/800 = 25\\%\\)"],
    page: 144,
  },
  {
    topic: "Entropy",
    question: "An ideal gas expands freely into a vacuum inside an insulated box. Explain why its entropy goes up even though no heat enters.",
    marks: 3,
    markScheme: [
      "The process is irreversible",
      "Picks a reversible path between the same states: a slow isothermal expansion",
      "\\(\\Delta S = nR\\ln(V_2/V_1)\\), which is positive because \\(V_2 > V_1\\)",
    ],
    page: 163,
  },
];

const DOC = "OpenStax University Physics Vol. 2";
const cite = (pageRef: number) => ({
  chunkId: "",
  documentId: "",
  documentTitle: DOC,
  pageRef,
  timestampRef: null,
});

/** The handwritten answer shown next to its marking. */
export const DEMO_ANSWER_LINES = [
  "Efficiency  e = 1 − Tc/Th",
  "= 1 − 300/600 = 0.5 = 50%",
  "Work = e × Qh = 0.5 × 1000 = 500 J",
  "Qc = 500",
  "Real engines can't do better",
  "because of friction.",
];

export const DEMO_MARKING: GradingAttempt = {
  id: "demo-marking",
  question:
    "A Carnot engine works between 600 K and 300 K and absorbs 1000 J of heat in each cycle. Find its efficiency, the work it does, and the heat it rejects. Why can't a real engine do better? (5 marks)",
  answerTranscript: DEMO_ANSWER_LINES.join("\n"),
  awardedMarks: 3.5,
  maxMarks: 5,
  summary: "Your numbers are right. You lost marks on the last part: friction is not why the limit exists.",
  feedback: [
    {
      step: "Efficiency",
      verdict: "correct",
      marksAwarded: 2,
      marksAvailable: 2,
      explanation: "Right formula, temperatures in kelvin, and the right value.",
      citation: cite(151),
    },
    {
      step: "Work done",
      verdict: "correct",
      marksAwarded: 1,
      marksAvailable: 1,
      explanation: "500 J, with working.",
      citation: cite(144),
    },
    {
      step: "Heat rejected",
      verdict: "partial",
      marksAwarded: 0.5,
      marksAvailable: 1,
      explanation: "The value is right, but there is no unit and no working. Write \\(Q_c = Q_h - W = 1000 - 500 = 500\\) J.",
      citation: cite(144),
    },
    {
      step: "Why real engines can't do better",
      verdict: "missing",
      marksAwarded: 0,
      marksAvailable: 1,
      explanation:
        "Even with no friction, no engine can beat this limit. It comes from the second law: some heat always goes to the cold reservoir.",
      citation: cite(147),
    },
  ],
  structure: {
    size: "medium",
    checks: [
      { part: "definition", label: "Definition / intro", status: "missing", note: "One line on what a Carnot engine is." },
      { part: "points", label: "Working", status: "done", note: "Clear steps for the first two parts." },
      { part: "conclusion", label: "One-line conclusion", status: "weak", note: "The reason given is not the main one." },
    ],
    tip: "Name the second law in the last part. That is where the mark is.",
  },
  sourceDocumentId: null,
  createdAt: "2026-01-01T00:00:00.000Z",
};

export const DEMO_MODEL_ANSWER = `A Carnot engine is a reversible engine that works between two fixed temperatures.

**Efficiency:** \\(e = 1 - T_c/T_h = 1 - 300/600 = 0.5\\), so 50%.

**Work done:** \\(W = eQ_h = 0.5 \\times 1000 = 500\\) J.

**Heat rejected:** \\(Q_c = Q_h - W = 1000 - 500 = 500\\) J.

**Why not better:** by the second law, no engine between two reservoirs can beat a reversible one. Real engines are not reversible, so they do worse.`;

interface DemoTurn {
  topic: string;
  kind: "main" | "probe" | "harder";
  question: string;
  answer: string;
  score: number;
  verdict: "strong" | "partial" | "weak";
  missed: string[];
  claim?: { quote: string; correction: string; source: number };
}

const VIVA_PAGES = [111, 119, 157, 147];
const TURNS: DemoTurn[] = [
  {
    topic: "First law",
    kind: "main",
    question: "State the first law and tell me what each sign means.",
    answer:
      "Um, the change in internal energy is Q minus W. Q is positive when heat goes in, and W is positive when, uh, the gas does work.",
    score: 5,
    verdict: "strong",
    missed: [],
  },
  {
    topic: "First law",
    kind: "harder",
    question: "Good. So what happens to the temperature if the gas expands and no heat gets in?",
    answer: "It goes down, because the gas uses its own energy to do the work.",
    score: 4,
    verdict: "strong",
    missed: ["The name for it: adiabatic expansion"],
  },
  {
    topic: "Entropy",
    kind: "main",
    question: "Can entropy ever decrease?",
    answer: "No, never. Entropy always increases.",
    score: 2,
    verdict: "partial",
    missed: ["One part of a system can lose entropy if the rest gains at least as much"],
    claim: {
      quote: "Entropy always increases",
      correction:
        "The total entropy of a closed system never decreases. One part of it can, like water freezing in a freezer, as long as the rest makes up for it.",
      source: 2,
    },
  },
  {
    topic: "Heat engines",
    kind: "main",
    question: "Why can't a heat engine be 100% efficient?",
    answer: "Um, because of friction, like, some energy is always lost.",
    score: 1,
    verdict: "weak",
    missed: ["Some heat must go to the cold reservoir in every cycle", "This is the second law, and it holds even without friction"],
    claim: {
      quote: "because of friction",
      correction: "The second law forbids it even for an engine with no friction. Heat from one source can't all become work in a cycle.",
      source: 3,
    },
  },
];

const PER_QUESTION = 5;
const FILLERS = ["um", "uh", "like"];
const said = TURNS.flatMap((t) => t.answer.toLowerCase().match(/[a-z']+/g) ?? []);
const fillerWords = Object.fromEntries(
  FILLERS.map((f) => [f, said.filter((w) => w === f).length] as const).filter(([, n]) => n > 0),
);
const topicNames = [...new Set(TURNS.map((t) => t.topic))];

export const DEMO_VIVA = {
  minutes: 5,
  sources: VIVA_PAGES.map((pageRef, index) => ({ index, documentId: "", documentTitle: DOC, pageRef, timestampRef: null })),
  report: {
    score: TURNS.reduce((s, t) => s + t.score, 0),
    max: TURNS.length * PER_QUESTION,
    summary: "You know the first law well and explain it in your own words. The second law needs work: you blamed friction for a limit that has nothing to do with it.",
    strongest: ["First law and its signs", "Explaining why a gas cools as it expands"],
    weakest: ["What the second law says about engines", "Entropy of a part compared with the whole"],
    practise: ["Say the Kelvin statement in one sentence", "Explain why a freezer doesn't break the second law"],
    topics: topicNames.map((topic) => {
      const turns = TURNS.filter((t) => t.topic === topic);
      return { topic, score: turns.reduce((s, t) => s + t.score, 0), max: turns.length * PER_QUESTION };
    }),
    claims: TURNS.flatMap((t) => (t.claim ? [{ ...t.claim, topic: t.topic }] : [])),
    speech: {
      answers: TURNS.length,
      words: said.length,
      fillers: Object.values(fillerWords).reduce((a, b) => a + b, 0),
      fillerWords,
    },
  } satisfies VivaReport,
  turns: TURNS.map((t, i) => ({
    id: `demo-turn-${i}`,
    topic: t.topic,
    kind: t.kind,
    question: t.question,
    answer: t.answer,
    score: t.score,
    max: PER_QUESTION,
    userScore: null,
    userFeedback: null,
    evaluation: {
      verdict: t.verdict,
      score: t.score,
      max: PER_QUESTION,
      hit: [],
      missed: t.missed,
      claims: t.claim ? [t.claim] : [],
      next: "next" as const,
      remark: "",
    },
  })),
};
