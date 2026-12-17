import type { Chapter } from "./chapters.js";

const STOP = new Set(
  "a an the of and or to in on for with is are was were be by as at from that this it its what how why which who " +
    "explain teach me about lecture please show give tell can you do does summarize summary summarise brief briefly short words word chapter part".split(" "),
);

function tokenize(s: string): string[] {
  return (s.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((t) => t.length > 1 && !STOP.has(t));
}

export interface Hit {
  chapter: Chapter;
  score: number;
}

const WORDS = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ");
const ORDINALS = "first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth".split(" ");
// "chapter 3", "ch. 3", "chapter three"  |  "third chapter"
const CHAPTER_REF = new RegExp(`\\b(?:chapter|ch\\.?)\\s*(\\d+|${WORDS.join("|")})\\b`, "gi");
const ORDINAL_REF = new RegExp(`\\b(${ORDINALS.join("|")})\\s+chapter\\b`, "gi");
const PART_REF = /\bpart\s+([ivxlc]+|\d+)\b/i;

/** Chapter numbers a question names, in order, without duplicates. */
function chapterNumbers(query: string): number[] {
  const out: number[] = [];
  const add = (n: number) => out.includes(n) || out.push(n);
  for (const m of query.matchAll(CHAPTER_REF)) {
    const w = m[1]!.toLowerCase();
    add(/^\d+$/.test(w) ? Number(w) : WORDS.indexOf(w) + 1);
  }
  for (const m of query.matchAll(ORDINAL_REF)) add(ORDINALS.indexOf(m[1]!.toLowerCase()) + 1);
  return out;
}

const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 };
function partNumber(s: string): number {
  if (/^\d+$/.test(s)) return Number(s);
  let n = 0;
  const r = s.toLowerCase();
  for (let i = 0; i < r.length; i++) {
    const v = ROMAN[r[i]!] ?? 0;
    n += v < (ROMAN[r[i + 1] ?? ""] ?? 0) ? -v : v;
  }
  return n;
}

/** True when the query names a chapter or part, so a miss must not fall back to keyword guessing. */
export function hasExplicitRef(query: string): boolean {
  return chapterNumbers(query).length > 0 || PART_REF.test(query);
}

function byNumber(chapters: Chapter[], query: string): Chapter[] {
  const nums = chapterNumbers(query);
  if (nums.length) {
    return nums.flatMap((n) => {
      const hit =
        chapters.find((x) => x.number === n) ??
        chapters.find((x) => new RegExp(`^\\s*(?:chapter\\s+)?${n}(?!\\d)\\b`, "i").test(x.title));
      return hit ? [hit] : [];
    });
  }
  const p = PART_REF.exec(query);
  if (p) {
    const want = partNumber(p[1]!);
    return chapters.filter((x) => {
      const m = x.part ? /^(?:part\s+)?(\d+|[ivxlc]+)\b/i.exec(x.part) : null;
      return m ? partNumber(m[1]!) === want : false;
    });
  }
  return [];
}

/**
 * Picks chapters for a query. Explicit "chapter N" wins; otherwise BM25 over
 * chapter text, with the title counted 3x. Returns [] when nothing matches.
 */
export function retrieve(chapters: Chapter[], texts: string[], query: string, topK = 1): Hit[] {
  if (hasExplicitRef(query)) return byNumber(chapters, query).map((chapter) => ({ chapter, score: Infinity }));

  const q = [...new Set(tokenize(query))];
  if (!q.length) return [];
  const docs = chapters.map((c, i) => tokenize(`${c.title} ${c.title} ${c.title} ${texts[i] ?? ""}`));
  const N = docs.length;
  const avgdl = docs.reduce((n, d) => n + d.length, 0) / Math.max(1, N);
  const df = new Map<string, number>();
  for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) ?? 0) + 1);

  const k1 = 1.5;
  const b = 0.75;
  const hits: Hit[] = docs.map((d, i) => {
    const tf = new Map<string, number>();
    for (const t of d) tf.set(t, (tf.get(t) ?? 0) + 1);
    let score = 0;
    for (const t of q) {
      const f = tf.get(t);
      if (!f) continue;
      const n = df.get(t) ?? 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      score += (idf * f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.length) / avgdl));
    }
    return { chapter: chapters[i]!, score };
  });
  return hits
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}
