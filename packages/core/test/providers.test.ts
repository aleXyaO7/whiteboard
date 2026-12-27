import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { mkdtempSync, writeFileSync, chmodSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dirname } from "node:path";
import { AnthropicProvider, CliProvider, commandExists, OpenAIProvider, ProviderError, createProvider } from "../src/index.js";

function sseResponse(events: string[]): Response {
  const body = events.map((e) => `data: ${e}\n\n`).join("");
  // split mid-event to exercise buffering
  const mid = Math.floor(body.length / 2);
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      const enc = new TextEncoder();
      c.enqueue(enc.encode(body.slice(0, mid)));
      c.enqueue(enc.encode(body.slice(mid)));
      c.close();
    },
  });
  return new Response(stream, { status: 200 });
}

describe("AnthropicProvider", () => {
  it("streams text deltas and sends system separately", async () => {
    let sent: any;
    const p = new AnthropicProvider({
      apiKey: "k",
      fetch: (async (_u: string, init: RequestInit) => {
        sent = JSON.parse(init.body as string);
        return sseResponse([
          JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "Hel" } }),
          JSON.stringify({ type: "ping" }),
          JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "lo" } }),
        ]);
      }) as any,
    });
    const out = await p.complete({
      messages: [
        { role: "system", content: "be brief" },
        { role: "user", content: "hi" },
      ],
    });
    assert.equal(out, "Hello");
    assert.equal(sent.system, "be brief");
    assert.deepEqual(sent.messages, [{ role: "user", content: "hi" }]);
  });

  it("throws ProviderError on HTTP failure", async () => {
    const p = new AnthropicProvider({ apiKey: "k", fetch: (async () => new Response("nope", { status: 401 })) as any });
    await assert.rejects(p.complete({ messages: [{ role: "user", content: "x" }] }), /401/);
  });
});

describe("OpenAIProvider", () => {
  it("streams deltas, stops at [DONE], omits auth when keyless", async () => {
    let headers: any;
    const p = new OpenAIProvider({
      baseUrl: "http://localhost:11434/v1",
      fetch: (async (_u: string, init: RequestInit) => {
        headers = init.headers;
        return sseResponse([
          JSON.stringify({ choices: [{ delta: { content: "a" } }] }),
          JSON.stringify({ choices: [{ delta: { content: "b" } }] }),
          "[DONE]",
        ]);
      }) as any,
    });
    assert.equal(await p.complete({ messages: [{ role: "user", content: "x" }] }), "ab");
    assert.equal(headers.authorization, undefined);
  });
});

describe("CliProvider", () => {
  it("formats prompt with system first", () => {
    assert.equal(CliProvider.formatPrompt({
        messages: [
          { role: "system", content: "S" },
          { role: "user", content: "U" },
        ],
      }), "S\n\nU");
  });

  it("pipes prompt through stdin and returns stdout", async () => {
    const p = new CliProvider({
      command: process.execPath,
      args: ["-e", "process.stdin.pipe(process.stdout)"],
    });
    assert.equal(await p.complete({ messages: [{ role: "user", content: "ping" }] }), "ping");
  });

  it("reports nonzero exit with stderr", async () => {
    const p = new CliProvider({
      command: process.execPath,
      args: ["-e", "console.error('boom');process.exit(3)"],
    });
    await assert.rejects(p.complete({ messages: [{ role: "user", content: "x" }] }), /exited 3: boom/);
  });
});

describe("createProvider", () => {
  const dir = dirname(fileURLToPath(import.meta.url));

  it("auto-detects from env keys", async () => {
    assert.equal((await createProvider({ env: { ANTHROPIC_API_KEY: "k" } })).id, "anthropic");
    assert.equal((await createProvider({ env: { OPENAI_API_KEY: "k" } })).id, "openai");
  });

  it("honors LLM_PROVIDER=cli with no keys", async () => {
    assert.equal((await createProvider({ env: { LLM_PROVIDER: "cli" } })).id, "cli");
  });

  it("loads a plugin by path and selects it", async () => {
    const p = await createProvider({
      env: { LLM_PLUGINS: "./fixture-plugin.mjs", LLM_PROVIDER: "fixture" },
      cwd: dir,
    });
    assert.equal(await p.complete({ messages: [{ role: "user", content: "yo" }] }), "fixture");
  });

  it("errors helpfully when nothing configured", async () => {
    await assert.rejects(createProvider({ env: {} }), ProviderError);
    await assert.rejects(createProvider({ env: { LLM_PROVIDER: "nope" } }), /Unknown LLM_PROVIDER/);
  });
});

describe("CLI auto-detection", () => {
  const dir = mkdtempSync(join(tmpdir(), "wb-cli-"));
  const file = process.platform === "win32" ? "claude.cmd" : "claude";
  writeFileSync(join(dir, file), "echo hi");
  chmodSync(join(dir, file), 0o755);
  const pathKey = process.platform === "win32" ? "Path" : "PATH"; // copied Windows env keeps "Path"

  it("finds a command on PATH, in any key case", () => {
    assert.equal(commandExists("claude", { [pathKey]: dir }), true);
    assert.equal(commandExists("claude", { [pathKey]: tmpdir() }), false);
    assert.equal(commandExists("claude", {}), false);
  });

  it("selects cli when claude is installed and no key is set", async () => {
    assert.equal((await createProvider({ env: { [pathKey]: dir } })).id, "cli");
  });

  it("prefers API keys over the CLI", async () => {
    assert.equal((await createProvider({ env: { [pathKey]: dir, ANTHROPIC_API_KEY: "k" } })).id, "anthropic");
  });

  it("honors LLM_CLI_COMMAND for detection", async () => {
    assert.equal(commandExists("nope-cli", { [pathKey]: dir }), false);
    assert.equal((await createProvider({ env: { [pathKey]: dir, LLM_CLI_COMMAND: "claude" } })).id, "cli");
  });

  it("cleans up", () => rmSync(dir, { recursive: true, force: true }));
});
