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
        if (!/teach one segment of a lecture/i.test(system)) {
          yield system;
          return;
        }
        const user = req.messages.find((m) => m.role === "user")?.content ?? "";
        if (/Mute/.test(user)) return;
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
