/**
 * Teaching rules for lecture prompts, as data. Written in our own words from the habits in
 * docs/teaching-habits.md; no lecture text is reused. Core rules apply to every course;
 * family rules are added for the subject families a course is tagged with.
 */

export const FAMILIES = [
  { id: "proof-maths", label: "Maths, proof-based" },
  { id: "computational-maths", label: "Maths, computational and applied" },
  { id: "sciences", label: "Sciences" },
  { id: "computing", label: "Computing" },
  { id: "social-sciences", label: "Social sciences" },
  { id: "humanities", label: "Humanities" },
] as const;

export type Family = (typeof FAMILIES)[number]["id"];

const FAMILY_IDS = new Set<string>(FAMILIES.map((f) => f.id));

export function isFamily(x: unknown): x is Family {
  return typeof x === "string" && FAMILY_IDS.has(x);
}

/** Known families only, deduplicated, in FAMILIES order. */
export function normalizeFamilies(raw: unknown): Family[] {
  const given = new Set(Array.isArray(raw) ? raw.filter(isFamily) : []);
  return FAMILIES.map((f) => f.id).filter((id) => given.has(id));
}

/** Rules that shape the order of a lecture; the planner gets these. */
export const STRUCTURE_RULES = [
  "Open each topic with the question it answers, a puzzle, or a case that fails without it; the definition or method comes after.",
  "Connect to what came before: recap the one earlier idea the new one builds on.",
  "Start with the simplest or most familiar case and add complexity in named steps; examples before general theory.",
  "Carry one running example through the chapter where the material allows it.",
  "Pair key ideas with an example and a contrasting non-example.",
  "End with a short recap and what comes next.",
];

export const CORE_RULES = [
  "Start with the question, not the answer: open with the question, puzzle or failing case that motivates the idea.",
  "Connect to what came before. Name earlier results instead of re-deriving them.",
  "Give each key idea three ways: precisely, in plain words, and as a concrete case or number. Define terms before using them.",
  "Pair examples with contrasts: an example and a non-example, or two near-identical cases where one works and one fails.",
  "Simplest case first, then add complexity one named step at a time.",
  "Keep one running example where possible, changing one thing at a time.",
  "Signpost: say where the segment is going, give the lesson of each part, and close with what comes next.",
  "Rank importance out loud: say what matters, what is routine, and flag the hard step.",
  "Predict mistakes: name the common misconception or slip where it happens and correct it.",
  "State assumptions, point to where each is used, and show what breaks without it.",
  "When a tempting wrong argument or rival view exists, state it at its strongest, then show where it fails.",
  "Make the abstract concrete with scale, comparisons, or a short analogy that actually fits.",
  "Be honest about limits: mark simplifications, skipped rigour and open questions; separate opinion from fact.",
  "For a procedure, justify it once, then give a short numbered recipe with a check at each step.",
];

const FAMILY_RULES: Record<Family, string[]> = {
  "proof-maths": [
    "Read each definition with its quantifiers in order; negate it step by step and name the failing witness.",
    "Before a proof, rewrite the goal in terms of definitions and announce the proof method.",
    "Show the scratch work that finds a constant first, then the clean proof, labelled as such. No constant appears from nowhere.",
    "Justify each line by the definition or result it uses; say which facts are assumed and which come later.",
  ],
  "computational-maths": [
    "When several methods or views exist, name the one you use and why; choose the view in which the answer is obvious.",
    "Give the shape or size of the answer first, then the procedure.",
    "Check every result: substitute back, test special cases, check units or dimensions.",
    "For applied problems, derive the equation from the situation and say what the solution does over time.",
    "Order cases by difficulty and tie each to a behaviour; show how to lay out the working.",
  ],
  sciences: [
    "Ask how we know: give the evidence or experiment behind a claim and what would decide between rival models.",
    "Derive from first principles rather than presenting formulas to memorise; then say what each term means physically.",
    "State when a result holds and what happens outside those conditions.",
    "Compare magnitudes: say which effect dominates and by how much.",
    "Use a thought experiment where the student predicts the outcome first.",
  ],
  computing: [
    "Present the naive solution first, measure it, show where it wastes work, then give the minimal fix.",
    "Trace a small input for intuition, then switch to a general argument such as an invariant or induction.",
    "Say what each piece means in words before its formula or code.",
    "Choose example data so each value tests a different branch; link a new method to an old one it resembles.",
  ],
  "social-sciences": [
    "Say why the topic matters to the student.",
    "Build the model piece by piece and ask what is still missing.",
    "Hold the structure fixed and change one variable to show how the answer moves; explain the mechanism.",
    "Back claims with data, state the model's assumptions and where they break, and label opinions as opinions.",
    "Explain every piece of jargon.",
  ],
  humanities: [
    "Name the popular view and who held it, then test it against evidence.",
    "Work from primary sources: who wrote them, when, and for whom they speak.",
    "Sharpen a vague question into a precise one and break big questions into ordered sub-questions.",
    "Test a definition or claim against a counterexample, then revise it.",
    "Present difficult views from the inside before judging; hedge where scholars disagree.",
  ],
};

const bullets = (rules: readonly string[]) => rules.map((r) => `- ${r}`).join("\n");

/** Teaching rules for a lecture prompt: the core rules, then those of each family. */
export function styleInstructions(families: readonly Family[] = []): string {
  let out = `Teach the way an excellent lecturer does:\n${bullets(CORE_RULES)}\n`;
  for (const f of normalizeFamilies(families)) {
    const label = FAMILIES.find((x) => x.id === f)!.label;
    out += `\nFor ${label.toLowerCase()}:\n${bullets(FAMILY_RULES[f])}\n`;
  }
  return out;
}

/** Ordering rules for the lecture planner. */
export function structureInstructions(): string {
  return `Order the lecture the way an excellent lecturer would:\n${bullets(STRUCTURE_RULES)}\n`;
}
