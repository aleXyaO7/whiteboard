import { createProvider, defaultDataDir, loadDotEnv } from "@whiteboard/core";
import { createApp } from "./app.js";

loadDotEnv();
const port = Number(process.env.PORT ?? 3000);
const server = createApp();

server.on("error", (e: NodeJS.ErrnoException) => {
  console.error(e.code === "EADDRINUSE" ? `Port ${port} is in use. Set PORT=<other>.` : e.message);
  process.exit(1);
});
// Loopback only: this server holds your API keys and must not be reachable from the network.
server.listen(port, "127.0.0.1", async () => {
  console.log(`Whiteboard: http://localhost:${port}`);
  console.log(`Courses:    ${defaultDataDir()}`);
  try {
    console.log(`Provider:   ${(await createProvider()).id}`);
  } catch (e) {
    console.error(`Provider:   NOT CONFIGURED. ${(e as Error).message}`);
  }
});
