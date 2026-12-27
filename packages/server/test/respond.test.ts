import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "../src/app.js";

// POST .../segments/:id/respond: the student wrote on the board; the model answers and carries on.
let server: Server;
let base: string;
let dataDir: string;
const L = "/api/courses/algebra/lectures";

before(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "wb-resp-"));
  const book = join(dataDir, "courses", "algebra", "book");
  await mkdir(book, { recursive: true });
  await writeFile(join(dataDir, "courses", "algebra", "course.json"), JSON.stringify({ name: "Algebra" }));
  await writeFile(
    join(book, "index.json"),
    JSON.stringify({
      file: "book.pdf", pages: 30, chars: 100, method: "outline",
      chapters: [{ id: 1, title: "Quadratics", startPage: 10, endPage: 20, chars: 50, number: 3 }],
    }),
  );
  await writeFile(join(book, "chapter-001.txt"), "[Page 10]\nax^2 + bx + c = 0\n\n");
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

const post = (path: string, body?: unknown) =>
  fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const events = async (r: Response) => (await r.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l) as { t: string; [k: string]: any });
const newLecture = async () => ((await (await post(L, { ref: "book:1" })).json()) as any).lecture.id as string;
const lecture = async (id: string) => ((await (await fetch(`${base}${L}/${id}`)).json()) as any).lecture;

test("answers the note, and saves what was written, the note, then the reply", async () => {
  const id = await newLecture();
  const written = [{ kind: "say", text: "Intro." }, { kind: "board", text: "$$ax^2$$" }];
  const r = await post(`${L}/${id}/segments/s1/respond`, { blocks: written, note: "is $a$ nonzero?" });
  assert.equal(r.status, 200);
  const evts = await events(r);
  const reply = evts.filter((e) => e.t === "end").map((e) => e.block);
  assert.equal(reply.length, 2);
  assert.match(reply[0].text, /Replying to is \$a\$ nonzero\? \(turns 4,/); // system, brief, lecturer turn, note
  assert.equal(evts.at(-1)!.t, "done");
  const saved = (await lecture(id)).delivered.s1.blocks;
  assert.deepEqual(saved, [...written, { kind: "student", text: "is $a$ nonzero?" }, ...reply]);
});

test("an answer to a check-in is recognised as one", async () => {
  const id = await newLecture();
  const r = await post(`${L}/${id}/segments/s1/respond`, { blocks: [{ kind: "say", text: "Look." }, { kind: "check", text: "Why?" }], note: "because" });
  assert.match((await events(r)).find((e) => e.t === "end")!.block.text, /answering check: true/);
});

test("works with nothing written yet, and earlier notes of other segments reach the next one", async () => {
  const id = await newLecture();
  assert.equal((await events(await post(`${L}/${id}/segments/s1/respond`, { blocks: [], note: "first question" }))).at(-1)!.t, "done");
  const next = await events(await post(`${L}/${id}/segments/s2/respond`, { blocks: [], note: "second question" }));
  assert.match(next.find((e) => e.t === "end")!.block.text, /earlier notes: first question/);
});

test("validates the request", async () => {
  const id = await newLecture();
  const url = `${L}/${id}/segments/s1/respond`;
  assert.equal((await post(url, { blocks: [], note: "  " })).status, 400);
  assert.equal((await post(url, { blocks: "x", note: "hi" })).status, 200); // not an array: treated as empty
  assert.equal((await post(url, { blocks: [{ kind: "evil", text: "x" }], note: "hi" })).status, 400);
  assert.equal((await post(url, { blocks: [{ kind: "say", text: 5 }], note: "hi" })).status, 400);
  assert.equal((await post(url, { blocks: Array.from({ length: 81 }, () => ({ kind: "say", text: "x" })), note: "hi" })).status, 400);
  assert.equal((await post(`${L}/${id}/segments/s9/respond`, { blocks: [], note: "hi" })).status, 404);
  assert.equal((await post(`${L}/zzzz-00000000/segments/s1/respond`, { blocks: [], note: "hi" })).status, 404);
});
