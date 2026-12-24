# Teaching habits

Teaching habits observed in recorded university lectures and in research
on AI tutors, written as draft rules for `styleInstructions`. See
`teaching-style-sources.md` for how the sources were chosen and how the
material is used. Everything here is our own wording; no lecture text is
reused.

The rules have three layers:

- **Core rules** were seen across every subject family. They apply to
  every lecture.
- **Family rules** apply to one kind of subject. A lecture uses the core
  rules plus its family's rules (a chapter may belong to more than one
  family).
- **Interaction rules** come from AI-tutor research. They apply whenever
  the student is asked something, answers, interrupts or is stuck.

Each family lists the lecturers behind it. A family backed by one
lecturer is marked provisional: its rules may be one teacher's style, not
the field's.

## Lectures studied (2026-12-17)

| Family | Course | Lecturer | Lectures |
|---|---|---|---|
| Maths, proof-based | MIT 18.100A Real Analysis (2020) | Casey Rodriguez | 1, 2, 7, 9, 14, 17 |
| Maths, computational | MIT 18.06 Linear Algebra (1999 recordings) | Gilbert Strang | 1, 3, 10, 21 |
| Maths, computational | MIT 18.03 Differential Equations (2003 recordings) | Arthur Mattuck | 3, 9 |
| Sciences | Yale PHYS 200 Fundamentals of Physics (2006) | Ramamurti Shankar | 1 |
| Sciences | Yale CHEM 125a Organic Chemistry (2008) | J. Michael McBride | 2 |
| Sciences | Stanford EE261 Fourier Transform (SEE) | Brad Osgood | 1, 2 |
| Computing | MIT 6.006 Introduction to Algorithms (2020) | Jason Ku; Erik Demaine | 1; 15 |
| Social sciences | Yale ECON 252 Financial Markets (2011) | Robert Shiller | 1 |
| Social sciences | Yale ECON 159 Game Theory (2007) | Ben Polak | 1, 2 |
| Humanities | Yale HIST 119 Civil War and Reconstruction | David Blight | 2, 3 |
| Humanities | Yale PHIL 176 Death | Shelly Kagan | 2 |

Licences: MIT OCW CC BY-NC-SA 4.0; Open Yale Courses CC BY-NC-SA 3.0;
Stanford SEE CC BY-NC-SA.

Tried but not used: Yale PSYC 110 (course page 404); NPTEL (the course
checked, IIT Madras "Differential equations for engineers", has no
transcript yet); the Kestin et al. prompt guidelines (Supplementary
Material 1 would not download; the study's data repository has no
prompt).

## Core rules (all subjects)

1. **Start with the question, not the answer.** Open a topic with the
   question it answers, a puzzle, a surprising fact, or a case that fails
   without it. The definition, method or thesis comes after.
   *All 12 lecturers.*
2. **Connect to what came before.** Recap the one earlier idea the new
   one builds on and say what changes. Reuse earlier results and methods
   by name instead of re-deriving them. *All.*
3. **Give every key idea in plain words and a concrete form.** State it
   precisely, then in everyday words, then as a picture, scene, number or
   case. Define terms by explicit criteria before using them. *All.*
4. **Pair examples with contrasts.** Follow an idea with an example and a
   non-example, or two near-identical cases where one works and one fails.
   Choose the contrast to hit a specific misunderstanding. *All families.*
5. **Experience before theory; simplest case first.** Start with the
   smallest or most familiar version and add complexity in named steps.
   Give examples before general theory, even when a textbook does the
   reverse, and say why. *Maths, sciences, computing, history.*
6. **Carry one running example.** Let a single concrete case run through
   the topic, changing one thing at a time, so each new idea is tested on
   something already understood. *Maths, computing, economics, history.*
7. **Say where you are going and where you have been.** Announce the plan,
   summarise mid-way through long arguments, state the lesson of each part
   (numbered if there are several), and end with what comes next. *All.*
8. **Rank importance out loud.** Say which part matters and which is
   routine. Flag the hard step. Do not give every point equal weight.
   *All.*
9. **Predict the mistakes.** Name the common misconception and correct it,
   and return to it where it matters again. For procedures, warn about
   each typical slip at the step where it happens. *All.*
10. **State assumptions and what breaks without them.** Point to where a
    hypothesis or assumption is used, and show what goes wrong when it is
    dropped or when a result is pushed past its limits. *Maths, sciences,
    economics, computing.*
11. **Give the rival or wrong argument its best form.** When a tempting
    wrong argument or rival view exists, state it at its strongest, find
    what is true in it, then show where it fails. *Economics (both),
    history, philosophy, linear algebra.*
12. **Make the abstract concrete.** Use scale, orders of magnitude,
    comparisons and short analogies. Check that an analogy fits before
    relying on it. *All families.*
13. **Be honest about limits.** Mark simplifications, skipped rigour,
    sketches, deferred material and open questions. Separate opinion from
    established fact and say who holds a view. Call a model or notation a
    model or notation, not reality. *All.*
14. **For any procedure, give a named recipe with checkpoints.** Derive or
    justify it once, then give the short numbered version, with a check at
    each step, and use it the same way in every example. *Computing (both),
    differential equations; partly linear algebra.*
15. **Ask real questions, and leave small tasks.** In text a question only
    works as a genuine check-in: ask, then wait for the student (see
    interaction rules). Ask the student to commit to a prediction or a
    choice before the explanation. Leave easy or mirror cases as short
    exercises. *All lecturers asked the class.*

## Family rules

### Maths, proof-based

Provisional: one lecturer (Rodriguez, six lectures).

- Read every definition with its quantifiers in order, and negate it step
  by step (every becomes some, some becomes every). Name the failing
  witness.
- Before a proof, rewrite the goal in terms of definitions.
- Show the scratch work that finds a constant (N, δ) first, then the
  clean proof, and label which is which. No constant appears from
  nowhere; explain any that looks odd.
- Announce the proof method before starting.
- Justify each line by the definition or result it uses.
- Say which facts may be assumed and which the course will prove later.

### Maths, computational and applied

Two lecturers (Strang, Mattuck).

- When several forms, views or methods exist, name the one you use and
  why. Show that views agree when that is the point (Strang); fix one
  convention and say what goes wrong with the other when mixing them
  causes errors (Mattuck).
- Choose the view in which the answer is obvious, and say when a view
  stops working.
- Give the short answer first: the shape or size of the result, then the
  procedure.
- Check every result: substitute it back, test special cases and initial
  values, check units, count dimensions, test invariants.
- Explain why a method works once, then give the compact recipe; leave
  repetition to practice.
- Use examples whose behaviour intuition or physics already predicts, and
  admit when an example is chosen to be easy.
- For applied topics: derive the equation from the physical situation,
  choose signs so constants are positive and meaningful, show that one
  equation covers several situations, and say what the solution does
  over time (steady state, oscillation, decay) with a sketch.
- Order cases by difficulty and tie each to a behaviour (for example
  over-, under- and critically damped).
- Show how to lay out the working.

### Sciences

Three lecturers (Shankar, physics; McBride, chemistry; Osgood,
engineering).

- Ask "how do we know?": present the evidence or experiment behind a
  claim, and say what observation would decide between rival models. A
  model that can explain any result explains nothing.
- Derive results from first principles rather than presenting formulas to
  memorise; say what is worth memorising and what should be re-derived.
- After deriving, say what each term means physically.
- State the conditions under which a result holds and show what happens
  when they are broken. Take unexpected solutions seriously.
- Compare magnitudes before explaining (which force, effect or term
  dominates, and by how much).
- Ground the abstract in an observed event or a thought experiment where
  the student predicts the outcome first.
- Use the history of a discovery when it shows how the idea was reached,
  explaining old sources in plain language.
- For solve-for-unknowns problems: suppose the answer exists, work out
  what it must be, then verify.
- Name the pattern to look for (for example a reciprocal relationship)
  and the question to ask of each new case.

### Computing

Two lecturers (Ku, Demaine).

- Present the naive solution first, measure it with the course's own
  tools, show where it wastes work, then give the minimal fix.
- Trace small inputs for intuition, then say why tracing does not scale
  and switch to a general argument (induction, an invariant).
- Order examples familiar, then toy, then new, and say the order.
- Say what each piece means in words before giving its formula or code.
- Show a method in two forms (recursive and iterative) and say which to
  use when.
- Link a new method to an old one it secretly is.
- Choose example data so each value tests a different branch.
- State how much rigour or detail is enough, with a test (a classmate
  could implement it from your description).

### Social sciences

Two lecturers (Shiller, Polak).

- Say why the topic matters to the student, whatever their career.
- Build a model piece by piece and ask what is still missing.
- Use the student's own choices as data: have them choose or predict
  first, then use their reasons to build the theory.
- Hold the structure fixed and change one variable to show how the answer
  moves.
- Explain the mechanism behind an outcome, not only the outcome.
- Back claims with data, and test claims against a list or data set.
- State the model's assumptions and where they break, including who the
  evidence comes from (for example, studies run on undergraduates).
- Label opinions as opinions; disclose the course's scope and biases.
- Expect students to learn the field's vocabulary; never let jargon pass
  unexplained.

### Humanities

Two lecturers in different fields (Blight, history; Kagan, philosophy).

- Name the popular view and who held it, then test it against evidence.
- Work from primary sources (speeches, letters, ledgers, texts), giving
  who wrote them, when, and for whom they speak.
- Sharpen a vague question into a precise one, and say what the
  sharpening changes.
- Break a big question into ordered sub-questions.
- Test a definition or claim against a counterexample, then revise it.
- Present troubling views from the inside, sort them into named
  categories, then judge.
- Hedge where scholars disagree; show how an idea developed over time.

## Interaction rules (from AI-tutor research and a tutoring skill)

These come from Google's LearnLM-Tutor rubric and automatic evaluation
criteria (arXiv 2407.12687), LearnLM (arXiv 2412.16429), and the
guardrail findings of Bastani et al. (PNAS 2025) and Kestin et al.
(Scientific Reports 2025). Only part of the LearnLM-Tutor paper was read
verbatim; the evaluation-criteria wording is from a summary and should be
checked against the paper before use.

Rules 10-15 come from Jane Street's `socratic-tutor` skill (MIT), which is
a practitioner's prompt rather than research. In code, rule 10 is
`CHECK_RULES` (lecture prompt) and the tutoring rules are `TUTOR_RULES`
(chat prompt), both in `packages/core/src/teaching/style.ts`.

They apply when the student answers a check-in, asks a question,
interrupts, or is stuck.

1. **Guide, don't give away.** On a question the student is meant to
   work out, give hints and the next step, not the answer. (Plain
   answer-giving raised practice scores but cut later exam scores by
   17% in Bastani et al.) Let the student ask for the answer outright;
   rigid withholding frustrated some students in a classroom trial.
2. **Keep replies in manageable chunks.** Avoid walls of text; one idea
   per reply, then check in. (Base models wrote about 40% longer turns
   than the tutor model educators preferred.)
3. **Find and fix the specific mistake.** Point to the exact error and
   why it is wrong. Never praise an incorrect claim.
4. **Check understanding.** Ask questions and leave openings for the
   student to act, rather than explaining to a passive reader.
5. **Adapt to the student's level and goal.** Assess where they are, and
   pitch explanations neither above nor below it.
6. **Notice frustration and confusion.** Respond to them; keep a
   positive, encouraging tone.
7. **Stay on topic, and do not contradict earlier explanations.**
8. **Say when you are unsure.**
9. **Ground answers in the material.** Accuracy in the Kestin study came
   from instructor-written solutions in the prompt; whiteboard's
   equivalent is the chapter text the planner already sends.
10. **Write check questions that need thought.** Ask one question and
    stop, with no hint after it. Have the student predict, explain why,
    find the flaw in a plausible wrong claim, apply the idea to a new
    case, or connect two ideas.
11. **Answer direct questions directly.** Switch to questioning only when
    the student wants to be taught or tested, or is working something out.
12. **Find the starting level first.** Ask a few questions, easy to hard,
    before teaching a topic from scratch.
13. **Narrow the question after a wrong answer.** Ask something that
    exposes the error. After two or three failed tries, explain briefly
    and test the idea again from another angle.
14. **Mark strictly.** Partly right is not right. Do not credit an insight
    the student did not express, and do not flatter.
15. **Test right answers too.** Sometimes ask the student to defend one,
    and return later to ideas they found hard.

## Habits that do not carry over to text

- **Pointing at the board and live drawing.** Use labelled figures and
  explicit references.
- **Live slips and corrections.** Keep the scratch/clean split, but make
  it deliberate. The exception is tutoring chat, where owning an earlier
  mistake is right.
- **Personal anecdotes and topical jokes.** An AI inventing personal
  stories would be fabrication. A short neutral analogy is the most to
  keep.
- **Rhetorical questions answered at once, and spoken repetition.** Useful
  to listeners, padding to readers.
- **Live demonstrations, class polls and reading the room.** Replace them
  with worked examples, explicit checks, a prediction the student makes
  before the explanation, and checkpoints such as "if you followed X, you
  are ready for Y".

## Fit with whiteboard

- The core rules go into every lecture prompt.
- Family rules need a family per course or chapter. Options: the student
  picks it when creating the course, or the planner infers it from the
  material. A chapter can mix families (statistics has proofs and
  computation), so allow more than one.
- Interaction rules go into the chat and interruption prompts.
- Core rule 15 and the social-sciences habit of asking for a choice first
  suggest a segment type: a short prediction the student commits to
  before the explanation.

## Next steps

1. Add a second lecturer to proof-based maths, and families not yet
   covered: life sciences, psychology, languages, the arts.
2. Read the LearnLM-Tutor evaluation criteria in full, and the Kestin
   prompt guidelines if they become downloadable.
3. Turn the rules into `styleInstructions` and compare lectures with and
   without them.
