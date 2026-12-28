import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** Serve pages by path from an address of their own, as a real tracked site would. */
export async function serve(pages: Record<string, string>, headers: Record<string, string> = {}) {
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url!, "http://localhost");
    if (!Object.hasOwn(pages, pathname)) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": pathname.endsWith(".js") ? "text/javascript" : "text/html", ...headers });
    res.end(pages[pathname]);
  });
  await new Promise<void>((resolve) => server.listen(0, "localhost", resolve));
  return { origin: `http://localhost:${(server.address() as AddressInfo).port}`, close: () => void server.close() };
}
