import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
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
  dataDir = await mkdtemp(join(tmpdir(), "wb-test-"));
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

const get = (path: string) => fetch(base + path);

test("serves the renderer and the vendored libraries", async () => {
  for (const [path, type] of [
    ["/render.js", "text/javascript"],
    ["/vendor/katex.mjs", "text/javascript"],
    ["/vendor/markdown-it.mjs", "text/javascript"],
    ["/vendor/katex.min.css", "text/css"],
    ["/vendor/fonts/KaTeX_Main-Regular.woff2", "font/woff2"],
  ]) {
    const r = await get(path!);
    assert.equal(r.status, 200, path);
    assert.match(r.headers.get("content-type") ?? "", new RegExp(type!), path);
    assert.ok((await r.arrayBuffer()).byteLength > 100, path);
  }
});

test("vendor files revalidate instead of caching for a day", async () => {
  const cc = (await get("/vendor/katex.mjs")).headers.get("cache-control") ?? "";
  assert.match(cc, /no-cache/);
  assert.doesNotMatch(cc, /max-age=[1-9]/);
});

test("vendor route serves only its allowlist", async () => {
  for (const path of [
    "/vendor/katex.js",
    "/vendor/fonts/..%2F..%2Fpackage.json",
    "/vendor/fonts/..%5C..%5Cpackage.json",
    "/vendor/fonts/KaTeX_Main-Regular.exe",
    "/vendor/fonts/",
    "/vendor/",
  ]) {
    assert.equal((await get(path)).status, 404, path);
  }
});

test("system prompt asks for LaTeX with $ and $$ delimiters", async () => {
  const r = await fetch(base + "/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }),
  });
  assert.equal(r.status, 200);
  const system = (await r.text())
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .filter((e) => e.t === "delta")
    .map((e) => e.text)
    .join("");
  assert.match(system, /LaTeX/);
  assert.match(system, /just tell me/); // tutoring rules reach the chat
  assert.match(system, /\$\$/);
});
