import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Chapter, ChapterMethod } from "./chapters.js";
import { formatPages, type PdfSource } from "./pdf.js";

export interface SourceIndex {
  file: string;
  pages: number;
  chars: number;
  method: ChapterMethod;
  chapters: Chapter[];
}

export function safeName(name: string): string {
  return name.replace(/\.pdf$/i, "").replace(/[^\w.-]+/g, "_");
}

const chapterFile = (id: number) => `chapter-${String(id).padStart(3, "0")}.txt`;

/** Writes `<root>/<name>/index.json` and one text file per chapter. Returns the directory. */
export async function saveSource(
  root: string,
  name: string,
  src: PdfSource,
  chapters: Chapter[],
  method: ChapterMethod,
  fileLabel: string,
): Promise<string> {
  const dir = join(root, safeName(name));
  await mkdir(dir, { recursive: true });
  for (const ch of chapters) {
    const pages = src.pages.slice(ch.startPage - 1, ch.endPage);
    // No cap here: store everything, cap when building a prompt.
    await writeFile(join(dir, chapterFile(ch.id)), formatPages(pages, ch.startPage, Infinity).text);
  }
  const index: SourceIndex = { file: fileLabel, pages: src.pages.length, chars: src.chars, method, chapters };
  await writeFile(join(dir, "index.json"), JSON.stringify(index, null, 2));
  return dir;
}

export interface LoadedSource {
  index: SourceIndex;
  dir: string;
  text(id: number): Promise<string>;
}

export async function loadSource(root: string, name: string): Promise<LoadedSource | null> {
  const dir = join(root, safeName(name));
  let index: SourceIndex;
  try {
    index = JSON.parse(await readFile(join(dir, "index.json"), "utf8")) as SourceIndex;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
  return { index, dir, text: (id) => readFile(join(dir, chapterFile(id)), "utf8") };
}
