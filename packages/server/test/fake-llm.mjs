// Test provider: streams back the system prompt it was given, so tests can inspect it.
export default {
  id: "fake",
  create() {
    return {
      id: "fake",
      async *stream(req) {
        yield req.messages.find((m) => m.role === "system")?.content ?? "";
      },
      async complete() {
        return "[]";
      },
    };
  },
};
