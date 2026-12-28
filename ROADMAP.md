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
- **Server + UI** (`packages/server`): course/material management, PDF viewer or lecture board in the middle, transcript and streaming chat on the right. Loopback only.
- **CLI** (`packages/cli`): `check`, `courses`, `ingest`, `chapters`, `ask`.
- **Rendering**: chat and lecture text render as Markdown with KaTeX.
- **Lectures** (`packages/core/src/lecture`): a planned lecture per chapter (segments with goals, pages and board points), taught one segment at a time. The board writes itself in step with a silent transcript, draws graphs (`::plot`), and closes with a check-in question. Taught segments are saved and replay without a model call.
- **Interruptions**: the student writes a question or answer on the board; the model responds, then carries on with the segment. Later segments see those notes.
- **`/lecture <topic>`** (`packages/core/src/lecture/blocks.ts`): a chat command that writes one whole lecture on its own board, with its own block format. No segments, check-ins or interruptions.
- **Teaching style** (`packages/core/src/teaching/style.ts`): core teaching rules plus rules per subject family, chosen per course. Sources and reasoning in `docs/teaching-habits.md`.

Not there yet: the plan does not adapt to the student, chat cannot see the open lecture, there is no voice, and the board has no diagrams.

## Next

Suggested order; the numbers in brackets are the items under TBD.

1. **Faster start** (2): opening a chapter for the first time shows nothing until the whole plan is written. Measure where the time goes, fix the biggest part, and show real progress.
2. **Chat sees the lecture** (5): send the current segment and what is on the board with each chat message.
3. **Adapt the plan** (6): the core of the goal. Needs a short design first.
4. **Track understanding** (6): builds on adapting the plan.
5. **Later**: page links and diagrams (4), OCR (7).

On hold: a voice (3). Making speech on the student's own computer takes too much processing power.

To decide: whether to merge `/lecture` with planned lectures. While they stay separate, adapting and tracking only work for planned chapters.

## TBD

### 1. Math and Markdown rendering (done)
- Render chat and board output as Markdown with LaTeX (KaTeX or MathJax), inline `$...$` and display `$$...$$`.
- Tell the model in the system prompt to write all math in LaTeX and show its working.
- Handle partial LaTeX while a reply is still streaming (render on block boundaries or re-render safely).

### 2. Lecture plan (done, except a faster start)
- From the chosen chapter(s), generate a structured lecture plan: ordered segments, each with a goal, the source pages it covers, and what goes on the board.
- Store the plan per session so it can be shown, resumed and edited.
- Show progress through the plan in the UI.
- Left: planning sends up to 120,000 characters of the chapter in one call and shows nothing until it returns.

### 3. Lecture delivery (done, except a voice)
- A lecture loop that streams one segment at a time, rather than one chat reply per question.
- A structured output format that separates **board content** (equations, derivations, diagrams, key points) from **narration**.
- Pace control: play, pause, next segment.
- On hold: a voice for the transcript. Tried outside the repo on 2026-12-27 and 2026-12-28, then set aside because it needs too much processing power:
  - Kokoro (`kokoro-js`, free, runs locally) with Speech Rule Engine (`speech-rule-engine`, ClearSpeak rules) turning KaTeX's MathML into words. The two work together, and most formulas read well.
  - Too slow live on a laptop processor (Core Ultra 7 258V, compressed `q8` model): 171 s of speech took 290 s to make, and the first sentence took about 15 s.
  - Still too slow on the same laptop's graphics chip (Intel Arc 140V, WebGPU in the browser, full `fp32` model, 326 MB): the same speech took 248 s, and the first sentence took 19 s after a 16 s load. A game was using about a quarter of the chip, so the real figure may be better.
  - If picked up again: use a paid voice, or make the audio in advance and save it with the lecture. The browser's built-in voices are light but sound robotic.
  - Wording to fix: intervals are read as "open paren a comma b close paren" (and must not be confused with points), fragments such as "is $\ge 0$" double the "is", and fractions are long-winded.
  - In the app: use the real audio length in place of `narrationMs` (estimates were up to about twice too short), and make pause, speed, stop and interruptions control the audio. Add mute, and carry on silently if the voice fails.

### 4. The board (writing and graphs done)
- A writing surface the agent fills as it lectures (rendered LaTeX blocks, steps appearing in order), with the source PDF one click away.
- Left: link board items back to their `[p N]` pages.
- Graphs and diagrams where a picture changes what the student understands (behaviour over a range, geometry, contrasts, structure, magnitudes): the `::plot` block is done. Left: a `::diagram` block (for example Mermaid), and having the planner mark which board points need a picture.

### 5. Interruptions (done, except chat)
- The student can write on the board mid-segment. The current stream is aborted, the note is answered with the segment so far as context, then the lecture resumes.
- Left: chat does not see the open lecture or its check-in question, so the student has to paste them.

### 6. Adapting the lecture
- After an interruption, let the model revise the remaining plan: insert an extra example or a prerequisite recap, re-explain differently, or skip segments the student already understands.
- Keep the revised plan visible so the student sees what changed.
- Track what the student has shown they can do: check-in answers are already saved with their segment; use them to keep a level per idea, re-ask weak ideas in later segments, and end a chapter with a mixed review (modelled on Jane Street's `socratic-tutor` skill; see `docs/teaching-style-sources.md`).

### 7. Housekeeping
- OCR for scanned PDFs.

## Workflow

Each contributor works on one long-lived branch (for example `richard-dev`) and opens pull requests from it into `main`. No direct pushes to `main`. After a pull request merges, merge `main` back into the branch (`git fetch origin; git merge origin/main`) before starting new work.
