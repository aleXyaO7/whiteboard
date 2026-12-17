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
      ],
    }),
  );
  await writeFile(join(book, "chapter-001.txt"), "[Page 10]\nax^2 + bx + c = 0\n\n");
  await writeFile(join(book, "chapter-002.txt"), "[Page 21]\nbroken\n\n");
  await writeFile(join(book, "chapter-003.txt"), "[Page 21]\nthrows\n\n");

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
