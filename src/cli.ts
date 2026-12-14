#!/usr/bin/env bun
import { Effect, Exit, Cause } from "effect";
import { parseArgs } from "node:util";
import { readFileSync } from "node:fs";
import { control, daemon } from "./control";
import { error, parse, sequenceOf, type Result } from "./protocol";
import { runChild } from "./run";
import { version } from "../package.json";

const help = `stubd ${version} · The other side of curl

  stubd get :2222/users --json '[]'
  stubd post :2222/payments --sequence 503,503,200
  stubd wait post :2222/payments --count 3 --timeout 10s
  stubd assert post :2222/payments --count 3 --same-header Idempotency-Key --same-body
  stubd requests [:port[/path]] | list | inspect ID | diff ID ID
  stubd reset :port | stop [:port]
  stubd run --post /payments=503,503,200 --env PAYMENTS_URL -- command [args...]
  stubd mcp

Routes: get, post, put, patch, delete, head, options
  --status N | --sequence 503,disconnect,200 | --disconnect
  --text STRING | --json JSON | --file PATH    --delay 500ms
Global: --format json | text    --session NAME (or STUBD_SESSION)`;
const methods = ["get", "post", "put", "patch", "delete", "head", "options"];
const duration = (s: string) => {
  if (!/^\d+(ms|s)?$/.test(s)) throw Error("Expected milliseconds or seconds");
  return parseInt(s, 10) * (s.endsWith("s") && !s.endsWith("ms") ? 1000 : 1);
};
function address(s: string, mode: "port" | "route" | "filter") {
  const match = /^:(\d+)(\/.*)?$/.exec(s);
  if (!match || (mode === "port" && match[2]))
    throw Error("Expected :port" + (mode === "port" ? "" : "/path"));
  return {
    port: Number(match[1]),
    ...(match[2] || mode === "route" ? { path: match[2] ?? "/" } : {}),
  };
}
function output(r: Result, json: boolean) {
  const print = !json && r.code ? console.error : console.log;
  print(json ? JSON.stringify(r) : r.message);
  process.exitCode = r.code;
}
function main(argv: string[]) {
  const end = argv.indexOf("--");
  const options: Record<string, { type: "string" | "boolean" }> = {};
  for (const key of [
    "session",
    "format",
    "status",
    "sequence",
    "text",
    "json",
    "file",
    "count",
    "timeout",
    "delay",
    "same-header",
    "env",
    ...methods,
  ])
    options[key] = { type: "string" };
  for (const key of ["same-body", "disconnect", "help", "version"])
    options[key] = { type: "boolean" };
  const { values: v, positionals: pos } = parseArgs({
    args: end < 0 ? argv : argv.slice(0, end),
    options,
    allowPositionals: true,
    strict: true,
  });
  const [op, a, b] = pos;
  if (v.version) {
    console.log(version);
    return;
  }
  if (!op || v.help || op === "help") {
    console.log(help);
    return;
  }
  const str = (key: string) => v[key] as string | undefined;
  const session = str("session") ?? process.env.STUBD_SESSION ?? "default";
  const json = v.format === "json";
  if (v.format !== undefined && !json && v.format !== "text")
    throw Error("Unknown format");
  function validate(n: number, allowed: string[] = []) {
    if (pos.length !== n + 1 || (end >= 0 && op !== "run"))
      throw Error("Invalid arguments. See stubd --help");
    for (const k of Object.keys(v))
      if (!["session", "format", ...allowed].includes(k))
        throw Error("Unexpected flag --" + k);
  }
  const one = (keys: string[]) => {
    const supplied = keys.filter((k) => v[k] !== undefined);
    if (supplied.length > 1) throw Error("Choose one of " + keys.join(", "));
    return supplied[0];
  };
  if (op === "mcp") {
    validate(0);
    return import("./mcp").then(async ({ mcp }) => {
      const exit = await Effect.runPromiseExit(mcp(session));
      if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause))
        throw Cause.squash(exit.cause);
    });
  }
  if (op === "run") {
    validate(0, ["env", ...methods]);
    const method = one(methods);
    if (!method || !v.env || end < 0)
      throw Error(
        "Expected run --post /path=503,200 --env BASE_URL -- command",
      );
    return Effect.runPromise(
      runChild(
        method.toUpperCase(),
        str(method)!,
        str("env")!,
        argv.slice(end + 1),
      ),
    ).then((code) => {
      process.exitCode = code;
    });
  }
  function build() {
    if (methods.includes(op)) {
      validate(1, [
        "json",
        "text",
        "file",
        "delay",
        "status",
        "sequence",
        "disconnect",
      ]);
      one(["status", "sequence", "disconnect"]);
      if (v.status !== undefined && !/^[0-9]{3}$/.test(str("status")!))
        throw Error("Expected one HTTP status");
      const source = one(["json", "text", "file"]);
      const body =
        source === "file"
          ? readFileSync(str(source)!, "utf8")
          : source
            ? str(source)
            : undefined;
      if (source === "json") JSON.parse(body!);
      const sequence = sequenceOf(
        str("sequence") ??
          str("status") ??
          (v.disconnect ? "disconnect" : "200"),
      );
      return parse("route", {
        method: op.toUpperCase(),
        ...address(a, "route"),
        sequence,
        ...(body !== undefined ? { body } : {}),
        contentType:
          source === "json" ? "application/json" : "text/plain; charset=utf-8",
        delayMs: duration(str("delay") ?? "0"),
      });
    }
    if (op === "wait" || op === "assert") {
      validate(
        2,
        op === "wait"
          ? ["count", "timeout"]
          : ["count", "same-header", "same-body"],
      );
      if (v.count !== undefined && !/^\d+$/.test(str("count")!))
        throw Error("Expected an integer count");
      const target = { method: a.toUpperCase(), ...address(b, "route") };
      return op === "wait"
        ? parse(op, {
            ...target,
            count: Number(v.count ?? 1),
            timeoutMs: duration(str("timeout") ?? "10s"),
          })
        : parse(op, {
            ...target,
            ...(v.count !== undefined ? { count: Number(v.count) } : {}),
            ...(v["same-header"] ? { sameHeader: v["same-header"] } : {}),
            sameBody: !!v["same-body"],
          });
    }
    if (op === "inspect") {
      validate(1);
      return parse(op, { id: Number(a) });
    }
    if (op === "diff") {
      validate(2);
      return parse(op, { from: Number(a), to: Number(b) });
    }
    if (op === "list") {
      validate(0);
      return parse(op, {});
    }
    if (op === "requests" || op === "reset" || op === "stop") {
      validate(a !== undefined || op === "reset" ? 1 : 0);
      return parse(
        op,
        a !== undefined
          ? address(a, op === "requests" ? "filter" : "port")
          : {},
      );
    }
    throw Error("Unknown command. See stubd --help");
  }
  const cmd = build();
  return Effect.runPromise(control(session, cmd)).then((r) => output(r, json));
}
const args = process.argv.slice(2);
try {
  if (args[0] === "_daemon") daemon(args[1]);
  else await main(args);
} catch (e) {
  output(
    error(e),
    args.some(
      (a, i) =>
        a === "--format=json" || (a === "--format" && args[i + 1] === "json"),
    ),
  );
}
