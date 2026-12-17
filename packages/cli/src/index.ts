#!/usr/bin/env node
import { copyFile, mkdir, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import {
  buildContext,
  capAtPage,
  createProvider,
  Library,
  loadDotEnv,
  type ContextSource,
  type CourseMeta,
  type LoadedSource,
} from "@whiteboard/core";

const MAX_PROMPT_CHARS = 200_000;

const USAGE = `whiteboard <command>

  check                                      Send a test prompt to the configured provider
  courses                                    List courses and their textbooks
  ingest   <file.pdf> [--course <name>]      Split a PDF into chapters and add it to a course
                                             (default course: named after the PDF)
  chapters <course>[/<textbook>]             List the detected chapters
  ask      <course>[/<textbook>] "<question>"
             [--chapter <id>] [--top <n>]    Retrieve the best chapter(s) and ask the provider.
                                             "chapter 3" / "part III" in the question select by number.
                                             --chapter needs a single textbook.

Files live in sources/courses/<course>/<textbook>/ (override with WHITEBOARD_DIR).
Provider comes from --provider, LLM_PROVIDER, or .env keys (see .env.example).`;

function listChapters(source: LoadedSource): void {
  for (const c of source.index.chapters) {
    const num = c.number !== undefined ? `ch ${c.number}` : "-";
    const part = c.part ? `  [${c.part}]` : "";
    console.log(
      `${String(c.id).padStart(3)}  ${num.padEnd(5)} p${c.startPage}-${c.endPage}  ${(c.chars / 1000).toFixed(0)}k chars  ${c.title}${part}`,
    );
  }
}

/** "course" or "course/textbook". Accepts the folder name or the display name of the course. */
async function resolve(lib: Library, target: string): Promise<{ course: CourseMeta; textbooks: string[] }> {
  const [courseRef, textbook, ...extra] = target.split("/");
  if (!courseRef || extra.length) throw new Error(`Expected <course> or <course>/<textbook>, got "${target}"`);
  const courses = await lib.list();
  const course =
    courses.find((c) => c.id === courseRef) ?? courses.find((c) => c.name.toLowerCase() === courseRef.toLowerCase());
  if (!course) {
    throw new Error(`No course "${courseRef}". Run: whiteboard courses${courses.length ? "" : " (none yet; use ingest)"}`);
  }
  if (textbook) {
    if (!course.materials.some((m) => m.id === textbook)) {
      throw new Error(`No textbook "${textbook}" in ${course.id}. Have: ${course.materials.map((m) => m.id).join(", ") || "none"}`);
    }
    return { course, textbooks: [textbook] };
  }
  if (!course.materials.length) throw new Error(`Course "${course.id}" has no textbooks. Run: whiteboard ingest <file.pdf> --course ${course.id}`);
  return { course, textbooks: course.materials.map((m) => m.id) };
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      provider: { type: "string", short: "p" },
      course: { type: "string" },
      chapter: { type: "string", short: "c" },
      top: { type: "string", short: "t" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [cmd, ...rest] = positionals;
  if (!cmd || values.help) {
    console.log(USAGE);
    return cmd ? 0 : 1;
  }
  loadDotEnv();
  const env = { ...process.env };
  if (values.provider) env.LLM_PROVIDER = values.provider;
  const lib = new Library();

  if (cmd === "check") {
    const provider = await createProvider({ env });
    const t0 = Date.now();
    let out = "";
    for await (const chunk of provider.stream({
      messages: [{ role: "user", content: "Reply with exactly one word: pong" }],
      maxTokens: 20,
    })) {
      out += chunk;
    }
    console.log(`provider: ${provider.id}\nreply:    ${out.trim()}\nlatency:  ${Date.now() - t0} ms`);
    return out.trim() ? 0 : 1;
  }

  if (cmd === "courses") {
    const courses = await lib.list();
    if (!courses.length) console.log(`No courses in ${lib.coursesDir}`);
    for (const c of courses) {
      console.log(`${c.id}${c.name !== c.id ? `  (${c.name})` : ""}`);
      for (const m of c.materials) console.log(`  ${m.id}${m.id === c.activeMaterial ? " *" : ""}  ${m.file}`);
    }
    return 0;
  }

  if (cmd === "ingest") {
    const file = rest[0];
    if (!file) throw new Error("Usage: whiteboard ingest <file.pdf> [--course <name>]");
    const wanted = values.course ?? basename(file).replace(/\.pdf$/i, "");
    const existing = (await lib.list()).find((c) => c.id === wanted || c.name.toLowerCase() === wanted.toLowerCase());
    const course = existing ?? (await lib.create(wanted));
    // addMaterial moves the file it is given, so hand it a copy.
    await mkdir(join(lib.dir, "tmp"), { recursive: true });
    const tmp = join(lib.dir, "tmp", `${Date.now()}.part`);
    await copyFile(file, tmp);
    try {
      const { material } = await lib.addMaterial(course.id, tmp, basename(file));
      const src = (await lib.source(course.id, material.id))!;
      console.log(
        `course: ${course.id}  textbook: ${material.id}  pages: ${src.index.pages}  split by: ${src.index.method}\nsaved:  ${src.dir}`,
      );
      if (src.index.method === "windows") {
        console.warn("warning: no bookmarks or 'Chapter N' headings found, so the book was cut into fixed 25-page windows.");
      }
      listChapters(src);
    } finally {
      await rm(tmp, { force: true });
    }
    return 0;
  }

  if (cmd === "chapters") {
    if (!rest[0]) throw new Error("Usage: whiteboard chapters <course>[/<textbook>]");
    const { course, textbooks } = await resolve(lib, rest[0]);
    for (const id of textbooks) {
      const src = (await lib.source(course.id, id))!;
      if (textbooks.length > 1) console.log(`${id}  (${src.index.file})`);
      listChapters(src);
    }
    return 0;
  }

  if (cmd === "ask") {
    const [target, question] = rest;
    if (!target || !question) throw new Error('Usage: whiteboard ask <course>[/<textbook>] "<question>"');
    const { course, textbooks } = await resolve(lib, target);
    const sources: ContextSource[] = [];
    for (const id of textbooks) {
      const source = await lib.source(course.id, id);
      if (source) sources.push({ id, label: source.index.file, source });
    }

    let material = "";
    if (values.chapter) {
      if (sources.length !== 1) throw new Error(`--chapter needs one textbook: use ${course.id}/<textbook>`);
      const { source } = sources[0]!;
      const ch = source.index.chapters.find((c) => String(c.id) === values.chapter);
      if (!ch) throw new Error(`No chapter id ${values.chapter}. Run: whiteboard chapters ${course.id}/${sources[0]!.id}`);
      console.error(`using: #${ch.id} ${ch.title} (p${ch.startPage}-${ch.endPage})`);
      const cut = capAtPage(await source.text(ch.id), MAX_PROMPT_CHARS);
      if (cut.truncated) console.warn(`warning: chapter #${ch.id} too long, cut at ${MAX_PROMPT_CHARS} chars.`);
      material = cut.text;
    } else {
      const ctx = await buildContext(sources, question, {
        activeId: sources.length === 1 ? sources[0]!.id : course.activeMaterial,
        topK: Number(values.top ?? 1),
        maxChars: MAX_PROMPT_CHARS,
      });
      if (!ctx.picked.length) {
        throw new Error(
          ctx.refMissing
            ? `No chapter or part in the question matches this split. Run: whiteboard chapters ${target}`
            : "No chapter matches that question. Use --chapter <id>, or rephrase with terms from the book.",
        );
      }
      console.error(
        `using: ${ctx.picked.map((p) => `${p.material} #${p.chapter.id} ${p.chapter.title} (p${p.chapter.startPage}-${p.chapter.endPage})`).join("; ")}`,
      );
      for (const w of ctx.warnings) console.warn(`warning: ${w}.`);
      material = ctx.material;
    }

    const provider = await createProvider({ env });
    for await (const chunk of provider.stream({
      messages: [
        { role: "system", content: "Answer using only the course material provided. Cite page numbers like [p3]." },
        { role: "user", content: `<course_material>\n${material}</course_material>\n\n${question}` },
      ],
    })) {
      process.stdout.write(chunk);
    }
    process.stdout.write("\n");
    return 0;
  }

  console.error(`Unknown command "${cmd}"\n\n${USAGE}`);
  return 1;
}

main().then(
  (code) => process.exit(code),
  (err: Error) => {
    console.error(`error: ${err.message}`);
    process.exit(1);
  },
);
