import { Context, DateTime, Effect, type Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { HttpResponse } from "./Behavior.js";
import type { Evidence } from "./Matcher.js";

export const randomUuid = Effect.flatMap(SecureRandom.SecureRandom, (s) =>
  s.uuidV4(),
).pipe(Effect.provide(SecureRandom.layerWebCrypto));
export const TemplateUuid = Context.Reference<Effect.Effect<string>>(
  "@stubd/TemplateUuid",
  {
    defaultValue: () => randomUuid,
  },
);
export const templateHeaders = [
  "accept",
  "content-type",
  "user-agent",
  "x-request-id",
];
type Json = Schema.Json;
type Inputs = {
  path: readonly string[];
  evidence: Evidence;
  uuid: string;
  now: string;
};
const mismatch = Symbol("template type mismatch");
type Render = (input: Inputs) => Json | undefined | typeof mismatch;
const forbidden = new Set(["constructor", "prototype", "__proto__"]);

export const maxBytes = 1024 * 1024;
export function bytes(value: string) {
  let length = 0;
  for (const point of value) {
    const code = point.codePointAt(0) ?? 0;
    length += code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4;
  }
  return length;
}

// Compile only response values. Request data never goes back through the parser.
export function template(path: string, value: Json, text: boolean) {
  let count = 0,
    uuid = false;
  let body = false;
  let query = false;
  let issue: "INVALID_TEMPLATE" | "UNKNOWN_TEMPLATE_REFERENCE" | undefined;
  const parts = path.split("/");
  const expression = (source: string): Render => {
    const [root, ...keys] = source.split(".");
    const key = keys[0] ?? "";
    if (
      ++count > 256 ||
      !/^[\w-]+(?:\.[\w-]+)*$/.test(source) ||
      keys.some((k) => forbidden.has(k))
    ) {
      issue = "INVALID_TEMPLATE";
      return () => undefined;
    }
    if (source === "uuid") {
      uuid = true;
      return (i) => i.uuid;
    }
    if (source === "now") return (i) => i.now;
    if (root === "body") {
      body = true;
      return ({ evidence }) => {
        let item = evidence.json;
        for (const k of keys) {
          if (typeof item !== "object" || !item || !Object.hasOwn(item, k))
            return;
          if (Array.isArray(item) && !/^(0|[1-9]\d*)$/.test(k)) return;
          item = (item as Schema.JsonObject)[k];
        }
        return item;
      };
    }
    if (keys.length === 1) {
      if (root === "params" && /^[a-zA-Z_]\w*$/.test(key)) {
        const index = parts.indexOf(":" + key);
        if (index >= 0 && parts.lastIndexOf(":" + key) === index)
          return (i) => i.path[index];
      }
      if (root === "headers" && templateHeaders.includes(key.toLowerCase()))
        return (i) => i.evidence.headers[key.toLowerCase()];
      if (root === "query") {
        query = true;
        return (i) => i.evidence.query?.find(([k]) => k === key)?.[1];
      }
    }
    issue = "UNKNOWN_TEMPLATE_REFERENCE";
    return () => undefined;
  };
  const compile = (v: Json, depth: number): Render => {
    if (depth > 64) {
      issue = "INVALID_TEMPLATE";
      return () => undefined;
    }
    if (v && typeof v === "object") {
      const entries = Object.entries(v).map(
        ([k, x]) => [k, compile(x, depth + 1)] as const,
      );
      return (i) => {
        const pairs: [string, Json][] = [];
        for (const [k, render] of entries) {
          const x = render(i);
          if (x === undefined || x === mismatch) return x;
          pairs.push([k, x]);
        }
        return Array.isArray(v)
          ? pairs.map(([, x]) => x)
          : Object.fromEntries(pairs);
      };
    }
    if (typeof v !== "string") return () => v;
    const tokens = v.split(/(\{\{[^{}]*\}\})/g);
    const renders = tokens.map((token, n): Render => {
      if (n % 2) return expression(token.slice(2, -2));
      if (token.includes("{{") || token.includes("}}"))
        issue = "INVALID_TEMPLATE";
      return () => token;
    });
    if (!text && tokens.length === 3 && !tokens[0] && !tokens[2] && renders[1])
      return renders[1];
    return (i) => {
      let result = "";
      for (const fn of renders) {
        const x = fn(i);
        if (x === undefined || x === mismatch) return x;
        if (x !== null && typeof x === "object") return mismatch;
        result += String(x);
      }
      return result;
    };
  };
  const render = compile(value, 0);
  return { issue, body, query, render, count, uuid };
}
export function compileTemplate(path: string, response: HttpResponse) {
  const { body } = response;
  if (body._tag === "Empty") return;
  const program = template(
    path,
    body._tag === "Json" ? body.value : body.text,
    body._tag === "Text",
  );
  if (!program.count && !program.issue) return;
  return {
    ...program,
    resolve: Effect.fnUntraced(function* (actual: string, evidence: Evidence) {
      const input = {
        path: actual.split("/"),
        evidence,
        uuid: program.uuid ? yield* Effect.flatten(TemplateUuid) : "",
        now: DateTime.formatIso(yield* DateTime.now),
      };
      const value = program.render(input);
      if (value === mismatch) return "TEMPLATE_TYPE_MISMATCH";
      if (program.issue || value === undefined) return "TEMPLATE_VALUE_MISSING";
      const content =
        body._tag === "Text" && typeof value === "string"
          ? value
          : JSON.stringify(value);
      if (bytes(content) > maxBytes) return "TEMPLATE_TOO_LARGE";
      return new HttpResponse({
        ...response,
        body:
          body._tag === "Text"
            ? { _tag: "Text", text: content }
            : { _tag: "Json", value },
      });
    }),
  };
}
