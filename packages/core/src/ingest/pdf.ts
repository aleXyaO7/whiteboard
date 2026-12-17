import { readFile } from "node:fs/promises";
import { extractText, getDocumentProxy } from "unpdf";

export interface OutlineEntry {
  title: string;
  /** 0-based page index, or -1 if the destination could not be resolved. */
  pageIndex: number;
  depth: number;
}

export interface PdfSource {
  path: string;
  pages: string[];
  chars: number;
  /** Flattened bookmarks. Empty when the PDF has none. */
  outline: OutlineEntry[];
  /** True when pages hold almost no text: likely a scan that needs OCR. */
  likelyScanned: boolean;
}

interface OutlineNode {
  title: string;
  dest: unknown;
  items?: OutlineNode[];
}
interface PdfLike {
  getOutline(): Promise<OutlineNode[] | null>;
  getDestination(name: string): Promise<unknown[] | null>;
  getPageIndex(ref: unknown): Promise<number>;
}

async function readOutline(pdf: PdfLike): Promise<OutlineEntry[]> {
  const raw = await pdf.getOutline().catch(() => null);
  if (!raw) return [];
  const out: OutlineEntry[] = [];
  const walk = async (nodes: OutlineNode[], depth: number): Promise<void> => {
    for (const n of nodes) {
      let pageIndex = -1;
      try {
        let dest = n.dest;
        if (typeof dest === "string") dest = await pdf.getDestination(dest);
        if (Array.isArray(dest) && dest[0] != null) {
          pageIndex = typeof dest[0] === "number" ? dest[0] : await pdf.getPageIndex(dest[0]);
        }
      } catch {
        /* unresolved destination: leave -1 */
      }
      out.push({ title: (n.title ?? "").trim(), pageIndex, depth });
      if (n.items?.length) await walk(n.items, depth + 1);
    }
  };
  await walk(raw, 0);
  return out;
}

export async function readPdf(path: string): Promise<PdfSource> {
  const data = new Uint8Array(await readFile(path));
  const pdf = await getDocumentProxy(data);
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = text.map((t) => t.trim());
  const chars = pages.reduce((n, p) => n + p.length, 0);
  const outline = await readOutline(pdf as unknown as PdfLike);
  return { path, pages, chars, outline, likelyScanned: chars < 50 * Math.max(1, pages.length) };
}

/** Renders pages as `[Page n]` blocks (n is the 1-based page of the whole PDF), cut at maxChars on a page boundary. */
export function formatPages(
  pages: string[],
  firstPageNumber = 1,
  maxChars = 200_000,
): { text: string; truncated: boolean } {
  let out = "";
  for (let i = 0; i < pages.length; i++) {
    const block = `[Page ${firstPageNumber + i}]\n${pages[i]}\n\n`;
    if (out.length + block.length > maxChars) return { text: out, truncated: true };
    out += block;
  }
  return { text: out, truncated: false };
}

export function formatForPrompt(src: PdfSource, maxChars = 200_000) {
  return formatPages(src.pages, 1, maxChars);
}

/** Cuts text at a `[Page n]` boundary so it fits in `max` chars. */
export function capAtPage(text: string, max: number): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  const cut = text.lastIndexOf("\n\n[Page", max);
  return { text: text.slice(0, cut > 0 ? cut : Math.max(0, max)), truncated: true };
}
