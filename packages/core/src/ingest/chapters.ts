import type { PdfSource } from "./pdf.js";

export type ChapterMethod = "outline" | "headings" | "windows";

export interface Chapter {
  /** 1-based ordinal in this split. Not necessarily the book's own chapter number. */
  id: number;
  title: string;
  /** 1-based, inclusive. */
  startPage: number;
  endPage: number;
  chars: number;
  /** The book's own chapter number, from the title or inferred from order. Absent for front/back matter. */
  number?: number;
  /** Enclosing part, e.g. "III Algorithms". */
  part?: string;
}

export interface ChapterSplit {
  method: ChapterMethod;
  chapters: Chapter[];
}

const HEADING = /^\s*(chapter|unit|part|lecture)\s+(\d+|[ivxlc]+)\b[^\n]*/i;
const WINDOW = 25;

type Start = { start: number; title: string; part?: string; unnumbered?: boolean };

/** "Part II ..." or an uppercase roman numeral then a title ("III Algorithms"). Case-sensitive on purpose: "Civil Engineering" is not a part. */
const PART_A = /^part\s+(\d+|[ivxlc]+)\b/i;
const PART_B = /^[IVXLC]{1,6}[\s.:)\u2013\u2014-]+\S/;
const APPENDICES = /^appendi(x|ces)$/i;
const UNNUMBERED = /^(preface|foreword|contents|table of contents|index|bibliography|references|notation|acknowledg|about the|abstract|dedication|copyright)/i;

const isPart = (t: string) => PART_A.test(t) || PART_B.test(t);

/**
 * Parts and "Appendices" are containers: their children are the chapters.
 * Other top-level entries ("Preface", "Introduction") are chapters themselves.
 */
function fromContainers(src: PdfSource): Start[] | null {
  const top: { o: PdfSource["outline"][number]; kids: PdfSource["outline"] }[] = [];
  for (const o of src.outline) {
    if (!o.title || o.pageIndex < 0) continue;
    if (o.depth === 0) top.push({ o, kids: [] });
    else if (o.depth === 1 && top.length) top.at(-1)!.kids.push(o);
  }
  if (!top.some((t) => t.kids.length && (isPart(t.o.title) || APPENDICES.test(t.o.title)))) return null;

  const out: Start[] = [];
  for (const t of top) {
    const part = isPart(t.o.title);
    const appendix = APPENDICES.test(t.o.title);
    if ((part || appendix) && t.kids.length) {
      for (const k of t.kids) {
        out.push({ start: k.pageIndex, title: k.title, part: part ? t.o.title : undefined, unnumbered: appendix });
      }
    } else {
      out.push({ start: t.o.pageIndex, title: t.o.title, unnumbered: UNNUMBERED.test(t.o.title) });
    }
  }
  return out.length >= 3 && out.length <= 100 ? out : null;
}

/** Picks the outline depth that looks like a chapter list (3 to 100 entries). */
function fromOutline(src: PdfSource): Start[] | null {
  const grouped = fromContainers(src);
  if (grouped) return grouped;
  for (let depth = 0; depth <= 2; depth++) {
    const level = src.outline.filter((o) => o.depth === depth && o.pageIndex >= 0 && o.title);
    if (level.length >= 3 && level.length <= 100) {
      return level.map((o) => ({ start: o.pageIndex, title: o.title, unnumbered: UNNUMBERED.test(o.title) }));
    }
  }
  return null;
}

/**
 * A page opens a chapter if its first line matches "Chapter N". A page with
 * several heading-like lines is a table of contents, not a chapter opener.
 */
function fromHeadings(src: PdfSource): Start[] | null {
  const hits: Start[] = [];
  src.pages.forEach((text, i) => {
    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
    const first = lines[0] ?? "";
    if (!HEADING.test(first)) return;
    if (lines.filter((l) => HEADING.test(l)).length >= 2) return;
    hits.push({ start: i, title: first.slice(0, 100) });
  });
  return hits.length >= 3 ? hits : null;
}

function windows(src: PdfSource): Start[] {
  const out: Start[] = [];
  for (let s = 0; s < src.pages.length; s += WINDOW) {
    out.push({ start: s, title: `Pages ${s + 1}-${Math.min(s + WINDOW, src.pages.length)}` });
  }
  return out;
}

export function detectChapters(src: PdfSource): ChapterSplit {
  let method: ChapterMethod = "outline";
  let starts = fromOutline(src);
  if (!starts) {
    method = "headings";
    starts = fromHeadings(src);
  }
  if (!starts) {
    method = "windows";
    starts = windows(src);
  }

  // Sort, de-duplicate by start page, keep the first title for a page.
  const seen = new Set<number>();
  const sorted: Start[] = starts
    .filter((s) => s.start < src.pages.length)
    .sort((a, b) => a.start - b.start)
    .filter((s) => (seen.has(s.start) ? false : (seen.add(s.start), true)));
  if (sorted[0] && sorted[0].start > 0) sorted.unshift({ start: 0, title: "Front matter", unnumbered: true });
  if (sorted.length === 0) sorted.push({ start: 0, title: "Document" });

  const chapters: Chapter[] = sorted.map((s, i) => {
    const end = (sorted[i + 1]?.start ?? src.pages.length) - 1;
    const chars = src.pages.slice(s.start, end + 1).reduce((n, p) => n + p.length, 0);
    const ch: Chapter = { id: i + 1, title: s.title, startPage: s.start + 1, endPage: end + 1, chars };
    if (s.part) ch.part = s.part;
    const m = /^\s*(?:chapter\s+)?(\d+)\b(?!\.\d)/i.exec(s.title);
    if (m) ch.number = Number(m[1]);
    return ch;
  });

  // Outlines often omit chapter numbers ("Convex functions"). If no title carries
  // one, number the body chapters in order, skipping front/back matter and appendices.
  if (method === "outline" && !chapters.some((c) => c.number !== undefined)) {
    let n = 0;
    sorted.forEach((s, i) => {
      if (!s.unnumbered && s.title !== "Front matter") chapters[i]!.number = ++n;
    });
  }
  return { method, chapters };
}
