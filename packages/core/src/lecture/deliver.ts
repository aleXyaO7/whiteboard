import type { LLMProvider, Message } from "../llm/types.js";
import { checkInstructions, styleInstructions, type Family } from "../teaching/style.js";
import { sanitizeGraph } from "./blocks.js";
import type { Segment } from "./plan.js";

/**
 * What a delivered segment is made of. All text is Markdown + LaTeX. `student` blocks are
 * what the student wrote on the board; the model never writes one (no marker produces it).
 */
export type BlockKind = "board" | "say" | "check" | "plot" | "student";

export interface Block {
  kind: BlockKind;
  text: string;
}

/**
 * Stream events, in order: `start` opens a block, `delta` appends to it, `end` closes it.
 * A board or check block is best shown on `end`: half a LaTeX formula cannot be typeset.
 */
export type BlockEvent =
  | { t: "start"; kind: BlockKind }
  | { t: "delta"; text: string }
  | { t: "end"; block: Block };

/** A marker at the start of a line: `::board`, `::say`, `::plot` or `::check`, then a line end or a space. */
const MARKER = /^::(board|say|check|plot)(?=[ \t]|$)/;
const MARKERS = ["::board", "::say", "::check", "::plot"];

/**
 * Splits a model's reply into blocks. A marker starts a line: `::board`, `::say` or
 * `::check`, alone or followed by the block's first text (`::board $x=1$`). Text before the
 * first marker is narration. Markers may be split across chunks. Empty blocks are dropped.
 */
export class SegmentParser {
  private line = "";
  /** True while `line` is the start of a line, so it may still be a marker. */
  private lineStart = true;
  private kind: BlockKind | null = null;
  private text = "";
  private started = false;
  readonly blocks: Block[] = [];

  push(chunk: string): BlockEvent[] {
    const out: BlockEvent[] = [];
    this.line += chunk.replace(/\r/g, "");
    while (this.line) {
      const nl = this.line.indexOf("\n");
      if (!this.lineStart) {
        // Mid-line: everything up to the line end is content.
        const upto = nl < 0 ? this.line.length : nl + 1;
        this.append(this.line.slice(0, upto), out);
        this.line = this.line.slice(upto);
        this.lineStart = nl >= 0;
        continue;
      }
      const head = nl < 0 ? this.line : this.line.slice(0, nl);
      const m = MARKER.exec(head);
      if (m && (nl >= 0 || head.length > m[0].length)) {
        // A whole marker: open its block; any text after it on the line is content.
        this.close(out);
        this.kind = m[1] as BlockKind;
        this.line = this.line.slice(m[0].length).replace(/^[ \t]+/, "");
        this.lineStart = false;
        continue;
      }
      if (nl < 0 && MARKERS.some((mk) => mk.startsWith(head))) break; // may still become a marker
      this.lineStart = false;
    }
    return out;
  }

  end(): BlockEvent[] {
    const out: BlockEvent[] = [];
    if (this.line) {
      // Only a possible marker is left unread. A trailing marker opens nothing.
      if (!MARKERS.includes(this.line)) this.append(this.line, out);
      this.line = "";
    }
    this.close(out);
    this.lineStart = true;
    return out;
  }

  private append(s: string, out: BlockEvent[]): void {
    if (!this.started) {
      if (!s.trim()) return; // leading blank lines open nothing
      this.kind ??= "say";
      this.started = true;
      this.text = "";
      out.push({ t: "start", kind: this.kind });
      s = s.replace(/^\s+/, "");
    }
    this.text += s;
    out.push({ t: "delta", text: s });
  }

  private close(out: BlockEvent[]): void {
    let text = this.text.trim();
    if (this.started && this.kind === "plot") text = cleanPlot(text);
    if (this.started && text) {
      const block = { kind: this.kind!, text };
      this.blocks.push(block);
      out.push({ t: "end", block });
    }
    this.started = false;
    this.kind = null;
    this.text = "";
  }
}

/** A figure block holds one JSON graph. Returns it cleaned and compact, or "" if it cannot be drawn. */
function cleanPlot(text: string): string {
  try {
    const graph = sanitizeGraph(JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, "")));
    return graph ? JSON.stringify(graph) : "";
  } catch {
    return "";
  }
}

/** The `[Page n]` blocks of `text` with start <= n <= end. */
export function slicePages(text: string, start: number, end: number): string {
  const parts = text.split(/(?=\[Page \d+\]\n)/);
  return parts
    .filter((p) => {
      const m = /^\[Page (\d+)\]\n/.exec(p);
      return m && Number(m[1]) >= start && Number(m[1]) <= end;
    })
    .join("");
}

export interface DeliverInput {
  lectureTitle: string;
  chapterTitle: string;
  segments: Segment[];
  /** Index into segments of the one to teach. */
  index: number;
  /** `[Page n]` blocks of the segment's pages, already capped to fit a prompt. */
  material: string;
  families?: readonly Family[];
  /** What the student wrote on the board in earlier segments, oldest first. */
  notes?: string[];
}

const SYSTEM =
  "You teach one segment of a lecture. Your words are the transcript (later read aloud) and only the essential " +
  "mathematics is written on the whiteboard, as a lecturer would: the student hears you and sees the board fill in step.\n" +
  "Reply in blocks. Start each block with a marker line of its own, then its content:\n" +
  "::say    what you say out loud: explanation, motivation, intuition, transitions, what an equation means. " +
  "Plain spoken sentences, no Markdown, lists or headings. Short inline math like $x$ is fine, but do not recite displayed equations symbol by symbol: say what they mean. Refer to the board (\"here\", \"on the board\").\n" +
  "::board  ONLY what is written on the board: one displayed equation ($$...$$), a short definition or theorem statement, or a small table. " +
  "No explanatory sentences; those go in ::say. One idea per block, a derivation is one block per step.\n" +
  "::plot   a figure, when a picture changes understanding. One block holding one line of JSON: " +
  '{"xmin":-3,"xmax":3,"caption":"short caption","curves":[{"f":"x^2","label":"f(x)"},{"f":"2*x-1","label":"tangent","dash":true}],' +
  '"points":[{"x":1,"y":1,"label":"(1,1)"}],"segments":[{"x1":-1,"y1":1,"x2":2,"y2":4}]}. ' +
  "Curves are y as a function of x in plain ASCII (+ - * / ^ ( ), x, pi, e, sin cos tan exp log sqrt abs); no LaTeX, no backslashes in the JSON. ymin/ymax, points and segments are optional.\n" +
  "::check  one closing question for the student to answer before moving on. At most one, at the end.\n" +
  "Timing: put the ::say that introduces a board item right before its ::board or ::plot block; the item is written on the board while you speak that say's last sentences. " +
  "So the say should lead into it (\"so we get this inequality\"), not describe it afterwards. Board items follow in the order you want them written.\n" +
  "Write LaTeX inside $...$ and $$...$$ only. Never put math in code blocks.\n" +
  "Teach only this segment's goal from its pages; do not repeat earlier segments or run ahead. " +
  "Ground everything in the material and cite pages like [p81] in the say blocks. Speak about 400 to 900 words; keep the board sparse.\n\n";

function systemPrompt(input: DeliverInput): string {
  return `${SYSTEM}${styleInstructions(input.families ?? [])}\n${checkInstructions()}`;
}

function segmentBrief(input: DeliverInput): string {
  const seg = input.segments[input.index]!;
  const outline = input.segments
    .map((s, i) => `${i + 1}. ${s.title}${i === input.index ? "   <- this segment" : ""}`)
    .join("\n");
  const earlier = input.segments
    .slice(0, input.index)
    .map((s, i) => `${i + 1}. ${s.title}: ${s.board.join("; ") || s.goal}`)
    .join("\n");
  const notes = (input.notes ?? []).map((n) => `- ${n.replace(/\n+/g, " ")}`).join("\n");
  return (
    `Lecture: ${input.lectureTitle} (chapter: ${input.chapterTitle})\n\nOutline:\n${outline}\n\n` +
    (earlier ? `Already taught (board points):\n${earlier}\n\n` : "This is the first segment.\n\n") +
    (notes ? `The student wrote this on the board earlier. Keep it in mind:\n${notes}\n\n` : "") +
    `Teach segment ${input.index + 1}: ${seg.title} (pages ${seg.pages.start}-${seg.pages.end})\n` +
    `Goal: ${seg.goal}\n` +
    (seg.board.length ? `Planned board points:\n${seg.board.map((b) => `- ${b}`).join("\n")}\n` : "") +
    `\n<segment_text>\n${input.material}</segment_text>`
  );
}

export function deliverMessages(input: DeliverInput): Message[] {
  return [
    { role: "system", content: systemPrompt(input) },
    { role: "user", content: segmentBrief(input) },
  ];
}

/** Blocks as the model wrote them, markers included, so they can be shown back to it. */
export function blocksToMarkers(blocks: readonly Block[]): string {
  return blocks.map((b) => `::${b.kind}\n${b.text}`).join("\n");
}

/**
 * The conversation so far when the student writes on the board mid-segment: the brief, what
 * the lecturer has written, the student's lines as user turns (consecutive lecturer blocks are
 * one turn), and last the new note with instructions to answer it and carry on.
 */
export function respondMessages(input: DeliverInput, written: readonly Block[], note: string): Message[] {
  const messages: Message[] = [
    { role: "system", content: systemPrompt(input) },
    { role: "user", content: segmentBrief(input) },
  ];
  let lecturer: Block[] = [];
  const flush = () => {
    if (lecturer.length) messages.push({ role: "assistant", content: blocksToMarkers(lecturer) });
    lecturer = [];
  };
  for (const b of written) {
    if (b.kind === "student") {
      flush();
      messages.push({ role: "user", content: `[The student wrote on the board]\n${b.text}` });
    } else {
      lecturer.push(b);
    }
  }
  flush();
  const last = written.at(-1);
  const answering = last?.kind === "check";
  messages.push({
    role: "user",
    content:
      `[The student wrote on the board]\n${note}\n\n` +
      (answering
        ? "That answers your check-in question. Say in a block or two whether it is right and why, correcting any slip gently. "
        : "Respond to it first, briefly and directly: answer a question, or check and build on what they wrote. ") +
      "Then, if this segment's goal is not finished, carry on teaching the rest of it from where you left off, taking what they wrote into account. " +
      "Do not repeat what is already on the board. If the segment is finished, stop after responding (no new check-in unless you asked none). " +
      "Use the same ::say / ::board / ::check blocks.",
  });
  return messages;
}

async function* run(
  provider: LLMProvider,
  messages: Message[],
  opts: { signal?: AbortSignal; parser?: SegmentParser },
): AsyncGenerator<BlockEvent> {
  const parser = opts.parser ?? new SegmentParser();
  for await (const chunk of provider.stream({ messages, maxTokens: 4096, signal: opts.signal })) {
    yield* parser.push(chunk);
  }
  yield* parser.end();
}

/** Streams the teaching of one segment as block events. `parser.blocks` holds the result. */
export function deliverSegment(
  provider: LLMProvider,
  input: DeliverInput,
  opts: { signal?: AbortSignal; parser?: SegmentParser } = {},
): AsyncGenerator<BlockEvent> {
  return run(provider, deliverMessages(input), opts);
}

/** Streams the model's reply to something the student wrote, then the rest of the segment. */
export function respondToStudent(
  provider: LLMProvider,
  input: DeliverInput,
  written: readonly Block[],
  note: string,
  opts: { signal?: AbortSignal; parser?: SegmentParser } = {},
): AsyncGenerator<BlockEvent> {
  return run(provider, respondMessages(input, written, note), opts);
}
