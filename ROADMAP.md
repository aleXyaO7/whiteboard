# Roadmap

Where whiteboard is today, where it is meant to go, and the work in between.

## Goal

Turn course material into **live lectures**, not slides. The agent teaches a chapter the way a lecturer would: it writes on the board, works through the math in LaTeX step by step, and talks the student through it. The student can interrupt at any point with a question, and the agent can change the rest of the lecture based on that question (slow down, add an example, skip what is already understood, go back to a prerequisite).

Similar in spirit to OpenMAIC, which produces slides; whiteboard aims for a lecture the student can talk back to.

## Today

Working:

- **Ingest** (`packages/core/src/ingest`): PDF text and bookmarks via `unpdf`; chapter split by outline, then "Chapter N" headings, then 25-page windows. Scanned PDFs are rejected (no OCR).
- **Library** (`packages/core/src/library.ts`): courses with several textbooks each, stored under `sources/courses/<course>/<textbook>/`.
- **Retrieval**: explicit "chapter 3" / "part II" by number; otherwise the LLM routes from the table of contents (up to 2 chapters), with BM25 keyword search as the fallback. Follow-ups reuse the previous chapters.
- **Providers** (`packages/core/src/llm`): Anthropic, OpenAI-compatible, a `claude -p` CLI bridge, and plugins. Streaming everywhere.
- **Server + UI** (`packages/server`): course/material management, PDF viewer on the left, streaming chat on the right. Loopback only.
- **CLI** (`packages/cli`): `check`, `courses`, `ingest`, `chapters`, `ask`.

Not there yet: the chat is reactive Q&A. There is no lecture, the board only shows the original PDF, and replies render as plain text.

## TBD

### 1. Math and Markdown rendering
- Render chat and board output as Markdown with LaTeX (KaTeX or MathJax), inline `$...$` and display `$$...$$`.
- Tell the model in the system prompt to write all math in LaTeX and show its working.
- Handle partial LaTeX while a reply is still streaming (render on block boundaries or re-render safely).

### 2. Lecture plan
- From the chosen chapter(s), generate a structured lecture plan: ordered segments, each with a goal, the source pages it covers, and what goes on the board.
- Store the plan per session so it can be shown, resumed and edited.
- Show progress through the plan in the UI.

### 3. Lecture delivery
- A lecture loop that streams one segment at a time, rather than one chat reply per question.
- A structured output format that separates **board content** (equations, derivations, diagrams, key points) from **narration**.
- Pace control: play, pause, next segment.
- Optional later: text-to-speech for narration.

### 4. The board
- Replace or sit beside the PDF iframe with a writing surface the agent fills as it lectures (rendered LaTeX blocks, steps appearing in order, highlights).
- Keep the source PDF reachable, and link board items back to their `[p N]` pages.

### 5. Interruptions
- The student can interrupt mid-segment. The current stream is aborted (the server already aborts on client disconnect via `AbortController`), the question is answered with the lecture so far as context, then the lecture resumes.
- A lecture state machine: lecturing, paused, answering, resuming.

### 6. Adapting the lecture
- After an interruption, let the model revise the remaining plan: insert an extra example or a prerequisite recap, re-explain differently, or skip segments the student already understands.
- Keep the revised plan visible so the student sees what changed.

### 7. Housekeeping
- The `test` scripts in `packages/core` and `packages/server` expect `test/*.test.ts` and fixtures (`fixture-plugin.mjs`, `fake-llm.mjs`), but `.gitignore` ignores `test/`, so the tests are not in the repo and `npm test` fails. Commit the tests (and narrow the ignore rule to the root data folder if that was its intent).
- OCR for scanned PDFs.

## Workflow

Each contributor works on one long-lived branch (for example `richard-dev`) and opens pull requests from it into `main`. No direct pushes to `main`. After a pull request merges, merge `main` back into the branch (`git fetch origin; git merge origin/main`) before starting new work.
