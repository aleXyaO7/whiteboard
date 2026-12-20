import type { LLMProvider, Message } from "../llm/types.js";
import { styleInstructions, type Family } from "../teaching/style.js";
import type { Segment } from "./plan.js";

/** What a delivered segment is made of. All text is Markdown + LaTeX. */
export type BlockKind = "board" | "say" | "check";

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

const MARKER = /^::(board|say|check)[ \t]*$/;
const MARKERS = ["::board", "::say", "::check"];

/** Could this unfinished line still turn into a marker? */
const maybeMarker = (line: string) => MARKERS.some((m) => m.startsWith(line.trimEnd()) || line.startsWith(m));

/**
 * Splits a model's reply into blocks. A marker is a line of its own: `::board`, `::say` or
 * `::check`. Text before the first marker is narration. Markers may be split across chunks.
 * Empty blocks are dropped.
 */
export class SegmentParser {
  private line = "";
  private kind: BlockKind | null = null;
  private text = "";
  private started = false;
  readonly blocks: Block[] = [];

  push(chunk: string): BlockEvent[] {
    const out: BlockEvent[] = [];
    this.line += chunk.replace(/\r/g, "");
    let nl: number;
    while ((nl = this.line.indexOf("\n")) >= 0) {
      const line = this.line.slice(0, nl);
      this.line = this.line.slice(nl + 1);
      const m = MARKER.exec(line);
      if (m) {
        this.close(out);
        this.kind = m[1] as BlockKind;
      } else {
        this.append(line + "\n", out);
      }
    }
    // Stream the unfinished line too, unless it may still become a marker.
    if (this.line && !maybeMarker(this.line)) {
      this.append(this.line, out);
      this.line = "";
    }
    return out;
  }

  end(): BlockEvent[] {
    const out: BlockEvent[] = [];
    if (this.line) {
      if (MARKER.test(this.line)) this.close(out); // a trailing marker opens nothing
      else this.append(this.line, out);
      this.line = "";
    }
    this.close(out);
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
    if (this.started && this.text.trim()) {
      const block = { kind: this.kind!, text: this.text.trim() };
      this.blocks.push(block);
      out.push({ t: "end", block });
    }
    this.started = false;
    this.kind = null;
    this.text = "";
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
}

export function deliverMessages(input: DeliverInput): Message[] {
  const seg = input.segments[input.index]!;
  const system =
    "You teach one segment of a lecture at a whiteboard, in writing. The student reads as you go.\n" +
    "Reply in blocks. Start each block with a marker line of its own, then its content:\n" +
    "::say    what you would say out loud: explanation, motivation, transitions. Short paragraphs.\n" +
    "::board  what you would write on the board: a definition, an equation, one derivation step, a key point, a small table.\n" +
    "::check  one closing question for the student to answer before moving on. At most one, at the end.\n" +
    "Alternate say and board blocks; each board block holds one idea. Write Markdown with LaTeX: $...$ inline, " +
    "$$...$$ for displayed equations. Never put math in code blocks. Do not use headings.\n" +
    "Teach only this segment's goal from its pages; do not repeat earlier segments or run ahead. " +
    "Ground everything in the material and cite pages like [p81]. About 400 to 900 words.\n\n" +
    styleInstructions(input.families ?? []);

  const outline = input.segments
    .map((s, i) => `${i + 1}. ${s.title}${i === input.index ? "   <- this segment" : ""}`)
    .join("\n");
  const earlier = input.segments
    .slice(0, input.index)
    .map((s, i) => `${i + 1}. ${s.title}: ${s.board.join("; ") || s.goal}`)
    .join("\n");
  const user =
    `Lecture: ${input.lectureTitle} (chapter: ${input.chapterTitle})\n\nOutline:\n${outline}\n\n` +
    (earlier ? `Already taught (board points):\n${earlier}\n\n` : "This is the first segment.\n\n") +
    `Teach segment ${input.index + 1}: ${seg.title} (pages ${seg.pages.start}-${seg.pages.end})\n` +
    `Goal: ${seg.goal}\n` +
    (seg.board.length ? `Planned board points:\n${seg.board.map((b) => `- ${b}`).join("\n")}\n` : "") +
    `\n<segment_text>\n${input.material}</segment_text>`;

  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

/** Streams the teaching of one segment as block events. `parser.blocks` holds the result. */
export async function* deliverSegment(
  provider: LLMProvider,
  input: DeliverInput,
  opts: { signal?: AbortSignal; parser?: SegmentParser } = {},
): AsyncGenerator<BlockEvent> {
  const parser = opts.parser ?? new SegmentParser();
  for await (const chunk of provider.stream({ messages: deliverMessages(input), maxTokens: 4096, signal: opts.signal })) {
    yield* parser.push(chunk);
  }
  yield* parser.end();
}
