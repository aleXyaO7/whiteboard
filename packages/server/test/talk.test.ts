import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "../src/app.js";

// The /lecture chat command: POST /api/lecture streams @blocks parsed into board blocks.
let server: Server;
let base: string;
let dataDir: string;
const plugin = fileURLToPath(new URL("./fake-llm.mjs", import.meta.url));
const publicDir = fileURLToPath(new URL("../../public/", import.meta.url));

before(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "wb-talk-"));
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
  server = createApp({ dataDir, env: { LLM_PLUGINS: plugin, LLM_PROVIDER: "fake" }, publicDir });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise((r) => server.close(r));
  await rm(dataDir, { recursive: true, force: true });
});

async function lecture(body: object) {
  const r = await fetch(`${base}/api/lecture`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const lines = (await r.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l));
  return { r, lines, blocks: lines.filter((l) => l.t === "block").map((l) => l.block) };
}

test("streams parsed blocks, skips the broken graph, and warns", async () => {
  const { r, blocks, lines } = await lecture({ prompt: "chapter 3 of the book", courseId: "algebra" });
  assert.equal(r.status, 200);
  assert.match(decodeURIComponent(r.headers.get("x-context") ?? ""), /Quadratics/);
  assert.deepEqual(blocks.map((b: any) => b.kind), ["title", "section", "text", "equation", "theorem", "intuition", "graph", "takeaway"]);
  assert.equal(blocks[3].body, "f(y) \\ge f(x) + \\nabla f(x)^T (y-x)");
  assert.match(blocks[2].body, /\\theta/);
  assert.equal(blocks[6].graph.curves.length, 2);
  assert.ok(lines.some((l: any) => l.t === "warning" && /1 block/.test(l.message)));
  assert.equal(lines.at(-1).t, "done");
});

test("validates input", async () => {
  assert.equal((await lecture({ prompt: "  " })).r.status, 400);
  assert.equal((await lecture({ prompt: "x", courseId: "nope" })).r.status, 404);
});

test("serves the board script", async () => {
  assert.equal((await fetch(`${base}/lecture.js`)).status, 200);
});
