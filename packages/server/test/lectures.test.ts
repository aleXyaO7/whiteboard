import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "../src/app.js";

let server: Server;
let base: string;
let dataDir: string;

before(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "wb-lec-"));
  // A course with one textbook, laid out as Library and loadSource expect.
  const book = join(dataDir, "courses", "algebra", "book");
  await mkdir(book, { recursive: true });
  await writeFile(join(dataDir, "courses", "algebra", "course.json"), JSON.stringify({ name: "Algebra" }));
  await writeFile(
    join(book, "index.json"),
    JSON.stringify({
      file: "book.pdf",
      pages: 30,
      chars: 100,
      method: "outline",
      chapters: [
        { id: 1, title: "Quadratics", startPage: 10, endPage: 20, chars: 50, number: 3 },
        { id: 2, title: "Broken chapter", startPage: 21, endPage: 30, chars: 50, number: 4 },
        { id: 3, title: "Throws chapter", startPage: 21, endPage: 30, chars: 50, number: 5 },
        { id: 4, title: "Mute chapter", startPage: 21, endPage: 30, chars: 50, number: 6 },
        { id: 5, title: "Dies chapter", startPage: 21, endPage: 30, chars: 50, number: 7 },
        { id: 6, title: "Slow chapter", startPage: 21, endPage: 30, chars: 50, number: 8 },
      ],
    }),
  );
  await writeFile(join(book, "chapter-001.txt"), "[Page 10]\nax^2 + bx + c = 0\n\n");
  await writeFile(join(book, "chapter-002.txt"), "[Page 21]\nbroken\n\n");
  await writeFile(join(book, "chapter-003.txt"), "[Page 21]\nthrows\n\n");
  for (const n of [4, 5, 6]) await writeFile(join(book, `chapter-00${n}.txt`), "[Page 21]\ntext\n\n");

  const plugin = fileURLToPath(new URL("./fake-llm.mjs", import.meta.url));
  server = createApp({
    dataDir,
    env: { LLM_PLUGINS: plugin, LLM_PROVIDER: "fake" },
    publicDir: fileURLToPath(new URL("../../public/", import.meta.url)),
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise((r) => server.close(r));
  await rm(dataDir, { recursive: true, force: true });
});

const call = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(base + path, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: (await r.json().catch(() => null)) as any };
};
const L = "/api/courses/algebra/lectures";

test("creates a lecture plan for a chapter, then lists, gets and moves through it", async () => {
  const made = await call("POST", L, { ref: "book:1" });
  assert.equal(made.status, 201, JSON.stringify(made.json));
  const lec = made.json.lecture;
  assert.equal(lec.title, "Fake lecture");
  assert.deepEqual(lec.segments.map((s: any) => s.id), ["s1", "s2", "s3"]);
  assert.equal(lec.current, "s1");
  assert.deepEqual(lec.source, { ref: "book:1", material: "book.pdf", chapterTitle: "Quadratics", startPage: 10, endPage: 20 });
  assert.deepEqual(lec.segments[0].pages, { start: 10, end: 20 });

  const list = await call("GET", L);
  assert.equal(list.status, 200);
  assert.deepEqual(list.json.lectures.map((l: any) => l.id), [lec.id]);
  assert.equal(list.json.lectures[0].segments, 3);

  const got = await call("GET", `${L}/${lec.id}`);
  assert.equal(got.json.lecture.id, lec.id);

  const moved = await call("PATCH", `${L}/${lec.id}`, { current: "s2" });
  assert.equal(moved.status, 200);
  assert.equal(moved.json.lecture.current, "s2");
  assert.equal((await call("GET", `${L}/${lec.id}`)).json.lecture.current, "s2");
});

test("lecture folder does not show up as a textbook", async () => {
  const { json } = await call("GET", "/api/courses");
  const course = json.courses.find((c: any) => c.id === "algebra");
  assert.deepEqual(course.materials.map((m: any) => m.id), ["book"]);
});

test("rejects bad refs, unknown courses, lectures and segments", async () => {
  assert.equal((await call("POST", L, { ref: "nope" })).status, 400);
  assert.equal((await call("POST", L, {})).status, 400);
  assert.equal((await call("POST", L, { ref: "book:9" })).status, 404);
  assert.equal((await call("POST", L, { ref: "other:1" })).status, 404);
  assert.equal((await call("POST", "/api/courses/nocourse/lectures", { ref: "book:1" })).status, 404);
  assert.equal((await call("GET", "/api/courses/nocourse/lectures")).status, 404);
  assert.equal((await call("GET", `${L}/zzzz-00000000`)).status, 404);
  assert.equal((await call("GET", `${L}/..%2F..%2Fcourse`)).status, 404);
  const { json } = await call("POST", L, { ref: "book:1" });
  assert.equal((await call("PATCH", `${L}/${json.lecture.id}`, { current: "s9" })).status, 400);
  assert.equal((await call("PATCH", `${L}/zzzz-00000000`, { current: "s1" })).status, 404);
});

test("an unusable plan from the model is a 502 and nothing is saved", async () => {
  const before = (await call("GET", L)).json.lectures.length;
  const r = await call("POST", L, { ref: "book:2" });
  assert.equal(r.status, 502);
  assert.match(r.json.error, /plan/i);
  assert.equal((await call("GET", L)).json.lectures.length, before);
});

test("a provider failure is a 502 with its message, not an internal error", async () => {
  const r = await call("POST", L, { ref: "book:3" });
  assert.equal(r.status, 502);
  assert.match(r.json.error, /rate limited/);
});

test("fast concurrent segment moves all succeed", async () => {
  const { json } = await call("POST", L, { ref: "book:1" });
  const rs = await Promise.all(Array.from({ length: 30 }, (_, i) => call("PATCH", `${L}/${json.lecture.id}`, { current: `s${(i % 3) + 1}` })));
  assert.deepEqual(rs.map((r) => r.status).filter((s) => s !== 200), []);
});

/* ---------- delivery ---------- */

/** Starts a lecture on chapter `ch` and posts to its first segment's deliver route. */
async function deliverFirst(ch: number, init: RequestInit = {}) {
  const { json } = await call("POST", L, { ref: `book:${ch}` });
  const id = json.lecture.id as string;
  const r = await fetch(`${base}${L}/${id}/segments/s1/deliver`, { method: "POST", ...init });
  return { id, r };
}

const events = async (r: Response) =>
  (await r.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l) as { t: string; [k: string]: any });

test("delivering a segment streams blocks and saves them", async () => {
  const { id, r } = await deliverFirst(1);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type") ?? "", /ndjson/);
  const evts = await events(r);
  const blocks = evts.filter((e) => e.t === "end").map((e) => e.block);
  assert.deepEqual(blocks, [
    { kind: "say", text: "Teaching Intro." },
    { kind: "board", text: "$$x^2$$" },
    { kind: "check", text: "Why?" },
  ]);
  const done = evts.at(-1)!;
  assert.equal(done.t, "done");
  assert.deepEqual(done.delivery.blocks, blocks);
  const saved = (await call("GET", `${L}/${id}`)).json.lecture;
  assert.deepEqual(saved.delivered.s1.blocks, blocks);
});

test("the course's subject families reach the teaching prompt", async () => {
  assert.equal((await call("PATCH", "/api/courses/algebra", { families: ["proof-maths"] })).status, 200);
  try {
    const evts = await events((await deliverFirst(1)).r);
    assert.equal(evts.find((e) => e.t === "end")!.block.text, "Teaching Intro with proof rules.");
  } finally {
    await call("PATCH", "/api/courses/algebra", { families: [] });
  }
});

test("families are validated and returned with the course", async () => {
  assert.equal((await call("PATCH", "/api/courses/algebra", { families: ["astrology"] })).status, 400);
  const ok = await call("PATCH", "/api/courses/algebra", { families: ["sciences"] });
  assert.deepEqual(ok.json.course.families, ["sciences"]);
  const all = await call("GET", "/api/courses");
  assert.ok(all.json.families.some((f: { id: string }) => f.id === "sciences"));
  await call("PATCH", "/api/courses/algebra", { families: [] });
  assert.equal((await call("PATCH", "/api/courses/nope", { families: [] })).status, 404);
});

test("an empty or broken teaching stream is an error event and nothing is saved", async () => {
  for (const ch of [4, 5]) {
    const { id, r } = await deliverFirst(ch);
    const evts = await events(r);
    assert.equal(evts.at(-1)!.t, "error", `chapter ${ch}`);
    assert.equal((await call("GET", `${L}/${id}`)).json.lecture.delivered, undefined);
  }
});

test("an aborted delivery saves nothing", async () => {
  const ac = new AbortController();
  const { id, r } = await deliverFirst(6, { signal: ac.signal });
  const reader = r.body!.getReader();
  await reader.read(); // the first block arrived
  ac.abort();
  await reader.read().catch(() => {});
  await new Promise((res) => setTimeout(res, 100));
  assert.equal((await call("GET", `${L}/${id}`)).json.lecture.delivered, undefined);
});

test("unknown lectures and segments are 404", async () => {
  const { json } = await call("POST", L, { ref: "book:1" });
  const id = json.lecture.id;
  assert.equal((await call("POST", `${L}/${id}/segments/s9/deliver`)).status, 404);
  assert.equal((await call("POST", `${L}/zz-00000000/segments/s1/deliver`)).status, 404);
  assert.equal((await call("GET", `${L}/${id}/segments/s1/deliver`)).status, 404);
  assert.equal((await call("POST", `${L}/${id}/segments/s1/deliver/x`)).status, 404);
});

test("creating a course rejects unknown families; any course id can be patched", async () => {
  assert.equal((await call("POST", "/api/courses", { name: "Select", families: ["astrology"] })).status, 400);
  const made = await call("POST", "/api/courses", { name: "Select", families: ["computing"] });
  assert.equal(made.status, 201);
  assert.equal(made.json.course.id, "select");
  assert.deepEqual(made.json.course.families, ["computing"]);
  const patched = await call("PATCH", "/api/courses/select", { families: ["sciences"] });
  assert.equal(patched.status, 200);
  assert.deepEqual(patched.json.course.families, ["sciences"]);
});
