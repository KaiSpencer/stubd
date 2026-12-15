import { Effect, Schema as S } from "effect";
import {
  Conditions,
  StateName,
  Expectation,
  Method,
  Path,
  RuleId,
  normalize,
  parameter,
  validConditions,
  type HttpResponse,
  type NamedRule,
} from "./RuleData.js";
import { ResponseBody, RouteResponse, validResponse } from "./ResponseInput.js";
import { invalid, strict } from "./Errors.js";
import { bytes, maxBytes, template } from "./Template.js";

const Name = S.String.check(
  S.isPattern(/^[a-zA-Z0-9_-]{1,80}$/, {
    toJsonSchema: () => [{ pattern: "^[a-zA-Z0-9_-]{1,80}$" }, true],
  }),
);
const empty = {
  not: { anyOf: ["text", "json", "stream"].map((k) => ({ required: [k] })) },
};
const Route = S.Struct({
  name: S.optionalKey(
    Name.annotate({
      description: "Unique route name for reports, reset and removal.",
      examples: ["create-order"],
    }),
  ),
  expect: S.optionalKey(
    Expectation.annotate({
      description:
        "Checked by stubd run and stubd check. Omit to allow any count.",
      examples: [{ times: 2 }],
    }),
  ),
  method: Method.annotate({
    description: "HTTP method to match. HEAD responses cannot have a body.",
  }),
  path: Path.annotate({ examples: [Path.make("/orders/:id")] }),
  priority: S.optionalKey(
    S.Int.annotate({
      description: "Higher numbers win first. Defaults to 0.",
      examples: [10],
    }),
  ),
  match: S.optionalKey(
    S.Struct({ ...Conditions.fields, state: S.optionalKey(StateName) })
      .check(validConditions)
      .annotate({
        description:
          "All supplied conditions must match. Choose either json or jsonExact.",
        examples: [{ json: { amount: 5 } }],
      }),
  ),
  template: S.optionalKey(
    S.Boolean.annotate({
      description:
        "Defaults to true. Use {{params.id}}, {{query.key}}, {{headers.x-request-id}}, {{body.items.0.id}}, {{uuid}} or {{now}} in text and JSON values. Set false for literal braces.",
    }),
  ),
  response: S.Struct({
    ...ResponseBody.fields,
    next: RouteResponse.fields.next,
  })
    .check(validResponse)
    .annotate({
      description:
        "Return a status, text, JSON, stream or connection fault. Bodies default to status 200.",
      examples: [{ status: 503, next: [{ status: 201 }] }],
    }),
}).check(
  S.makeFilter(
    (r) => {
      const issues: { path: (string | number)[]; issue: string }[] = [];
      for (const [i, step] of [
        r.response,
        ...(r.response.next ?? []),
      ].entries()) {
        const path = i ? ["response", "next", i - 1] : ["response"];
        if (step.json === undefined && step.text === undefined && !step.stream)
          continue;
        if (r.method === "HEAD")
          issues.push({ path, issue: "BODY_NOT_ALLOWED" });
        if (r.template !== false) {
          const { issue } = template(
            r.path,
            step.text ?? step.json ?? null,
            step.text !== undefined,
          );
          if (issue)
            issues.push({
              path: [...path, step.text === undefined ? "json" : "text"],
              issue,
            });
        }
      }
      return issues;
    },
    {
      toJsonSchema: () => ({
        if: { properties: { method: { const: "HEAD" } } },
        then: {
          properties: {
            response: { ...empty, properties: { next: { items: empty } } },
          },
        },
      }),
    },
  ),
);

export const FixtureSchema = S.Struct({
  $schema: S.optionalKey(
    S.String.annotate({
      description: "Editor schema URL or local path.",
      examples: ["https://stubd.vercel.app/schemas/v1.json"],
    }),
  ),
  version: S.Literal(1).annotate({ description: "Fixture format version." }),
  name: S.optionalKey(
    S.NonEmptyString.annotate({
      description: "Optional name for the entire fixture.",
    }),
  ),
  routes: S.Array(Route).check(S.isMaxLength(1000)).annotate({
    description: "Routes to serve. Later routes win otherwise equal ties.",
  }),
}).check(
  S.makeFilter((f) => {
    const issues: { path: (string | number)[]; issue: string }[] = [];
    const names = new Set<string>(),
      identities = new Set<string>();
    for (const [i, route] of f.routes.entries()) {
      if (route.name) {
        if (names.has(route.name))
          issues.push({
            path: ["routes", i, "name"],
            issue: "DUPLICATE_ROUTE_NAME",
          });
        names.add(route.name);
      }
      const key = JSON.stringify([
        route.method,
        route.path.split("/").map((p) => (parameter(p) ? null : p)),
        normalize(route.match ?? {}),
      ]);
      if (identities.has(key))
        issues.push({
          path: ["routes", i, "path"],
          issue: "DUPLICATE_MATCHER",
        });
      identities.add(key);
    }
    if (bytes(JSON.stringify(f)) > maxBytes)
      issues.push({ path: [], issue: "FIXTURE_TOO_LARGE" });
    return issues;
  }),
);
export type FixtureData = typeof FixtureSchema.Type;
export type FixtureInput = typeof FixtureSchema.Encoded;
export const decodeFixture = (input: unknown) =>
  S.decodeUnknownEffect(FixtureSchema)(input, strict).pipe(
    Effect.mapError(invalid),
  );
const decode = (input: unknown): FixtureData => {
  const result = S.decodeUnknownResult(FixtureSchema)(input, strict);
  if (result._tag === "Failure") throw invalid(result.failure);
  return result.success;
};
export const Fixture = {
  define: (input: FixtureInput) => decode(input),
  decode,
  encode: (input: FixtureData): FixtureInput =>
    S.encodeSync(FixtureSchema)(input),
};
export const jsonSchema = () => {
  const doc = S.toJsonSchemaDocument(FixtureSchema, {
    onExcessProperty: "error",
  });
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: "https://stubd.vercel.app/schemas/v1.json",
    ...doc.schema,
    title: "stubd fixture",
    description:
      "Mock HTTP routes and check their request counts with stubd run.",
    examples: [
      {
        version: 1,
        routes: [
          {
            name: "create-order",
            method: "POST",
            path: "/orders",
            match: { json: { amount: 5 } },
            response: {
              status: 503,
              next: [{ status: 201, json: { id: "order-1" } }],
            },
            expect: { times: 2 },
          },
        ],
      } satisfies FixtureInput,
    ],
    $defs: doc.definitions,
  };
};
const step = ({
  body,
  status,
  headers,
  delayMs,
  stream,
  fault,
  setState,
}: HttpResponse) => ({
  ...(stream ? { stream } : {}),
  ...(fault ? { fault } : {}),
  ...(setState ? { setState } : {}),
  status,
  headers,
  ...(delayMs === undefined ? {} : { delayMs }),
  ...(body._tag === "Json"
    ? { json: body.value }
    : body._tag === "Text"
      ? { text: body.text }
      : {}),
});
export const exportRoute = ({
  match: { method, path, options },
  behavior,
  template,
  name,
  expect,
}: NamedRule) => {
  const { priority, ...match } = options ?? {};
  const next =
    behavior._tag === "Sequence"
      ? {
          next: [
            step(behavior.next[0]),
            ...behavior.next.slice(1).map(step),
          ] as const,
        }
      : {};
  return {
    method,
    path,
    ...(name ? { name } : {}),
    ...(expect ? { expect } : {}),
    ...(priority ? { priority } : {}),
    ...(Object.keys(match).length ? { match } : {}),
    template: !!template,
    response: { ...step(behavior.response), ...next },
  };
};
export type ServerOptions =
  number | { readonly port?: number; readonly fixture: unknown };
export const Initial = S.Union([
  S.Int,
  S.Struct({ port: S.optionalKey(S.Int), fixture: FixtureSchema }),
]);
export const ApplyOptions = S.Struct({
  mode: S.optionalKey(S.Literals(["merge", "replace"])),
  revision: S.optionalKey(S.Int),
});
export const ApplyInput = S.Struct({
  fixture: FixtureSchema,
  ...ApplyOptions.fields,
});
const selector = { name: S.optionalKey(Name), ruleId: S.optionalKey(RuleId) };
export const validRemove = S.makeFilter(
  (o: { name?: string; ruleId?: string }) => !!o.name !== !!o.ruleId,
  {
    toJsonSchema: () => ({
      oneOf: [{ required: ["name"] }, { required: ["ruleId"] }],
    }),
  },
);
export const RemoveInput = S.Struct(selector).check(validRemove);
export const validReset = S.makeFilter(
  (o: { name?: string; ruleId?: string }) => !(o.name && o.ruleId),
  { toJsonSchema: () => ({ not: { required: ["name", "ruleId"] } }) },
);
export const ResetInput = S.Struct({
  ...selector,
  clear: S.optionalKey(S.Boolean),
}).check(validReset);
export const Summary = {
  revision: S.Int,
  routes: S.Array(S.Struct({ ruleId: RuleId, name: S.optionalKey(Name) })),
};
export const Applied = S.TaggedStruct("Applied", {
  ...Summary,
  created: S.Int,
  updated: S.Int,
  unchanged: S.Int,
  removed: S.Int,
});
export const Removed = S.TaggedStruct("Removed", {
  revision: S.Int,
  ruleId: RuleId,
});
export const Reset = S.TaggedStruct("Reset", { revision: S.Int, count: S.Int });
export type ApplyOptions = typeof ApplyOptions.Type;
export type RemoveInput = typeof RemoveInput.Type;
export type ResetInput = typeof ResetInput.Type;
export type Applied = typeof Applied.Type;
export type Removed = typeof Removed.Type;
export type Reset = typeof Reset.Type;
