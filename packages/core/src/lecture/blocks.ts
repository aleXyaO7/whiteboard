/**
 * Lecture board protocol.
 *
 * The model writes plain text, one block per "@kind" line. We avoid JSON for the blocks because
 * LaTeX is full of backslashes that models routinely fail to escape ("\theta" silently becomes a tab).
 *
 *   @title Convex functions
 *   @text A function is convex when $f(\theta x+(1-\theta)y)\le\theta f(x)+(1-\theta)f(y)$.
 *   @equation
 *   f(y) \ge f(x) + \nabla f(x)^T (y-x)
 *   @graph Tangent lines lie below the curve
 *   {"xmin":-2,"xmax":2,"curves":[{"f":"x^2","label":"f(x)=x^2"}]}
 *
 * Only @graph bodies are JSON, and their expressions are plain ASCII math with no backslashes.
 */

export const TEXT_KINDS = [
  "title", "section", "text", "intuition", "equation", "definition", "theorem", "proof", "example", "takeaway",
] as const;
export type TextKind = (typeof TEXT_KINDS)[number];

export interface GraphCurve { f: string; label?: string; dash?: boolean }
export interface GraphPoint { x: number; y: number; label?: string }
export interface GraphSegment { x1: number; y1: number; x2: number; y2: number; label?: string }
export interface Graph {
  xmin: number;
  xmax: number;
  ymin?: number;
  ymax?: number;
  /** Shown under the figure. */
  caption?: string;
  curves: GraphCurve[];
  points: GraphPoint[];
  segments: GraphSegment[];
}

export type LectureBlock =
  | { kind: TextKind; label?: string; body: string }
  | { kind: "graph"; label?: string; graph: Graph };

const KINDS = new Set<string>([...TEXT_KINDS, "graph"]);
const HEADER = /^@([a-z]+)(?:[ \t]+(.*))?$/;
const MAX_BLOCKS = 200;
const MAX_BODY = 4000;
const MAX_LABEL = 200;
const LABELED = new Set<string>(["definition", "theorem", "proof", "example", "graph"]);

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 1e6;
const str = (v: unknown, max: number): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined;

/** Returns a clean graph, or null if the JSON cannot be drawn. */
export function sanitizeGraph(raw: unknown): Graph | null {
  if (!raw || typeof raw !== "object") return null;
  const g = raw as Record<string, unknown>;
  if (!num(g.xmin) || !num(g.xmax) || g.xmax <= g.xmin) return null;
  const out: Graph = { xmin: g.xmin, xmax: g.xmax, curves: [], points: [], segments: [] };
  const caption = str(g.caption, 120);
  if (caption) out.caption = caption;
  if (num(g.ymin) && num(g.ymax) && g.ymax > g.ymin) {
    out.ymin = g.ymin;
    out.ymax = g.ymax;
  }
  for (const c of Array.isArray(g.curves) ? g.curves.slice(0, 6) : []) {
    const f = str(c?.f, 200);
    if (f) out.curves.push({ f, label: str(c.label, 80), dash: c.dash === true });
  }
  for (const p of Array.isArray(g.points) ? g.points.slice(0, 20) : []) {
    if (num(p?.x) && num(p?.y)) out.points.push({ x: p.x, y: p.y, label: str(p.label, 60) });
  }
  for (const s of Array.isArray(g.segments) ? g.segments.slice(0, 12) : []) {
    if (num(s?.x1) && num(s?.y1) && num(s?.x2) && num(s?.y2)) {
      out.segments.push({ x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, label: str(s.label, 60) });
    }
  }
  return out.curves.length || out.points.length || out.segments.length ? out : null;
}

/** Strips $$…$$ or \[…\] that models wrap around display equations. */
function bareEquation(body: string): string {
  let b = body.trim();
  const m = /^\$\$([\s\S]*)\$\$$/.exec(b) ?? /^\\\[([\s\S]*)\\\]$/.exec(b);
  if (m) b = m[1]!.trim();
  return b;
}

/** Feed streamed text with `push`, call `end` when the stream finishes. Blocks come out in order. */
export class LectureParser {
  private buf = "";
  private cur: { kind: string; label: string; lines: string[] } | null = null;
  private count = 0;
  /** Blocks that were unusable (bad graph JSON, empty body, too many). */
  dropped = 0;

  constructor(private readonly onBlock: (b: LectureBlock) => void) {}

  push(chunk: string): void {
    this.buf += chunk;
    let nl: number;
    while ((nl = this.buf.indexOf("\n")) >= 0) {
      this.line(this.buf.slice(0, nl).replace(/\r$/, ""));
      this.buf = this.buf.slice(nl + 1);
    }
  }

  end(): void {
    if (this.buf) this.line(this.buf.replace(/\r$/, ""));
    this.buf = "";
    this.flush();
  }

  private line(text: string): void {
    if (/^\s*```/.test(text)) return; // stray code fences
    const m = HEADER.exec(text.trim());
    if (m && KINDS.has(m[1]!)) {
      this.flush();
      this.cur = { kind: m[1]!, label: (m[2] ?? "").trim(), lines: [] };
      return;
    }
    this.cur?.lines.push(text);
  }

  private flush(): void {
    const cur = this.cur;
    this.cur = null;
    if (!cur) return;
    if (this.count >= MAX_BLOCKS) return void this.dropped++;
    let label: string | undefined = cur.label.slice(0, MAX_LABEL) || undefined;
    let body = cur.lines.join("\n").trim();

    if (cur.kind === "graph") {
      let graph: Graph | null = null;
      try {
        graph = sanitizeGraph(JSON.parse(body.replace(/^json\s*/i, "")));
      } catch {
        /* dropped below */
      }
      if (!graph) return void this.dropped++;
      this.count++;
      return this.onBlock({ kind: "graph", label, graph });
    }

    // For unlabeled kinds the text after "@kind" on the same line is the body, not a label.
    if (!LABELED.has(cur.kind) && label) {
      body = body ? `${label}\n${body}` : label;
      label = undefined;
    }
    if (cur.kind === "equation") body = bareEquation(body);
    body = body.slice(0, MAX_BODY);
    if (!body) return void this.dropped++;
    this.count++;
    this.onBlock({ kind: cur.kind as TextKind, label, body });
  }
}

export const LECTURE_FORMAT = `Write the lecture as a sequence of blocks. Each block starts with a line "@kind" and the block's content follows (the same line or the lines after it). Output only blocks: no preface, no code fences, no markdown.

Block kinds:
@title <one line>            the lecture title, exactly once, first
@section <one line>          a new part of the lecture
@text <prose>                a few sentences, spoken as a lecturer would write on a board
@intuition <prose>           the plain-language idea or picture behind the formal statement
@equation                    then the LaTeX of ONE display equation on the next lines, no $ delimiters
@definition <name>           then the definition as prose with inline math
@theorem <name>              then the statement as prose with inline math
@proof <short label>         then a proof sketch or key step as prose with inline math
@example <short label>       then a worked example
@takeaway <prose>            a one-sentence summary of the section
@graph <caption>             then ONE line of JSON, see below

Rules:
- Inline math is $...$ in LaTeX. Never use $$ or \\[ \\]; use an @equation block for display math.
- One idea per block. Build the lecture in order: motivation, definitions, theorems, intuition, examples, takeaways. Put an @equation right after the sentence that introduces it.
- Aim for 20 to 40 blocks, 1 to 4 sentences each. Do not paste long passages from the source; teach it.
- Graphs illustrate an idea (a convex curve with a tangent line, a feasible region boundary, level sets in 1D slices, an iteration converging). The JSON is:
  {"xmin":-3,"xmax":3,"ymin":-1,"ymax":9,"curves":[{"f":"x^2","label":"f(x)"},{"f":"2*x-1","label":"tangent at x=1","dash":true}],"points":[{"x":1,"y":1,"label":"(1,1)"}],"segments":[{"x1":-1,"y1":1,"x2":1,"y2":1,"label":"chord"}]}
  "ymin"/"ymax", "points", "segments" are optional. Curve formulas are y as a function of x, written in plain ASCII with explicit * for multiplication: + - * / ^ ( ), x, pi, e, sin cos tan exp log sqrt abs max(a,b) min(a,b). No LaTeX and no backslashes in the JSON.
- Include 2 to 5 graphs when the material has anything plottable.
- Use real LaTeX commands (\\frac, \\nabla, \\mathbb{R}). Write each backslash once.`;
