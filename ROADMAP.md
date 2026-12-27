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
- **Rendering**: chat and lecture text render as Markdown with KaTeX.
- **Lectures** (`packages/core/src/lecture`): a planned lecture per chapter (segments with goals, pages and board points), taught one segment at a time as board cards, narration and a closing check-in question. Taught segments are saved and replay without a model call.
- **Teaching style** (`packages/core/src/teaching/style.ts`): core teaching rules plus rules per subject family, chosen per course. Sources and reasoning in `docs/teaching-habits.md`.

Not there yet: the student cannot interrupt a segment or answer its check-in, the plan does not adapt, and the board holds text and equations only (no graphs or diagrams).

## TBD

### 1. Math and Markdown rendering (done)
- Render chat and board output as Markdown with LaTeX (KaTeX or MathJax), inline `$...$` and display `$$...$$`.
- Tell the model in the system prompt to write all math in LaTeX and show its working.
- Handle partial LaTeX while a reply is still streaming (render on block boundaries or re-render safely).

### 2. Lecture plan (done)
- From the chosen chapter(s), generate a structured lecture plan: ordered segments, each with a goal, the source pages it covers, and what goes on the board.
- Store the plan per session so it can be shown, resumed and edited.
- Show progress through the plan in the UI.

### 3. Lecture delivery (done, except text-to-speech)
- A lecture loop that streams one segment at a time, rather than one chat reply per question.
- A structured output format that separates **board content** (equations, derivations, diagrams, key points) from **narration**.
- Pace control: play, pause, next segment.
- Optional later: text-to-speech for narration.

### 4. The board
- Replace or sit beside the PDF iframe with a writing surface the agent fills as it lectures (rendered LaTeX blocks, steps appearing in order, highlights).
- Keep the source PDF reachable, and link board items back to their `[p N]` pages.
- Graphs and diagrams where a picture changes what the student understands (behaviour over a range, geometry, contrasts, structure, magnitudes): a `::plot` block with a small JSON spec drawn by a plotting library, and later a `::diagram` block (for example Mermaid). The planner marks which board points need one.

### 5. Interruptions
- The student can interrupt mid-segment. The current stream is aborted (the server already aborts on client disconnect via `AbortController`), the question is answered with the lecture so far as context, then the lecture resumes.
- A lecture state machine: lecturing, paused, answering, resuming.

### 6. Adapting the lecture
- After an interruption, let the model revise the remaining plan: insert an extra example or a prerequisite recap, re-explain differently, or skip segments the student already understands.
- Keep the revised plan visible so the student sees what changed.
- Track what the student has shown they can do: save check-in answers, keep a level per idea, re-ask weak ideas in later segments, and end a chapter with a mixed review (modelled on Jane Street's `socratic-tutor` skill; see `docs/teaching-style-sources.md`).

### 7. Housekeeping
- OCR for scanned PDFs.

## Workflow

Each contributor works on one long-lived branch (for example `richard-dev`) and opens pull requests from it into `main`. No direct pushes to `main`. After a pull request merges, merge `main` back into the branch (`git fetch origin; git merge origin/main`) before starting new work.
