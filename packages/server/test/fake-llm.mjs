// Test provider.
// - stream: returns the system prompt it was given, so tests can inspect it. When teaching a
//   lecture segment it writes tagged blocks instead, split mid-marker; the chapter title picks
//   a failure: "Mute" writes nothing, "Dies" throws after one block, "Slow" waits to be aborted.
// - complete: for lecture planning, returns a 3-segment plan inside the chapter's pages
//   (or an unusable reply when the chapter title contains "Broken"); otherwise "[]",
//   which chapter routing reads as "no chapter needed".
export default {
  id: "fake",
  create() {
    return {
      id: "fake",
      async *stream(req) {
        const system = req.messages.find((m) => m.role === "system")?.content ?? "";
        // The /lecture board command: writes @blocks, one broken graph among them.
        if (/Give a lecture:/.test(req.messages.at(-1)?.content ?? "")) {
          const rules = /Teach the way an excellent lecturer/.test(system) ? (/quantifiers/.test(system) ? "Core and proof rules. " : "Core rules. ") : "";
          yield `@title Convex functions\n@section Definition\n@text ${rules}` + "A function $f$ is convex if $f(\\theta x+(1-\\theta)y)\\le\\theta f(x)+(1-\\theta)f(y)$.\n```\n@equa";
          yield "tion\n$$f(y) \\ge f(x) + \\nabla f(x)^T (y-x)$$\n@theorem Jensen\nFor convex $f$, $f(\\mathbb{E}X)\\le\\mathbb{E}f(X)$.\n@intuition The chord lies above the graph.\n";
          yield '@graph Tangent below the curve\n{"xmin":-2,"xmax":3,"curves":[{"f":"x^2","label":"f(x)=x^2"},{"f":"2*x-1","label":"tangent","dash":true}],"points":[{"x":1,"y":1,"label":"(1,1)"}],"segments":[{"x1":-1,"y1":1,"x2":2,"y2":4}]}\n@graph broken\n{not json}\n@takeaway Tangents underestimate.';
          return;
        }
        if (!/teach one segment of a lecture/i.test(system)) {
          yield system;
          return;
        }
        const user = req.messages.find((m) => m.role === "user")?.content ?? "";
        const lastMsg = req.messages.at(-1)?.content ?? "";
        const note = /^\[The student wrote on the board\]\n(.*)/m.exec(lastMsg)?.[1];
        if (note !== undefined && req.messages.at(-1)?.role === "user") {
          // A reply to the student: echoes the note, how many turns it saw, and any earlier notes.
          const earlier = /student wrote this on the board earlier[^\n]*\n- (.+)/.exec(user)?.[1] ?? "none";
          yield `::say\nReplying to ${note} (turns ${req.messages.length}, earlier notes: ${earlier}; answering check: ${/answers your check-in/.test(lastMsg)}).\n::board\n$$y$$\n`;
          return;
        }
        if (/Mute/.test(user)) return;
        if (/chapter: Long/.test(user)) {
          // Enough to fill the board and scroll it: narration, then the board item it leads into.
          for (let i = 1; i <= 10; i++) {
            yield `::say\nNow part ${i} of the argument. ${"We keep going with a few more words to say. ".repeat(3)}So here is the next relation.\n`;
            if (i === 3) yield '::plot\n{"xmin":-2,"xmax":3,"caption":"A parabola","curves":[{"f":"x^2","label":"f"}]}\n';
            else yield `::board\n$$a_${i} = \\frac{${i}}{2}$$\n`;
          }
          yield "::check\nWhy does this hold?\n";
          return;
        }
        const title = /Teach segment \d+: (.+?) \(pages/.exec(user)?.[1] ?? "?";
        yield `::say\nTeaching ${title}${/quantifiers/.test(system) ? " with proof rules" : ""}.\n::bo`;
        if (/Dies/.test(user)) throw new Error("stream broke");
        if (/Slow/.test(user)) {
          await new Promise((resolve) => req.signal?.addEventListener("abort", resolve));
          return;
        }
        yield "ard\n$$x^2$$\n::check\nWhy?\n";
      },
      async complete(req) {
        const system = req.messages.find((m) => m.role === "system")?.content ?? "";
        if (!/plan a lecture/i.test(system)) return "[]";
        const user = req.messages.filter((m) => m.role === "user").at(0)?.content ?? "";
        if (/Broken/.test(user)) return "I cannot plan this.";
        if (/Throws/.test(user)) throw new Error("provider is rate limited");
        const [, a, b] = /pages (\d+)-(\d+)/.exec(user) ?? [, "1", "1"];
        const start = Number(a);
        const end = Number(b);
        const seg = (t) => ({ title: t, goal: `Learn ${t}`, pages: { start, end }, board: ["$x^2$"] });
        return JSON.stringify({ title: "Fake lecture", segments: [seg("Intro"), seg("Core idea"), seg("Recap")] });
      },
    };
  },
};
