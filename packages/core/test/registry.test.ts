import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createProvider } from "../src/index.js";

test("a plugin listed in LLM_PLUGINS can be selected with LLM_PROVIDER", async () => {
  const plugin = fileURLToPath(new URL("./fixture-plugin.mjs", import.meta.url));
  const provider = await createProvider({ env: { LLM_PLUGINS: plugin, LLM_PROVIDER: "fixture" } });
  assert.equal(provider.id, "fixture");
  assert.equal(await provider.complete({ messages: [{ role: "user", content: "hi" }] }), "fixture");
});
