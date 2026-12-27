<div align="center">

<h1>whiteboard</h1>

**TODO: tagline needed**

TODO: one-paragraph description needed

[Install](#install) ·
[Commands](#commands) ·
[How it works](#how-it-works) ·
[Roadmap](ROADMAP.md)

[![Node](https://img.shields.io/badge/node-20.12+-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/typescript-5.6+-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)

</div>

## Features

- Upload a textbook PDF to a course; it is split into chapters from its bookmarks, its "Chapter N" headings, or 25-page windows
- Several textbooks per course, viewed in the browser beside the chat
- Ask about the course: "chapter 3" or "part II" is picked by number, anything else is routed by the model from the table of contents, with keyword search as the fallback
- Answers are grounded in the chosen chapters and cite pages like `[p81]`
- Works with Anthropic, OpenAI or any OpenAI-compatible server (Ollama, vLLM, LM Studio), a logged-in `claude` CLI (no API key), or a provider plugin
- Runs locally; the server listens on `127.0.0.1` only

Live lectures with LaTeX, interruptions and an adaptive lecture plan are planned: see [ROADMAP.md](ROADMAP.md).

## Install

Needs **Node.js 20.12+**.

```bash
git clone https://github.com/aleXyaO7/whiteboard.git
cd whiteboard
npm install
cp .env.example .env   # add a key, or leave empty to use the claude CLI
npm start
```

Open http://localhost:3000. Set `PORT` to use another port.

Courses are stored in `sources/` (override with `WHITEBOARD_DIR`). Scanned PDFs need OCR first.

## Commands

After `npm run build`, the CLI runs as `node packages/cli/dist/index.js <command>`:

| Command | What it does |
|---|---|
| `check` | Send a test prompt to the configured provider |
| `courses` | List courses and their textbooks |
| `ingest <file.pdf> [--course <name>]` | Split a PDF into chapters and add it to a course (default course: named after the PDF) |
| `chapters <course>[/<textbook>]` | List the detected chapters |
| `ask <course>[/<textbook>] "<question>" [--chapter <id>] [--top <n>]` | Retrieve the best chapter(s) and ask the provider |

`--provider <id>` overrides the provider for any command.

## How it works

```text
upload PDF      -> extract text + bookmarks -> split into chapters -> sources/courses/<course>/<textbook>/
ask a question  -> "chapter N" / "part N"? pick by number
                -> else the model picks up to 2 chapters from the table of contents
                -> else keyword search (BM25)
                -> chapter text + question -> provider -> streamed answer with [pN] citations
```

- Provider: `LLM_PROVIDER` if set, else the first match of plugins, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` / `OPENAI_BASE_URL`, then `claude` on `PATH` (see [`.env.example`](.env.example))
- A follow-up with no matching terms ("why?") reuses the previous chapters
- A chapter is cut at a page boundary to fit 200k characters

## Packages

| Package | What it holds |
|---|---|
| [`packages/core`](packages/core) | PDF ingest, chapter split, retrieval, course library, LLM providers |
| [`packages/server`](packages/server) | HTTP server and the browser UI |
| [`packages/cli`](packages/cli) | The `whiteboard` command line |

## Contributing

```bash
npm install
npm run build
npm run typecheck
```

Work on your own long-lived branch and open pull requests into `main`; see [ROADMAP.md](ROADMAP.md#workflow).
