// Test provider.
// - stream: returns the system prompt it was given, so tests can inspect it.
// - complete: for lecture planning, returns a 3-segment plan inside the chapter's pages
//   (or an unusable reply when the chapter title contains "Broken"); otherwise "[]",
//   which chapter routing reads as "no chapter needed".
export default {
  id: "fake",
  create() {
    return {
      id: "fake",
      async *stream(req) {
        yield req.messages.find((m) => m.role === "system")?.content ?? "";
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
