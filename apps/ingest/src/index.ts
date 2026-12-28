import { cleanUp } from "./cleanup.ts";
import { getConfig } from "./config.ts";
import { postEvents } from "./events.ts";
import { postForget } from "./forget.ts";
import { postReplay } from "./replay.ts";

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const { pathname } = url;
    if (request.method === "GET") {
      if (pathname === "/health") return new Response("ok");
      if (pathname.startsWith("/v1/config/")) return getConfig(pathname.slice(11));
    }
    if (request.method === "POST") {
      if (pathname === "/v1/events") return postEvents(request);
      if (pathname === "/v1/forget") return postForget(request);
      if (pathname.startsWith("/v1/replay/")) return postReplay(request, url);
    }
    return new Response(null, { status: 404 });
  },

  async scheduled(controller) {
    await cleanUp(controller.scheduledTime);
  },
} satisfies ExportedHandler;
