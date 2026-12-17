import type { CompleteRequest, LLMProvider } from "./types.js";

export class ProviderError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "ProviderError";
  }
}

/** Subclasses implement `stream`; `complete` concatenates it. */
export abstract class BaseProvider implements LLMProvider {
  abstract readonly id: string;
  abstract stream(req: CompleteRequest): AsyncIterable<string>;

  async complete(req: CompleteRequest): Promise<string> {
    let out = "";
    for await (const chunk of this.stream(req)) out += chunk;
    return out;
  }
}

/** Yields the `data:` payload of each server-sent event. */
export async function* sseData(res: Response): AsyncGenerator<string> {
  if (!res.body) throw new ProviderError("Response has no body");
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += value;
      let idx: number;
      while ((idx = buf.search(/\r?\n\r?\n/)) !== -1) {
        const event = buf.slice(0, idx);
        buf = buf.slice(idx).replace(/^\r?\n\r?\n/, "");
        const data = event
          .split(/\r?\n/)
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trimStart())
          .join("\n");
        if (data) yield data;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export async function assertOk(res: Response, who: string): Promise<void> {
  if (res.ok) return;
  const body = await res.text().catch(() => "");
  throw new ProviderError(`${who} request failed (${res.status}): ${body.slice(0, 500)}`, res.status);
}
