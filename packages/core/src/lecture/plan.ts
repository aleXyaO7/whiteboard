import type { LLMProvider, Message } from "../llm/types.js";
import { structureInstructions } from "../teaching/style.js";

export interface Segment {
  /** "s1", "s2", ... assigned here, never taken from the model. */
  id: string;
  title: string;
  /** What the student should get out of this segment. Markdown + LaTeX. */
  goal: string;
  /** 1-based, inclusive, inside the chapter's range. */
  pages: { start: number; end: number };
  /** Points to write on the board while teaching it. Markdown + LaTeX. */
  board: string[];
}

export interface PlanDraft {
  title: string;
  segments: Segment[];
}

export class PlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlanError";
  }
}

export const MIN_SEGMENTS = 3;
export const MAX_SEGMENTS = 12;
const MAX_TITLE = 120;
const MAX_GOAL = 400;
const MAX_BOARD_ITEMS = 8;
const MAX_BOARD_ITEM = 500;

/** LaTeX commands whose first letter is also a JSON escape letter (n r t b f). */
const LATEX_ON_ESCAPE = new Set(
  (
    "nabla ne neq neg ni not notin nu nmid nleq ngeq nexists newline nparallel nsubseteq " +
    "rho right rightarrow rightharpoonup rangle rceil rfloor rbrace rm rvert rVert " +
    "theta tau times text textbf textit textrm to tan tanh top triangle tilde tfrac therefore tbinom " +
    "beta bar binom big bigg bigl bigr bigcup bigcap bigoplus bigotimes bigvee bigwedge bmod boldsymbol bf bot bullet backslash begin " +
    "frac forall flat frown"
  ).split(" "),
);

const BACKSLASH = "\\";

/**
 * Models often write LaTeX in JSON strings with one backslash (\frac). JSON.parse would read
 * \f as a form feed and \t as a tab, silently corrupting the formula, and \( or \alpha make
 * the JSON invalid. This scans escapes left to right and doubles a backslash that starts a
 * LaTeX command or an invalid escape. Real escapes are kept: \\, \", \/, \uXXXX, and
 * \n \r \t \b \f when the letters after them are not a known LaTeX command.
 */
function repairLatexEscapes(json: string): string {
  let out = "";
  for (let i = 0; i < json.length; i++) {
    const ch = json[i]!;
    if (ch !== BACKSLASH) {
      out += ch;
      continue;
    }
    const next = json[i + 1] ?? "";
    if (next === BACKSLASH || next === '"' || next === "/") {
      out += ch + next;
      i++;
    } else if (next === "u" && /^[0-9a-fA-F]{4}$/.test(json.slice(i + 2, i + 6))) {
      out += json.slice(i, i + 6);
      i += 5;
    } else if (next !== "" && "nrtbf".includes(next)) {
      const word = /^[A-Za-z]+/.exec(json.slice(i + 1))![0];
      out += LATEX_ON_ESCAPE.has(word) ? BACKSLASH + BACKSLASH : BACKSLASH;
    } else {
      out += BACKSLASH + BACKSLASH; // a LaTeX command (\alpha) or an invalid escape (\( \, ): keep it literally
    }
  }
  return out;
}

/** Parses the first valid JSON object in `raw`, skipping braces in prose around it. */
function firstJsonObject(raw: string): unknown {
  const to = raw.lastIndexOf("}");
  let lastError: Error | null = null;
  let tries = 0;
  for (let from = raw.indexOf("{"); from >= 0 && from < to && tries < 20; from = raw.indexOf("{", from + 1), tries++) {
    try {
      return JSON.parse(repairLatexEscapes(raw.slice(from, to + 1)));
    } catch (e) {
      lastError = e as Error;
    }
  }
  if (!lastError) throw new PlanError("reply has no JSON object");
  throw new PlanError(`reply is not valid JSON (${lastError.message})`);
}

function text(v: unknown, max: number, what: string): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s) throw new PlanError(`${what} is missing`);
  return s.slice(0, max);
}

function page(v: unknown, what: string): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n)) throw new PlanError(`${what} is not a page number`);
  return Math.round(n);
}

/** Reads a model reply into a plan. Pages are clamped into `range`. Throws PlanError when unusable. */
export function parsePlan(raw: string, range: { start: number; end: number }): PlanDraft {
  const obj = firstJsonObject(raw);
  if (!obj || typeof obj !== "object") throw new PlanError("reply is not a JSON object");
  const o = obj as { title?: unknown; segments?: unknown };

  const title = text(o.title, MAX_TITLE, "plan title");
  if (!Array.isArray(o.segments)) throw new PlanError("segments is not a list");
  if (o.segments.length < MIN_SEGMENTS || o.segments.length > MAX_SEGMENTS) {
    throw new PlanError(`plan has ${o.segments.length} segments; it needs ${MIN_SEGMENTS} to ${MAX_SEGMENTS}`);
  }

  const clamp = (n: number) => Math.min(range.end, Math.max(range.start, n));
  const segments = o.segments.map((s: unknown, i): Segment => {
    const n = i + 1;
    if (!s || typeof s !== "object") throw new PlanError(`segment ${n} is not an object`);
    const x = s as { title?: unknown; goal?: unknown; pages?: unknown; board?: unknown };
    const p = (x.pages && typeof x.pages === "object" ? x.pages : {}) as { start?: unknown; end?: unknown };
    let start = clamp(page(p.start, `segment ${n} start`));
    let end = clamp(page(p.end, `segment ${n} end`));
    if (start > end) [start, end] = [end, start];
    const board = (Array.isArray(x.board) ? x.board : [])
      .filter((b): b is string => typeof b === "string" && b.trim() !== "")
      .slice(0, MAX_BOARD_ITEMS)
      .map((b) => b.trim().slice(0, MAX_BOARD_ITEM));
    return {
      id: `s${n}`,
      title: text(x.title, MAX_TITLE, `segment ${n} title`),
      goal: text(x.goal, MAX_GOAL, `segment ${n} goal`),
      pages: { start, end },
      board,
    };
  });
  return { title, segments };
}

export interface PlanInput {
  chapterTitle: string;
  startPage: number;
  endPage: number;
  /** `[Page n]` blocks of the chapter, already capped to fit a prompt. */
  material: string;
}

const SYSTEM =
  "You plan a lecture that teaches one textbook chapter, the way a lecturer would at a whiteboard.\n" +
  "Reply with only a JSON object, no prose, in this shape:\n" +
  '{"title": string, "segments": [{"title": string, "goal": string, "pages": {"start": number, "end": number}, "board": [string]}]}\n' +
  `- ${MIN_SEGMENTS} to ${MAX_SEGMENTS} segments, in teaching order: motivation and prerequisites first, then ideas, worked examples, and a recap.\n` +
  "- goal: one sentence on what the student should be able to do after the segment.\n" +
  "- pages: the source pages the segment covers, inside the chapter's page range.\n" +
  `- board: up to ${MAX_BOARD_ITEMS} short points or equations to write on the board, in Markdown with LaTeX ($...$ inline, $$...$$ display).\n` +
  "- In JSON strings, escape every LaTeX backslash as \\\\ (write \\\\frac, not \\frac).\n\n" +
  structureInstructions();

/** Asks the model for a plan, retrying once if the reply is unusable. */
export async function generatePlan(provider: LLMProvider, input: PlanInput, opts: { signal?: AbortSignal } = {}): Promise<PlanDraft> {
  const range = { start: input.startPage, end: input.endPage };
  const messages: Message[] = [
    { role: "system", content: SYSTEM },
    {
      role: "user",
      content:
        `Chapter: ${input.chapterTitle} (pages ${input.startPage}-${input.endPage})\n\n` +
        `<chapter_text>\n${input.material}</chapter_text>`,
    },
  ];
  let lastError: PlanError | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const reply = await provider.complete({ messages, maxTokens: 3000, temperature: 0.2, signal: opts.signal });
    try {
      return parsePlan(reply, range);
    } catch (e) {
      if (!(e instanceof PlanError)) throw e;
      lastError = e;
      messages.push(
        { role: "assistant", content: reply.slice(0, 4000) },
        { role: "user", content: `That reply could not be used: ${e.message}. Reply again with only the JSON object.` },
      );
    }
  }
  throw lastError!;
}
