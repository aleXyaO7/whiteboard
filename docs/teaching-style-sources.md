# Teaching style: sources and plan

Research notes for `styleInstructions`, the prompt text that sets how the
tutor teaches. The goal is to avoid the usual weaknesses of AI teaching by
learning from recorded lectures by strong teachers and from published
research on what helps students learn.

Researched 2026-12-17. Licence findings are from the providers' own pages
where possible; check again before using any material. This is not legal
advice.

## How the material will be used

We do not train or fine-tune a model, and we do not reuse lecture text.
The app calls `claude -p` or an API (see `packages/core/src/llm`). The
lectures are studied, not copied:

1. Watch a few lectures (transcripts help with skimming) and note the
   teaching habits that make them work: how a topic is motivated, when the
   class is asked to predict, how examples and counterexamples are chosen,
   how the board follows the explanation, how sections are recapped.
2. Write those habits as 10-15 rules in our own words, in
   `styleInstructions`.
3. Evaluate: plan and teach the same chapter with and without the rules
   and compare blind.

No transcript text or quoted passages go into the prompt or the repo.
Example passages, if the prompt needs them, are written fresh for our
own topics.

## What to avoid ("poor AI teaching")

- The whole answer at once, with no build-up.
- Walls of bullets instead of a line of reasoning.
- No motivation before a definition.
- Never asking the student to predict, try a step, or find a mistake.
- Generic examples, no counterexample.
- Board text that does not match the spoken explanation.
- Hedging and filler.

Research backs several of these. A field experiment with about 1,000
high-school maths students found that plain GPT-4 help raised practice
scores but lowered unassisted exam scores by 17%; a version with tutoring
guardrails (hints, no answers) removed most of that harm (Bastani et al.,
PNAS 2025).

## Lecture sources

### Licences

| Provider | Licence | Transcripts | Notes |
|---|---|---|---|
| MIT OpenCourseWare | CC BY-NC-SA 4.0 | Yes, per-lecture PDF on many video pages | Terms (updated 2026-08-11) allow AI training only if attributed, non-commercial, and derived models are shared under CC BY-NC-SA 4.0. They say nothing about prompts or retrieval. Third-party items inside a course can carry other terms. |
| Open Yale Courses | CC BY-NC-SA 3.0 | Yes, searchable transcript per lecture | Third-party content excluded unless the lecture credits say otherwise. Mostly non-maths subjects. |
| Stanford Engineering Everywhere | CC BY-NC-SA 4.0 (course materials) | Yes (listed with the 2008 release) | Released 2008 under 3.0; the current FAQ says 4.0. |
| NPTEL (India) | CC BY-SA, per NPTEL documents | Yes, transcribed and subtitled | One secondary source claims BY-NC-SA; check each course's notice. |

What this means for us: because we only take teaching habits (ideas,
written in our own words) and not lecture text, the NC and ShareAlike
terms would apply only if we copied or adapted the material itself, which
we don't. We still list the lectures we studied below, as credit and so
the rules can be traced back.

### Best-fit courses for the test material

Picked to match the textbooks on hand (real analysis, differential
equations) and the algorithms slides.

| Subject | Course | Lecturer | Why | Transcripts |
|---|---|---|---|---|
| Real analysis | [MIT 18.100A, Fall 2020](https://ocw.mit.edu/courses/18-100a-real-analysis-fall-2020/) | Casey Rodriguez | 25 recorded lectures on the same material as Abbott's *Understanding Analysis*; proof-centred board teaching | Yes (checked lecture 1) |
| Linear algebra | [MIT 18.06, Spring 2010](https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/) and [18.06SC, Fall 2011](https://ocw.mit.edu/courses/18-06sc-linear-algebra-fall-2011/) | Gilbert Strang | Widely cited for intuition-first, conversational teaching; 35 lectures (recorded 1999) | Yes (PDF per lecture) |
| Differential equations | [MIT 18.03SC, Fall 2011](https://www.ocw.mit.edu/courses/18-03sc-differential-equations-fall-2011) | Arthur Mattuck (videos recorded 2003) | Matches Boyce & DiPrima | Not confirmed; check the video pages |
| Algorithms | [MIT 6.006, Spring 2020](https://ocw.mit.edu/courses/6-006-introduction-to-algorithms-spring-2020/) | Erik Demaine, Jason Ku | Matches the DP, max-flow and greedy slides | Captions (`.srt`) seen for lecture 1; others not confirmed |

Do not use Walter Lewin's MIT physics lectures (8.01 and others). MIT
removed them from OCW and edX in December 2014 after finding he had
sexually harassed a student online.

Also worth studying for habits, though not openly licensed:
3Blue1Brown, the Feynman Lectures, Harvard Stat 110.

## Research on AI tutors

These give tested rules, which matter more than any one lecturer's habits.

- **Kestin et al., "AI tutoring outperforms in-class active learning",
  Scientific Reports, 2025** (Harvard physics, randomised).
  - Students using the AI tutor had median learning gains more than
    double those of the in-class active-learning group, in less time.
  - The prompt aimed to support active engagement, manage cognitive
    load and promote a growth mindset.
  - The platform supplied scaffolding by going through problems part by
    part; the prompt alone could not do it.
  - Accuracy came from instructor-written step-by-step solutions in the
    prompt, not from GPT-4 alone. Our equivalent is grounding every
    segment in the chapter text, which the planner already sends.
  - Prompt guidelines are in the paper's Supplementary Material 1. Study
    data is at `github.com/HarvardAItutor/Study-Data-v4`. Neither has been
    read yet.
- **Google, "Towards Responsible Development of Generative AI for
  Education" (LearnLM-Tutor, arXiv 2407.12687).**
  - Five pedagogy principles: encourage active learning, manage cognitive
    load, deepen metacognition, motivate and stimulate curiosity, adapt to
    the learner's goals and needs.
  - Automatic-evaluation criteria (Appendix M):
    - stay on topic;
    - don't reveal the answer, but guide towards it;
    - promote active engagement;
    - identify and address misconceptions;
    - respond to signs of frustration or confusion;
    - keep a positive tone;
    - adapt to the learner's level.
- **Google, "LearnLM: Improving Gemini for Learning" (arXiv 2412.16429).**
  Treats pedagogy as instruction following: the system prompt describes
  the teaching behaviour wanted. This is the same approach as
  `styleInstructions`. Educators preferred it to GPT-4o by 31%, to
  Claude 3.5 Sonnet by 11% and to Gemini 1.5 Pro by 13%. Its biggest
  leads were on active learning, metacognition and curiosity.
- **UK classroom RCT of LearnLM tutoring (arXiv 2512.23633).** It helped
  students find and fix mistakes about as well as human tutors. Tutors
  noted that rigid adherence to pedagogy rules could frustrate some
  students. Keep a way to "just tell me" (the planned Simpler and Shorter
  buttons).

Classic learning-science sources to draw rules from: worked examples
and fading (cognitive load theory, Sweller); retrieval practice (Roediger
and Karpicke, 2006); Dunlosky et al., "Improving students' learning with
effective learning techniques" (2013); active learning (Freeman et al.,
PNAS 2014); Pólya, *How to Solve It*.

## Tutoring skills

- **Jane Street, `socratic-tutor`** (`janestreet/agent_skills`, MIT; read
  2026-12-24 at commit `45a7e47`). A prompt for running a tutoring session,
  not a study: it gives no evidence that it works, so treat its thresholds
  as design choices.
  - It places the student with 3-5 diagnostic questions, tracks each
    subskill from 0 to 5, teaches by one question at a time, re-tests old
    subskills, and ends with a mixed assessment.
  - Taken into our rules, in our own words: how to write a check question,
    one question per message, narrower questions after a wrong answer, an
    explanation after two or three failed tries, strict marking, and "just
    tell me".
  - Not taken: withholding exposition. The skill teaches mainly by asking;
    whiteboard lectures, and the skill itself says to answer one-off
    questions normally.
  - For later: the skill map and spaced review need saved check-in answers
    (see `ROADMAP.md`, item 6).

## Lecture vs. tutor

Most of the research above is about tutoring: dialogue around a problem
the student is solving. Whiteboard delivers a lecture that the student
can interrupt. Rules like "don't reveal the answer" apply to questions
and check-ins inside a segment, not to the exposition itself. The lecture
recordings are the main source for exposition (pacing, motivation,
examples, board narration). The tutoring research is the main source for
interruptions and check-ins.

## Next steps

1. Done (2026-12-17): lectures from maths, physics, computing, economics,
   history and philosophy studied. The rules, sorted into core and
   per-subject families, are in `teaching-habits.md`.
2. Add a second lecturer to each family that has only one.
3. Read the Kestin prompt guidelines and the LearnLM Appendix M critic
   prompts before finalising.
4. Build `styleInstructions` and run the with/without comparison on
   Abbott chapter 5.

## Sources

- MIT OCW terms of use: https://www.ocw.mit.edu/pages/privacy-and-terms-of-use/
- MIT 18.100A lecture videos: https://ocw.mit.edu/courses/18-100a-real-analysis-fall-2020/video_galleries/video-lectures/
- MIT 18.06 lecture videos: https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/video_galleries/video-lectures/
- MIT 18.03 lecture videos: https://www.ocw.mit.edu/courses/18-03-differential-equations-spring-2010/video_galleries/video-lectures
- MIT 6.006 lecture videos: https://ocw.mit.edu/courses/6-006-introduction-to-algorithms-spring-2020/video_galleries/lecture-videos
- Yale PHYS 200: https://oyc.yale.edu/physics/phys-200
- Yale ECON 252 (2011): https://oyc.yale.edu/economics/econ-252
- Yale HIST 119: https://oyc.yale.edu/history/hist-119
- Yale PHIL 176: https://oyc.yale.edu/philosophy/phil-176
- Yale ECON 159: https://oyc.yale.edu/economics/econ-159
- Yale CHEM 125a: https://oyc.yale.edu/chemistry/chem-125a
- Stanford EE261: https://see.stanford.edu/Course/EE261
- MIT 18.03SC: https://ocw.mit.edu/courses/18-03sc-differential-equations-fall-2011/
- MIT removes Lewin's courses: https://news.mit.edu/2014/lewin-courses-removed-1208
- Open Yale Courses terms: https://oyc.yale.edu/terms
- Stanford Engineering Everywhere FAQ: https://see.stanford.edu/UsingSEE
- NPTEL about page: https://nptel.ac.in/aboutus
- Kestin et al. 2025: https://pmc.ncbi.nlm.nih.gov/articles/PMC12179260/
- LearnLM-Tutor: https://arxiv.org/abs/2407.12687
- LearnLM: https://arxiv.org/abs/2412.16429
- Jane Street socratic-tutor: https://github.com/janestreet/agent_skills/blob/master/socratic-tutor/SKILL.md
- UK classroom RCT: https://arxiv.org/abs/2512.23633
- Bastani et al. 2025 (PNAS, doi 10.1073/pnas.2422633122): https://papers.ssrn.com/abstract=4895486
