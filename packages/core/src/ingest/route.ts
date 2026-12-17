import type { LLMProvider, Message } from "../llm/types.js";
import type { ContextSource } from "./context.js";

const SYSTEM =
  "You choose which book chapters are needed to answer a student's latest message.\n" +
  "Reply with only a JSON array of up to 2 chapter refs from the list, most relevant first, or [] if the message needs no book " +
  "(small talk, or a question the book would not help with).\n" +
  "Use earlier messages to resolve \"that chapter\", \"it\", \"the next one\". " +
  "Words like \"chapter 3\" or \"the first chapter\" mean the book's own chapter number (the \"ch N\" label), not the ref.";

/**
 * Asks the model to pick chapters from the table of contents. Returns refs
 * (`<sourceId>:<chapterId>`) that exist, or null when the model's answer is unusable.
 * The caller then falls back to keyword search.
 */
export async function routeChapters(
  provider: LLMProvider,
  sources: ContextSource[],
  history: Message[],
  signal?: AbortSignal,
): Promise<string[] | null> {
  const valid = new Set<string>();
  const toc = sources
    .map(({ id, label, source }) => {
      const lines = source.index.chapters.map((c) => {
        const ref = `${id}:${c.id}`;
        valid.add(ref);
        return `${ref} | ${c.number !== undefined ? `ch ${c.number}` : "-"} | ${c.title} | p${c.startPage}-${c.endPage}`;
      });
      return `${label}\n${lines.join("\n")}`;
    })
    .join("\n\n");
  const last = history.at(-1);
  if (!valid.size || last?.role !== "user") return null;

  const recent = history
    .slice(-5, -1)
    .map((m) => `${m.role === "user" ? "Student" : "Assistant"}: ${m.content.slice(0, 500)}`)
    .join("\n");
  const prompt = `Chapters (ref | book number | title | pages):\n${toc}\n\n${recent ? `Earlier:\n${recent}\n\n` : ""}Latest message: ${last.content.slice(0, 2000)}`;

  let out: string;
  try {
    out = await provider.complete({
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: prompt },
      ],
      maxTokens: 100,
      temperature: 0,
      signal,
    });
  } catch {
    return null;
  }
  const m = /\[[^\]]*\]/.exec(out);
  if (!m) return null;
  try {
    const arr: unknown = JSON.parse(m[0]);
    if (!Array.isArray(arr)) return null;
    return arr.filter((r): r is string => typeof r === "string" && valid.has(r)).slice(0, 2);
  } catch {
    return null;
  }
}
