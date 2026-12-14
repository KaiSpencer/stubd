import { Effect } from "effect";
import { createHmac, randomBytes } from "node:crypto";
import {
  error,
  fail,
  ok,
  type Command,
  type Result,
  type Route,
} from "./protocol";

export type Attempt = {
  id: number;
  port: number;
  method: string;
  path: string;
  time: number;
  query: boolean;
  headers: Record<string, string>;
  intended: Route["sequence"][number] | "unmatched";
  outcome: "pending" | "sent" | "disconnected" | "cancelled";
  bytes: number;
  digest?: string;
};
type Filter = { port?: number; path?: string; method?: string };
type Check = Extract<Command, { op: "assert" }>["args"];
const view = (a: Attempt) => ({
  id: a.id,
  port: a.port,
  method: a.method,
  path: a.path,
  time: a.time,
  hasQuery: a.query,
  intended: a.intended,
  outcome: a.outcome,
  bytes: a.bytes,
  complete: a.digest !== undefined,
});
const line = (a: Attempt) =>
  `#${a.id} ${a.method} :${a.port}${a.path}  ${a.intended}  ${a.outcome}`;
const matches = (a: Attempt, f: Filter) =>
  (!f.port || f.port === a.port) &&
  (!f.path || f.path === a.path) &&
  (!f.method || f.method === a.method);

export class Journal {
  private next = 1;
  private entries: Attempt[] = [];
  private readonly key = randomBytes(32);
  private readonly evicted = new Set<number>();
  private readonly listeners = new Set<(cleared?: number) => void>();
  constructor(private readonly capacity = 1000) {}
  // Retain only keyed fingerprints. Never send full digests to a client.
  private headers(a: Attempt) {
    return Object.fromEntries(
      Object.entries(a.headers).map(([k, v]) => [k, v.slice(0, 12)]),
    );
  }
  add(input: Omit<Attempt, "id" | "time" | "outcome" | "bytes">) {
    const headers: Record<string, string> = Object.create(null);
    for (const [key, value] of Object.entries(input.headers)) {
      headers[key] = createHmac("sha256", this.key).update(value).digest("hex");
    }
    const a: Attempt = {
      ...input,
      headers,
      id: this.next++,
      time: Date.now(),
      outcome: "pending",
      bytes: 0,
    };
    this.entries.push(a);
    if (this.entries.length > this.capacity)
      this.evicted.add(this.entries.shift()!.port);
    for (const wake of this.listeners) wake();
    return a;
  }
  clear(port: number) {
    this.entries = this.entries.filter((a) => a.port !== port);
    this.evicted.delete(port);
    for (const wake of this.listeners) wake(port);
  }
  private select(filter: Filter) {
    return this.entries.filter((a) => matches(a, filter));
  }
  private partial(port?: number) {
    return port ? this.evicted.has(port) : this.evicted.size > 0;
  }
  requests(f: Filter) {
    const rows = this.select(f),
      truncated = this.partial(f.port);
    return ok(
      (truncated ? "Earlier attempts evicted\n" : "") +
        (rows.map(line).join("\n") || "No attempts"),
      { truncated, attempts: rows.map(view) },
    );
  }
  inspect(id: number) {
    const a = this.entries.find((x) => x.id === id);
    if (!a) return error("Attempt unavailable");
    const data = { ...view(a), headers: this.headers(a) };
    return ok(JSON.stringify(data, null, 2), data);
  }
  diff(from: number, to: number) {
    const a = this.entries.find((x) => x.id === from),
      b = this.entries.find((x) => x.id === to);
    if (!a || !b) return error("Attempt unavailable");
    const left = this.headers(a),
      right = this.headers(b);
    const changes = Array.from(
      new Set([...Object.keys(left), ...Object.keys(right)]),
    )
      .filter((k) => a.headers[k] !== b.headers[k])
      .map((header) => ({
        header,
        from: Object.hasOwn(left, header) ? left[header] : null,
        to: Object.hasOwn(right, header) ? right[header] : null,
      }));
    const body =
      !a.digest || !b.digest
        ? "incomplete"
        : a.digest === b.digest
          ? "same"
          : "changed";
    const data = { from: view(a), to: view(b), changes, body };
    return ok(
      [
        line(a),
        line(b),
        ...changes.map(
          (c) => `${c.header}: ${c.from ?? "missing"} -> ${c.to ?? "missing"}`,
        ),
        "Body: " + body,
      ].join("\n"),
      data,
    );
  }
  check(f: Check): Result {
    if (f.count === undefined && !f.sameBody && !f.sameHeader)
      return error("Specify a count or equality check");
    if (this.partial(f.port))
      return error("Earlier attempts evicted. Reset before asserting.");
    const rows = this.select(f),
      first = rows[0],
      count = rows.length;
    if (f.count !== undefined && count !== f.count)
      return fail(`Expected ${f.count} attempts, observed ${count}`, { count });
    if ((f.sameHeader || f.sameBody) && !first)
      return fail("No attempts to compare");
    const name = f.sameHeader?.toLowerCase();
    for (const a of rows) {
      const detail = { count, first: first.id, mismatch: a.id };
      if (name && a.headers[name] === undefined)
        return fail(`Missing ${name} on #${a.id}`, detail);
      if (name && a.headers[name] !== first.headers[name])
        return fail(
          `${name} changed on #${a.id} compared with #${first.id}`,
          detail,
        );
      if (f.sameBody && !a.digest) return error(`Body incomplete on #${a.id}`);
      if (f.sameBody && a.digest !== first.digest)
        return fail(
          `Body changed on #${a.id} compared with #${first.id}`,
          detail,
        );
    }
    return ok(`PASS · ${count} attempts`, { count });
  }
  wait(f: Extract<Command, { op: "wait" }>["args"]) {
    return Effect.suspend(() => {
      let unsubscribe = () => {};
      return Effect.callback<Result>((resume) => {
        const wake = (cleared?: number) => {
          if (cleared === f.port) {
            resume(
              Effect.succeed(error("Listener reset or stopped during wait")),
            );
            return;
          }
          const rows = this.select(f);
          if (rows.length >= f.count)
            resume(
              Effect.succeed(
                ok(`Observed ${rows.length} attempts`, {
                  count: rows.length,
                  lastId: rows.at(-1)!.id,
                }),
              ),
            );
          else if (this.partial(f.port))
            resume(Effect.succeed(error("Earlier attempts evicted")));
        };
        unsubscribe = () => {
          this.listeners.delete(wake);
        };
        this.listeners.add(wake);
        wake();
      }).pipe(
        Effect.ensuring(Effect.sync(() => unsubscribe())),
        Effect.timeoutOrElse({
          duration: f.timeoutMs,
          orElse: () =>
            Effect.succeed(
              fail("Timed out waiting for attempts", {
                count: this.select(f).length,
              }),
            ),
        }),
      );
    });
  }
}
