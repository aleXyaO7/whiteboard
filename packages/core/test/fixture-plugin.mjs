// Provider plugin used by registry tests: loads by file path and replies with a fixed word.
export default {
  id: "fixture",
  create() {
    return {
      id: "fixture",
      async *stream() {
        yield "fixture";
      },
      async complete() {
        return "fixture";
      },
    };
  },
};
