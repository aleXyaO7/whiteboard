import type { Chapter } from "./chapters.js";
import { capAtPage } from "./pdf.js";
import { hasExplicitRef, retrieve } from "./retrieve.js";
import type { LoadedSource } from "./store.js";

/** One PDF of a course. `id` must not contain ":". */
export interface ContextSource {
  id: string;
  label: string;
  source: LoadedSource;
}

export interface PickedChapter {
  /** `<sourceId>:<chapterId>`. Stable across turns, so a follow-up can reuse it. */
  ref: string;
  material: string;
  chapter: Chapter;
}

export interface BuiltContext {
  picked: PickedChapter[];
  /** `[Page n]` blocks ready to put in a prompt. Empty when nothing was picked. */
  material: string;
  warnings: string[];
  /** The question named a chapter or part that does not exist where we looked. */
  refMissing: boolean;
}

/**
 * Chooses chapters for a question across all PDFs of a course (BM25 over every chapter).
 * "chapter 3" / "part II" are numbered per book, so they search only `activeId`'s PDF
 * when given. A named chapter that does not exist never falls back.
 *
 * `routedRefs` (from routeChapters) replaces keyword search when the question names no
 * chapter: [] means "no book needed". Without it, follow-ups with no matching terms
 * ("why?") reuse `fallbackRefs`.
 */
export async function buildContext(
  sources: ContextSource[],
  query: string,
  opts: { activeId?: string; fallbackRefs?: string[]; routedRefs?: string[]; topK?: number; maxChars?: number } = {},
): Promise<BuiltContext> {
  const maxChars = opts.maxChars ?? 200_000;
  type Entry = PickedChapter & { text: string };
  const entries: Entry[] = [];
  for (const s of sources) {
    const { chapters } = s.source.index;
    const texts = await Promise.all(chapters.map((c) => s.source.text(c.id)));
    chapters.forEach((chapter, i) => entries.push({ ref: `${s.id}:${chapter.id}`, material: s.label, chapter, text: texts[i]! }));
  }

  const explicit = hasExplicitRef(query);
  let scope = entries;
  if (explicit && opts.activeId) {
    const own = entries.filter((e) => e.ref.startsWith(`${opts.activeId}:`));
    if (own.length) scope = own;
  }
  const routed = !explicit && opts.routedRefs;
  let picked: Entry[] = routed
    ? routed.flatMap((r) => entries.find((e) => e.ref === r) ?? [])
    : retrieve(
        scope.map((e) => e.chapter),
        scope.map((e) => e.text),
        query,
        opts.topK ?? 1,
      ).map((h) => scope.find((e) => e.chapter === h.chapter)!);

  let refMissing = false;
  if (!picked.length && !routed) {
    if (explicit) refMissing = true;
    else picked = entries.filter((e) => opts.fallbackRefs?.includes(e.ref));
  }

  const warnings: string[] = [];
  let material = "";
  for (const e of picked) {
    const head = `[Source: ${e.material}]\n`;
    const { text, truncated } = capAtPage(e.text, maxChars - material.length - head.length);
    if (truncated) warnings.push(`${e.material} chapter #${e.chapter.id} too long, cut at ${maxChars} chars`);
    material += `${head}${text}\n`;
  }
  return { picked: picked.map(({ text: _t, ...p }) => p), material, warnings, refMissing };
}
