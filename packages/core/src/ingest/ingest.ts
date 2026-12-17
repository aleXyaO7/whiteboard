import { basename } from "node:path";
import { detectChapters } from "./chapters.js";
import { readPdf } from "./pdf.js";
import { loadSource, saveSource, type LoadedSource } from "./store.js";

/** Reads a PDF, splits it into chapters, and saves it under `root/<name>/`. Throws on scanned PDFs. */
export async function ingestPdfFile(file: string, root: string, name = basename(file)): Promise<LoadedSource> {
  const src = await readPdf(file);
  if (src.likelyScanned) throw new Error("PDF has almost no extractable text (scanned?). OCR needed first.");
  const { method, chapters } = detectChapters(src);
  await saveSource(root, name, src, chapters, method, basename(file));
  const loaded = await loadSource(root, name);
  if (!loaded) throw new Error("internal: saved source not found");
  return loaded;
}
