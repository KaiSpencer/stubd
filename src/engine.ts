import { Effect } from "effect";
import { createHash } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { Journal } from "./journal";
import { error, ok, type Command, type Route, type Result } from "./protocol";

class Listener {
  readonly routes = new Map<string, { rule: Route; index: number }>();
  private readonly server = createServer((req, res) => this.receive(req, res));
  constructor(private journal: Journal) {}
  async bind(port: number) {
    return new Promise<number>((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(port, "127.0.0.1", () => {
        const address = this.server.address();
        if (!address || typeof address === "string")
          return reject(Error("No TCP address"));
        resolve(address.port);
      });
    });
  }
  set(rule: Route) {
    this.routes.set(rule.method + " " + rule.path, { rule, index: 0 });
  }
  close() {
    this.server.close();
    this.server.closeAllConnections();
  }
  private receive(req: IncomingMessage, res: ServerResponse) {
    const [path, query] = (req.url ?? "/").split("?", 2);
    const method = req.method ?? "GET";
    const route = this.routes.get(method + " " + path);
    // Reserve before reading any bytes or waiting. Replacing the route must not
    // change the response already promised to a slow or concurrent caller.
    const rule = route?.rule;
    const step = route
      ? route.rule.sequence[
          Math.min(route.index++, route.rule.sequence.length - 1)
        ]
      : "unmatched";
    const headers: Record<string, string> = Object.create(null);
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const k = req.rawHeaders[i].toLowerCase();
      headers[k] =
        (headers[k] === undefined ? "" : headers[k] + ", ") +
        req.rawHeaders[i + 1];
    }
    const a = this.journal.add({
      port: req.socket.localPort!,
      method,
      path,
      query: query !== undefined,
      headers,
      intended: step,
    });
    const hash = createHash("sha256");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => {
      clearTimeout(timer);
      if (a.outcome === "pending") a.outcome = "cancelled";
    };
    res.on("close", cancel);
    res.on("error", cancel);
    req.on("error", cancel);
    req.on("aborted", cancel);
    res.on("finish", () => {
      if (a.outcome === "pending") a.outcome = "sent";
    });
    req.on("data", (chunk: Buffer) => {
      a.bytes += chunk.length;
      hash.update(chunk);
    });
    req.on("end", () => {
      if (!req.complete) {
        cancel();
        return;
      }
      a.digest = hash.digest("hex");
      function respond() {
        if (a.outcome !== "pending") return;
        if (step === "disconnect") {
          a.outcome = "disconnected";
          res.destroy();
          return;
        }
        res.statusCode = step === "unmatched" ? 404 : step;
        res.setHeader(
          "content-type",
          rule?.contentType ?? "text/plain; charset=utf-8",
        );
        res.end(step === "unmatched" ? "No matching stub" : (rule?.body ?? ""));
      }
      if (rule?.delayMs) timer = setTimeout(respond, rule.delayMs);
      else respond();
    });
  }
}

export class Engine {
  readonly journal = new Journal();
  private readonly servers = new Map<number, Listener>();
  private readonly starting = new Map<number, Promise<Listener>>();
  get idle() {
    return this.servers.size + this.starting.size === 0;
  }
  async temporary(rule: Omit<Route, "port">) {
    const listener = new Listener(this.journal);
    const port = await listener.bind(0);
    this.servers.set(port, listener);
    listener.set({ ...rule, port });
    return port;
  }
  private async configure(rule: Route) {
    let listener = this.servers.get(rule.port);
    if (!listener) {
      let ready = this.starting.get(rule.port);
      if (!ready) {
        const fresh = new Listener(this.journal);
        ready = fresh
          .bind(rule.port)
          .then(() => {
            this.servers.set(rule.port, fresh);
            return fresh;
          })
          .finally(() => this.starting.delete(rule.port));
        this.starting.set(rule.port, ready);
      }
      listener = await ready;
    }
    listener.set(rule);
    const url = `http://127.0.0.1:${rule.port}${rule.path}`;
    return ok(`${rule.method} ${url} → ${rule.sequence.join(", ")}`, {
      url,
      method: rule.method,
      sequence: rule.sequence,
    });
  }
  close(port?: number) {
    for (const [p, server] of this.servers) {
      if (port && p !== port) continue;
      server.close();
      this.servers.delete(p);
      this.journal.clear(p);
    }
  }
  execute(cmd: Command): Effect.Effect<Result> {
    switch (cmd.op) {
      case "route":
        return Effect.tryPromise(() => this.configure(cmd.args)).pipe(
          Effect.catch((e) => Effect.succeed(error(e.cause))),
        );
      case "wait":
        return this.servers.has(cmd.args.port)
          ? this.journal.wait(cmd.args)
          : Effect.succeed(error("Unknown listener"));
      case "assert":
        return Effect.succeed(
          this.servers.has(cmd.args.port)
            ? this.journal.check(cmd.args)
            : error("Unknown listener"),
        );
      case "requests":
        return Effect.succeed(this.journal.requests(cmd.args));
      case "diff":
        return Effect.succeed(this.journal.diff(cmd.args.from, cmd.args.to));
      case "inspect":
        return Effect.succeed(this.journal.inspect(cmd.args.id));
      case "list": {
        const routes = [...this.servers.values()].flatMap((s) =>
          Array.from(s.routes.values(), ({ rule: r, index }) => ({
            port: r.port,
            path: r.path,
            method: r.method,
            sequence: r.sequence,
            attempts: index,
          })),
        );
        return Effect.succeed(
          ok(
            routes
              .map(
                (r) =>
                  `${r.method} :${r.port}${r.path}  ${r.sequence}  (${r.attempts})`,
              )
              .join("\n") || "No routes",
            routes,
          ),
        );
      }
      case "reset": {
        const server = this.servers.get(cmd.args.port);
        if (!server) return Effect.succeed(error("Unknown listener"));
        for (const route of server.routes.values()) route.index = 0;
        this.journal.clear(cmd.args.port);
        return Effect.succeed(ok("Reset"));
      }
      case "stop":
        this.close(cmd.args.port);
        return Effect.succeed(ok("Stopped"));
    }
  }
}
