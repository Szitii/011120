import type { IncomingMessage, Server, ServerResponse } from "node:http";

/** The machine is killed 60 seconds after it is told to stop (kill_timeout in fly.toml); what comes after this needs a few of them. */
const FINISH_WITHIN_MS = 50_000;

/**
 * How to take a server down without breaking off what it is doing. Called when the server is made, because
 * from then on it notes which requests are being answered. What it returns lets nobody new in, waits for
 * those requests, closes the connections and then waits for `writing`: in this order, because the last thing
 * a request does may be to start a reply. All of it takes `withinMs` at most; what is unfinished then is
 * broken off. Resolves to whether everything was finished, and never rejects.
 */
export function stopperOf(server: Server): (writing: () => Promise<unknown>, withinMs?: number) => Promise<boolean> {
  const answering = new Map<ServerResponse, Promise<unknown>>();
  const listeners = server.listeners("request") as ((request: IncomingMessage, response: ServerResponse) => unknown)[];
  server.removeAllListeners("request").on("request", (request, response) => {
    const closed = new Promise<void>(resolve => { response.once("close", resolve); });
    // The work too, not only the connection: a diary is written and kept although its caller has left meanwhile.
    const work = listeners.map(listener => listener.call(server, request, response));
    answering.set(response, Promise.all([closed, ...work]).finally(() => { answering.delete(response); }));
  });
  return async (writing, withinMs = FINISH_WITHIN_MS) => {
    // This closes the quiet connections too; the others are told that their answer is the last one.
    server.close();
    for (const response of answering.keys()) if (!response.headersSent) response.shouldKeepAlive = false;
    const finished = async () => {
      while (answering.size > 0) await Promise.allSettled(answering.values());
      // What is left open never sent a request.
      server.closeAllConnections();
      await writing();
      return true;
    };
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), withinMs); });
    const done = await Promise.race([finished().catch(() => false), late]);
    clearTimeout(timer);
    server.closeAllConnections();
    return done;
  };
}
