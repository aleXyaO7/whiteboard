import { createReadStream } from "node:fs";
import { mkdir, open, rm, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import {
  buildContext,
  capAtPage,
  createProvider,
  deliverSegment,
  respondToStudent,
  type Block,
  FAMILIES,
  generatePlan,
  SegmentParser,
  slicePages,
  defaultDataDir,
  hasExplicitRef,
  LECTURE_FORMAT,
  LectureParser,
  lectureKey,
  type LectureBlock,
  Library,
  LectureError,
  LectureStore,
  LibraryError,
  PlanError,
  routeChapters,
  styleInstructions,
  tutorInstructions,
  type ContextSource,
  type CourseMeta,
  type Env,
  type LLMProvider,
  type Message,
} from "@whiteboard/core";

export interface AppOptions {
  /** Environment used to resolve the LLM provider. Defaults to process.env. */
  env?: Env;
  /** Where courses live. Defaults to <repo>/sources (or $WHITEBOARD_DIR). */
  dataDir?: string;
  /** Directory with index.html, app.js, style.css. Defaults to ../public next to dist/. */
  publicDir?: string;
}

const MAX_UPLOAD = 300 * 1024 * 1024;
const MAX_JSON = 1024 * 1024;
const MAX_HISTORY = 20;
const REF = /^[\w.-]+:\d+$/;
/** Chapter text sent to the model when planning a lecture. */
const MAX_PLAN_CHARS = 120_000;
/** Page text sent to the model when teaching one segment. */
/** Longest note a student may add to the board, and most blocks a /respond request may carry. */
const MAX_NOTE = 4000;
const MAX_WRITTEN = 80;
const MAX_SEGMENT_CHARS = 60_000;

const STATIC: Record<string, [file: string, type: string]> = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
  "/render.js": ["render.js", "text/javascript; charset=utf-8"],
  "/lecture.js": ["lecture.js", "text/javascript; charset=utf-8"],
  "/whiteboard.js": ["whiteboard.js", "text/javascript; charset=utf-8"],
  "/narration.js": ["narration.js", "text/javascript; charset=utf-8"],
  "/latex-input.js": ["latex-input.js", "text/javascript; charset=utf-8"],
};

// Browser builds of the rendering libraries, served from node_modules so the page needs no CDN.
// Only these files, plus KaTeX fonts by exact name pattern, are reachable.
// Resolved on first use, not at import, so a missing package (no `npm install` after a pull)
// only breaks math rendering instead of stopping the whole server.
const require = createRequire(import.meta.url);
let vendorTable: { files: Record<string, [file: string, type: string]>; fonts: string } | null = null;

function vendorDirs() {
  if (vendorTable) return vendorTable;
  try {
    const katex = dirname(require.resolve("katex"));
    const markdownIt = dirname(require.resolve("markdown-it"));
    vendorTable = {
      files: {
        "/vendor/katex.mjs": [join(katex, "katex.mjs"), "text/javascript; charset=utf-8"],
        "/vendor/katex.min.css": [join(katex, "katex.min.css"), "text/css; charset=utf-8"],
        "/vendor/markdown-it.mjs": [join(markdownIt, "browser", "markdown-it.esm.min.mjs"), "text/javascript; charset=utf-8"],
      },
      fonts: join(katex, "fonts"),
    };
    return vendorTable;
  } catch {
    return null;
  }
}

const FONT = /^\/vendor\/fonts\/(KaTeX_[A-Za-z0-9_-]+\.(woff2|woff|ttf))$/;

function vendorFile(path: string): [file: string, type: string] | null {
  if (!path.startsWith("/vendor/")) return null;
  const dirs = vendorDirs();
  if (!dirs) return null;
  if (Object.hasOwn(dirs.files, path)) return dirs.files[path]!;
  const m = FONT.exec(path);
  return m ? [join(dirs.fonts, m[1]!), `font/${m[2]}`] : null;
}

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req as AsyncIterable<Buffer>) {
    size += c.length;
    if (size > MAX_JSON) throw new HttpError(413, "Request too large");
    chunks.push(c);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "Invalid JSON");
  }
}

export function createApp(opts: AppOptions = {}): Server {
  const env = opts.env ?? process.env;
  const dataDir = opts.dataDir ?? defaultDataDir(env);
  const tmpDir = join(dataDir, "tmp");
  const publicDir = opts.publicDir ?? fileURLToPath(new URL("../public/", import.meta.url));
  const library = new Library(dataDir);

  const resolveProvider = (): Promise<LLMProvider> => createProvider({ env });

  async function courseView(c: CourseMeta) {
    const materials = await Promise.all(
      c.materials.map(async (m) => {
        const src = await library.source(c.id, m.id).catch(() => null);
        return {
          id: m.id,
          file: m.file,
          pages: src?.index.pages ?? 0,
          chapters: src?.index.chapters.length ?? 0,
          outline: (src?.index.chapters ?? []).map(({ id, number, title, startPage, endPage, part }) => ({
            id, number, title, startPage, endPage, part,
          })),
          hasPdf: await library.hasPdf(c.id, m.id),
        };
      }),
    );
    return { id: c.id, name: c.name, families: c.families, activeMaterial: c.activeMaterial ?? materials[0]?.id ?? null, materials };
  }

  async function overview() {
    const courses = await library.list();
    // With nothing chosen yet, open the newest course instead of showing an empty board.
    const active = (await library.activeCourseId()) ?? courses[0]?.id ?? null;
    return { courses: await Promise.all(courses.map(courseView)), active, families: FAMILIES };
  }

  async function handle(req: IncomingMessage, res: ServerResponse, server: Server): Promise<void> {
    const port = (server.address() as { port: number }).port;
    const host = req.headers.host ?? "";
    // Blocks DNS rebinding: only loopback names on our own port.
    if (!new RegExp(`^(localhost|127\\.0\\.0\\.1):${port}$`).test(host)) throw new HttpError(403, "Bad host");
    const origin = req.headers.origin;
    // Blocks cross-site POSTs from other web pages. Non-browser clients send no Origin.
    if (req.method !== "GET" && origin !== undefined && origin !== `http://${host}`) {
      throw new HttpError(403, "Cross-origin request refused");
    }
    const path = new URL(req.url ?? "/", `http://${host}`).pathname;

    if (req.method === "GET" && STATIC[path]) {
      const [file, type] = STATIC[path]!;
      res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
      createReadStream(join(publicDir, file)).on("error", () => res.destroy()).pipe(res);
      return;
    }

    const vendor = req.method === "GET" ? vendorFile(path) : null;
    if (vendor) {
      const [file, type] = vendor;
      const st = await stat(file).catch(() => null);
      if (!st) throw new HttpError(404, "Not found");
      // URLs carry no version, so revalidate: a library update must not meet a stale copy.
      const etag = `"${st.size}-${st.mtimeMs}"`;
      if (req.headers["if-none-match"] === etag) {
        res.writeHead(304, { etag, "cache-control": "no-cache" });
        res.end();
        return;
      }
      res.writeHead(200, { "content-type": type, "cache-control": "no-cache", etag });
      createReadStream(file).on("error", () => res.destroy()).pipe(res);
      return;
    }

    if (req.method === "GET" && path === "/api/status") {
      try {
        return sendJson(res, 200, { ok: true, provider: (await resolveProvider()).id });
      } catch (e) {
        return sendJson(res, 503, { ok: false, error: (e as Error).message });
      }
    }

    if (req.method === "POST" && path === "/api/chat") return chat(req, res);
    if (req.method === "POST" && path === "/api/lecture") return liveLecture(req, res);

    // /api/courses[/select], /api/courses/:course, /api/courses/:course/materials[/:material/(select|pdf)]
    // and /api/courses/:course/lectures[/:id[/segments/:segment/deliver]]
    const seg = path.split("/").filter(Boolean).map(decodeURIComponent);
    if (seg[0] === "api" && seg[1] === "courses") {
      const [, , a, b, c, d, e, f, ...rest] = seg;
      if (rest.length) throw new HttpError(404, "Not found");
      if (req.method === "GET" && !a) return sendJson(res, 200, await overview());
      if (req.method === "POST" && !a) {
        const body = await readJson(req);
        const course = await library.create(body.name, body.families);
        await library.setActiveCourse(course.id);
        return sendJson(res, 201, { course: await courseView(course) });
      }
      if (req.method === "POST" && a === "select" && !b) {
        const id = String((await readJson(req)).id ?? "");
        await library.setActiveCourse(id);
        return sendJson(res, 200, await overview());
      }
      if (req.method === "PATCH" && a && !b) {
        const course = await library.setFamilies(a, (await readJson(req)).families);
        return sendJson(res, 200, { course: await courseView(course) });
      }
      if (a && b === "lectures") {
        if (c && d === "segments" && e && (f === "deliver" || f === "respond") && req.method === "POST") {
          return deliver(req, res, a, c, e, f === "respond");
        }
        if (e || f) throw new HttpError(404, "Not found");
        return lectures(req, res, a, c, d);
      }
      if (a && b === "materials") {
        if (req.method === "POST" && !c) return upload(req, res, a);
        if (req.method === "POST" && c && d === "select") {
          const course = await library.setActiveMaterial(a, c);
          return sendJson(res, 200, { course: await courseView(course) });
        }
        if (req.method === "GET" && c && d === "pdf") return servePdf(res, a, c);
      }
    }
    throw new HttpError(404, "Not found");
  }

  /** /api/courses/:course/lectures[/:id]: create (POST), list, get, and move to a segment (PATCH). */
  async function lectures(req: IncomingMessage, res: ServerResponse, courseId: string, id?: string, extra?: string): Promise<void> {
    if (extra) throw new HttpError(404, "Not found");
    const course = await library.get(courseId);
    if (!course) throw new HttpError(404, "No such course");
    const store = new LectureStore(library.courseDir(course.id));

    if (!id && req.method === "GET") return sendJson(res, 200, { lectures: await store.list() });
    if (!id && req.method === "POST") {
      const body = await readJson(req);
      const ref = body.ref;
      const regenerate = body.regenerate;
      if (typeof ref !== "string" || !REF.test(ref)) throw new HttpError(400, "Send a chapter ref like <textbook>:<chapter>");
      // One lecture per chapter: asking again opens the saved one, unless a new one is asked for.
      if (regenerate !== true) {
        const existing = await store.findByKey(`ref:${ref}`);
        if (existing) return sendJson(res, 200, { lecture: existing, existing: true });
      }
      const [materialId, chapterNum] = ref.split(":") as [string, string];
      const material = course.materials.find((m) => m.id === materialId);
      const source = material ? await library.source(course.id, material.id) : null;
      const chapter = source?.index.chapters.find((ch) => ch.id === Number(chapterNum));
      if (!material || !source || !chapter) throw new HttpError(404, "No such chapter");

      let provider: LLMProvider;
      try {
        provider = await resolveProvider();
      } catch (e) {
        throw new HttpError(503, (e as Error).message);
      }
      const ac = new AbortController();
      res.on("close", () => ac.abort());
      const { text } = capAtPage(await source.text(chapter.id), MAX_PLAN_CHARS);
      let draft;
      try {
        draft = await generatePlan(
          provider,
          { chapterTitle: chapter.title, startPage: chapter.startPage, endPage: chapter.endPage, material: text },
          { signal: ac.signal },
        );
      } catch (e) {
        if (ac.signal.aborted) return void res.end(); // the student left; nothing was saved
        if (e instanceof PlanError) throw new HttpError(502, `The model's lecture plan was not usable: ${e.message}`);
        throw new HttpError(502, `The model could not plan the lecture: ${(e as Error).message}`);
      }
      const lecture = await store.create(
        course.id,
        { ref, material: material.file, chapterTitle: chapter.title, startPage: chapter.startPage, endPage: chapter.endPage },
        draft,
      );
      return sendJson(res, 201, { lecture });
    }
    if (id && req.method === "GET") {
      const lecture = await store.get(id);
      if (!lecture) throw new HttpError(404, "No such lecture");
      return sendJson(res, 200, { lecture });
    }
    if (id && req.method === "PATCH") {
      const current = (await readJson(req)).current;
      if (typeof current !== "string") throw new HttpError(400, "Send the segment id as current");
      return sendJson(res, 200, { lecture: await store.setCurrent(id, current) });
    }
    throw new HttpError(404, "Not found");
  }

  /**
   * POST /api/courses/:course/lectures/:id/segments/:segment/deliver: teaches one segment.
   * Streams NDJSON block events (`start`, `delta`, `end`), then `done` once the teaching is
   * saved, or `error`. A stream the student aborts saves nothing.
   */
  async function deliver(
    req: IncomingMessage,
    res: ServerResponse,
    courseId: string,
    lectureId: string,
    segmentId: string,
    respond: boolean,
  ): Promise<void> {
    // /respond: the student wrote `note` on the board after `written` was on it; the model answers
    // and carries on. The saved teaching is the written blocks, the note, then the reply.
    let written: Block[] = [];
    let note = "";
    if (respond) {
      const body = await readJson(req);
      note = typeof body.note === "string" ? body.note.trim().slice(0, MAX_NOTE) : "";
      if (!note) throw new HttpError(400, "Write something on the board first");
      const raw: unknown[] = Array.isArray(body.blocks) ? body.blocks : [];
      if (raw.length > MAX_WRITTEN) throw new HttpError(400, "Too many blocks");
      written = raw.map((b: any) => {
        const kind = b?.kind;
        if (!["say", "board", "check", "plot", "student"].includes(kind) || typeof b.text !== "string" || b.text.length > MAX_NOTE * 4) {
          throw new HttpError(400, "Bad block");
        }
        return { kind, text: b.text } as Block;
      });
    }
    const course = await library.get(courseId);
    if (!course) throw new HttpError(404, "No such course");
    const store = new LectureStore(library.courseDir(course.id));
    const lecture = await store.get(lectureId);
    if (!lecture) throw new HttpError(404, "No such lecture");
    const index = lecture.segments.findIndex((s) => s.id === segmentId);
    if (index < 0) throw new HttpError(404, "No such segment");
    const segment = lecture.segments[index]!;
    const [materialId, chapterNum] = lecture.source.ref.split(":") as [string, string];
    const source = course.materials.some((m) => m.id === materialId) ? await library.source(course.id, materialId).catch(() => null) : null;
    if (!source || !source.index.chapters.some((ch) => ch.id === Number(chapterNum))) {
      throw new HttpError(409, "This lecture's textbook is no longer in the course");
    }

    let provider: LLMProvider;
    try {
      provider = await resolveProvider();
    } catch (e) {
      throw new HttpError(503, (e as Error).message);
    }
    const ac = new AbortController();
    res.on("close", () => ac.abort());
    const pages = slicePages(await source.text(Number(chapterNum)), segment.pages.start, segment.pages.end);
    const material = capAtPage(pages, MAX_SEGMENT_CHARS).text;

    res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" });
    // Waits for the socket to drain, so a client that stops reading (the student is looking at
    // something else) stalls the model instead of letting the server buffer the whole reply.
    const emit = async (o: unknown) => {
      if (res.writable && !res.write(JSON.stringify(o) + "\n")) {
        await new Promise<void>((r) => {
          res.once("drain", r);
          res.once("close", r);
        });
      }
    };
    const parser = new SegmentParser();
    // What the student wrote in other segments, so the model keeps it in mind.
    const notes = Object.entries(lecture.delivered ?? {})
      .filter(([id]) => id !== segment.id)
      .flatMap(([, d]) => d.blocks.filter((b) => b.kind === "student").map((b) => b.text));
    const input = {
      lectureTitle: lecture.title,
      chapterTitle: lecture.source.chapterTitle,
      segments: lecture.segments,
      index,
      material,
      families: course.families,
      notes,
    };
    try {
      const events = respond
        ? respondToStudent(provider, input, written, note, { signal: ac.signal, parser })
        : deliverSegment(provider, input, { signal: ac.signal, parser });
      for await (const evt of events) await emit(evt);
      if (ac.signal.aborted) return void res.end();
      if (!parser.blocks.length) throw new Error("The model wrote nothing to teach");
      const all = respond ? [...written, { kind: "student" as const, text: note }, ...parser.blocks] : parser.blocks;
      const saved = await store.saveDelivery(lecture.id, segment.id, all);
      await emit({ t: "done", delivery: saved.delivered![segment.id] });
    } catch (e) {
      if (!ac.signal.aborted) await emit({ t: "error", message: (e as Error).message });
    }
    res.end();
  }

  async function servePdf(res: ServerResponse, courseId: string, materialId: string): Promise<void> {
    const file = library.pdfPath(courseId, materialId);
    const st = await stat(file).catch(() => null);
    if (!st) throw new HttpError(404, "PDF not stored");
    res.writeHead(200, {
      "content-type": "application/pdf",
      "content-length": st.size,
      "content-disposition": "inline",
      "cache-control": "no-store",
    });
    createReadStream(file).on("error", () => res.destroy()).pipe(res);
  }

  async function upload(req: IncomingMessage, res: ServerResponse, courseId: string): Promise<void> {
    let filename = "";
    try {
      filename = decodeURIComponent(String(req.headers["x-filename"] ?? ""));
    } catch {
      /* falls through to the check below */
    }
    if (!/\.pdf$/i.test(filename) || filename.length > 200) throw new HttpError(400, "Upload a .pdf file");
    if (!(await library.get(courseId))) throw new HttpError(404, "No such course");

    await mkdir(tmpDir, { recursive: true });
    const tmp = join(tmpDir, `${randomUUID()}.part`);
    let size = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        size += chunk.length;
        cb(size > MAX_UPLOAD ? new HttpError(413, "PDF larger than 300 MB") : null, chunk);
      },
    });
    try {
      const out = await open(tmp, "w");
      await pipeline(req, limit, out.createWriteStream());
      const head = Buffer.alloc(5);
      const fh = await open(tmp, "r");
      await fh.read(head, 0, 5, 0);
      await fh.close();
      if (head.toString("latin1") !== "%PDF-") throw new HttpError(400, "Not a PDF file");
      await library.addMaterial(courseId, tmp, filename); // moves tmp into the course
      const course = (await library.get(courseId))!;
      sendJson(res, 200, { course: await courseView(course) });
    } finally {
      await rm(tmp, { force: true });
    }
  }

  async function loadSources(course: CourseMeta | null): Promise<ContextSource[]> {
    const sources: ContextSource[] = [];
    for (const m of course?.materials ?? []) {
      const source = await library.source(course!.id, m.id).catch(() => null);
      if (source) sources.push({ id: m.id, label: m.file, source });
    }
    return sources;
  }

  const tocOf = (sources: ContextSource[]) =>
    sources
      .map(({ label, source }) => {
        const lines = source.index.chapters.map(
          (c) => `  ${c.number !== undefined ? `ch ${c.number}` : "-"}: ${c.title} (p${c.startPage}-${c.endPage})`,
        );
        return `${label}\n${lines.join("\n")}`;
      })
      .join("\n");

  const labelOf = (ctx: Awaited<ReturnType<typeof buildContext>> | null, multi: boolean) =>
    (ctx?.picked ?? [])
      .map(({ material, chapter: c }) =>
        `${multi ? `${material} · ` : ""}${c.number !== undefined ? `Ch ${c.number}: ` : ""}${c.title} (p${c.startPage}-${c.endPage})`,
      )
      .join("; ");

  /** /api/lecture (the /lecture chat command): streams a lecture as board blocks: {t:"block",block} lines, then {t:"done"}. */
  async function liveLecture(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJson(req);
    const prompt = typeof body.prompt === "string" ? body.prompt.trim().slice(0, 2000) : "";
    if (!prompt) throw new HttpError(400, "Say what to lecture on, e.g. /lecture chapter 7");
    let provider: LLMProvider;
    try {
      provider = await resolveProvider();
    } catch (e) {
      throw new HttpError(503, (e as Error).message);
    }
    const course = typeof body.courseId === "string" ? await library.get(body.courseId) : null;
    if (typeof body.courseId === "string" && !course) throw new HttpError(404, "No such course");
    // One lecture per request: asking for the same thing again plays the saved one, unless a new one is asked for.
    if (course && body.regenerate !== true) {
      const existing = await new LectureStore(library.courseDir(course.id)).findByKey(lectureKey({ live: { prompt, blocks: [] }, source: { ref: "live" } as any }));
      if (existing) {
        res.writeHead(200, {
          "content-type": "application/x-ndjson; charset=utf-8",
          "cache-control": "no-store",
          "x-existing": existing.id,
          "x-existing-title": encodeURIComponent(existing.title),
        });
        return void res.end(JSON.stringify({ t: "existing", id: existing.id }) + "\n");
      }
    }
    const sources = await loadSources(course);

    const ac = new AbortController();
    res.on("close", () => ac.abort());
    const asked: Message[] = [{ role: "user", content: prompt }];
    const routedRefs =
      sources.length && !hasExplicitRef(prompt) ? ((await routeChapters(provider, sources, asked, ac.signal)) ?? undefined) : undefined;
    const ctx = sources.length ? await buildContext(sources, prompt, { activeId: course!.activeMaterial, routedRefs, maxChars: 120_000 }) : null;

    let system = "You are a professor giving a lecture at a whiteboard. Your output is drawn on the board block by block, in order, as if you were writing it live.\n\n" + LECTURE_FORMAT + "\n\n" + styleInstructions(course?.families);
    if (course && ctx?.material) {
      system += `\nThe course is "${course.name}". Teach from this material (a lecture, not a transcript):\n<course_material>\n${ctx.material}</course_material>\n`;
    } else if (course && sources.length) {
      system += `\nThe course is "${course.name}" with these materials:\n${tocOf(sources)}\n`;
      system += ctx?.refMissing
        ? "The requested chapter is not in the course's split. Write a one-block lecture: a @title saying so, then a @text listing the available chapters.\n"
        : "No chapter matched. Lecture from general knowledge and say so in the first @text block.\n";
    } else {
      system += "\nThere is no course material. Lecture from general knowledge.\n";
    }

    res.writeHead(200, {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store",
      "x-context": encodeURIComponent(labelOf(ctx, sources.length > 1)),
    });
    const emit = (o: unknown) => res.writable && res.write(JSON.stringify(o) + "\n");
    const made: LectureBlock[] = [];
    const parser = new LectureParser((block) => {
      made.push(block);
      emit({ t: "block", block });
    });
    try {
      for (const w of ctx?.warnings ?? []) emit({ t: "warning", message: w });
      for await (const text of provider.stream({
        messages: [{ role: "system", content: system }, { role: "user", content: `Give a lecture: ${prompt}` }],
        maxTokens: 12_000,
        signal: ac.signal,
      })) {
        parser.push(text);
      }
      parser.end();
      if (parser.dropped) emit({ t: "warning", message: `${parser.dropped} block(s) could not be drawn and were skipped.` });
      // A finished lecture of a course is kept with the course, so it can be played back.
      let saved: string | undefined;
      if (course && made.length && !ac.signal.aborted) {
        try {
          saved = (await new LectureStore(library.courseDir(course.id)).createLive(course.id, prompt, made)).id;
        } catch (e) {
          emit({ t: "warning", message: `The lecture could not be saved: ${(e as Error).message}` });
        }
      }
      emit({ t: "done", saved });
    } catch (e) {
      if (!ac.signal.aborted) emit({ t: "error", message: (e as Error).message });
    }
    res.end();
  }

  async function chat(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJson(req);
    const history: Message[] = (Array.isArray(body.messages) ? body.messages : [])
      .filter((m: any) => (m?.role === "user" || m?.role === "assistant") && typeof m.content === "string")
      .slice(-MAX_HISTORY)
      .map((m: any) => ({ role: m.role, content: String(m.content).slice(0, 20_000) }));
    const last = history.at(-1);
    if (last?.role !== "user" || !last.content.trim()) throw new HttpError(400, "Send a user message");

    let provider: LLMProvider;
    try {
      provider = await resolveProvider();
    } catch (e) {
      throw new HttpError(503, (e as Error).message);
    }

    const course = typeof body.courseId === "string" ? await library.get(body.courseId) : null;
    if (typeof body.courseId === "string" && !course) throw new HttpError(404, "No such course");
    const sources: ContextSource[] = [];
    for (const m of course?.materials ?? []) {
      const source = await library.source(course!.id, m.id).catch(() => null);
      if (source) sources.push({ id: m.id, label: m.file, source });
    }
    const fallbackRefs = (Array.isArray(body.contextRefs) ? body.contextRefs : []).filter(
      (r: unknown): r is string => typeof r === "string" && REF.test(r),
    );
    const ac = new AbortController();
    res.on("close", () => ac.abort());
    // "chapter 3" / "the first chapter" are resolved by number. Anything else is routed by the
    // model from the table of contents; if that fails we fall back to keyword search.
    const routedRefs =
      course && sources.length && !hasExplicitRef(last.content)
        ? ((await routeChapters(provider, sources, history, ac.signal)) ?? undefined)
        : undefined;
    const ctx = course && sources.length ? await buildContext(sources, last.content, { activeId: course.activeMaterial, fallbackRefs, routedRefs }) : null;

    let system =
      "You are the teaching assistant beside a lecture whiteboard. Be clear and concise.\n" +
      "Format replies in Markdown. Write all math in LaTeX: $...$ inline, $$...$$ on its own line for displayed equations. " +
      "Show working step by step, one displayed equation per step. Never put math in code blocks.\n\n" +
      tutorInstructions();
    if (course && ctx) {
      const toc = sources
        .map(({ label, source }) => {
          const lines = source.index.chapters.map(
            (c) => `  ${c.number !== undefined ? `ch ${c.number}` : "-"}: ${c.title} (p${c.startPage}-${c.endPage})`,
          );
          return `${label}\n${lines.join("\n")}`;
        })
        .join("\n");
      system += `\nThe student is studying the course "${course.name}". Its materials and tables of contents:\n${toc}\n`;
      if (ctx.material) {
        system += `\nRelevant course material. Ground answers in it and cite pages like [p81]:\n<course_material>\n${ctx.material}</course_material>\n`;
      } else if (ctx.refMissing) {
        system += "\nThe student named a chapter or part that is not in this course's split. Say so and list the available chapters. Do not guess.\n";
      } else {
        system += "\nNo chapter matched this question. Answer from general knowledge and say the course material was not consulted.\n";
      }
    } else if (course) {
      system += `\nThe student's course "${course.name}" has no material yet. Answer from general knowledge.\n`;
    }

    const multi = sources.length > 1;
    const label = (ctx?.picked ?? [])
      .map(({ material, chapter: c }) =>
        `${multi ? `${material} · ` : ""}${c.number !== undefined ? `Ch ${c.number}: ` : ""}${c.title} (p${c.startPage}-${c.endPage})`,
      )
      .join("; ");
    res.writeHead(200, {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store",
      "x-context": encodeURIComponent(label),
      "x-context-refs": (ctx?.picked ?? []).map((p) => p.ref).join(","),
    });
    const emit = (o: unknown) => res.writable && res.write(JSON.stringify(o) + "\n");
    try {
      for (const w of ctx?.warnings ?? []) emit({ t: "warning", message: w });
      for await (const text of provider.stream({
        messages: [{ role: "system", content: system }, ...history],
        maxTokens: 4096,
        signal: ac.signal,
      })) {
        emit({ t: "delta", text });
      }
    } catch (e) {
      if (!ac.signal.aborted) emit({ t: "error", message: (e as Error).message });
    }
    res.end();
  }

  const server: Server = createServer((req, res) => {
    handle(req, res, server).catch((e) => {
      const known = e instanceof HttpError || e instanceof LibraryError || e instanceof LectureError;
      if (!known) console.error(e);
      if (res.headersSent) return void res.end();
      sendJson(res, known ? (e as HttpError).status : 500, { error: known ? (e as Error).message : "Internal error" });
    });
  });
  return server;
}
