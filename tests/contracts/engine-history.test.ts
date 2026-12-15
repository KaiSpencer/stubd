import { expect, test } from "bun:test";
import { Effect } from "effect";
import { HttpServerRequest } from "effect/http";
import fc from "fast-check";
import { exactRule, Path } from "../../packages/core/src";
import * as Engine from "../../packages/core/src/Engine";
import { makeHistory } from "../../packages/runtime/src/History";
import { httpAdapter } from "../../packages/runtime/src/HttpAdapter";

// Each character is one occurrence of ?tag=. Keep the domain small so
// independently generated edits and requests frequently hit the same rules.
const literal = "/items/1";
const template = "/items/:id";
const tags = fc.constantFrom("", "a", "b", "aa", "ab");
const save = fc.record({
  op: fc.constant("save"),
  path: fc.constantFrom(literal, template),
  tags,
  priority: fc.integer({ min: 0, max: 1 }),
  status: fc.constantFrom(404, 503),
});
const request = fc.record({
  op: fc.constant("request"),
  path: fc.constantFrom(literal, literal, "/items/2", "/items/"),
  tags: fc.constantFrom("", "a", "b", "aa", "ba", "aba"),
});
const verify = fc.record({
  op: fc.constant("verify"),
  tags,
  matched: fc.boolean(),
  correct: fc.boolean(),
});
const operation = fc.oneof(
  { weight: 4, arbitrary: save },
  { weight: 6, arbitrary: request },
  { weight: 2, arbitrary: verify },
  { weight: 1, arbitrary: fc.constant({ op: "clear" } as const) },
);
type Generated<A> = A extends fc.Arbitrary<infer T> ? T : never;
type Operation = Generated<typeof operation>;
type Edit = Generated<typeof save>;
type Entry = Edit & { ruleId: string; remaining: number[] };
type Row = {
  path: string;
  tags: string;
  matched: boolean;
  ruleId: string | undefined;
  status: number;
};

function includesTags(actual: string, required: string) {
  return ["a", "b"].every(
    (tag) => actual.split(tag).length >= required.split(tag).length,
  );
}

function register(
  rules: Entry[],
  edit: Edit,
): { action: Engine.Change; ruleId: string } {
  const old = rules.find((r) => r.path === edit.path && r.tags === edit.tags);
  const ruleId = old?.ruleId ?? "r" + (rules.length + 1);
  if (old?.priority === edit.priority && old.status === edit.status)
    return { action: "unchanged", ruleId };
  const fresh = { ...edit, ruleId, remaining: [edit.status, 202, 200] };
  if (old) Object.assign(old, fresh);
  else rules.push(fresh);
  return { action: old ? "updated" : "created", ruleId };
}

function resolve(
  rules: Entry[],
  { path, tags }: Generated<typeof request>,
): Row {
  // At most two required tags. A literal beats any template within its
  // priority band. Scanning in creation order breaks ties in favour of newer rules.
  let winner: Entry | undefined;
  let best = -1;
  for (const r of rules) {
    if (r.path === literal ? path !== literal : path === "/items/") continue;
    if (!includesTags(tags, r.tags)) continue;
    const rank = 6 * r.priority + (r.path === literal ? 3 : 0) + r.tags.length;
    if (rank >= best) {
      winner = r;
      best = rank;
    }
  }
  const status = winner?.remaining[0] ?? 404;
  if (winner && winner.remaining.length > 1) winner.remaining.shift();
  return { path, tags, matched: !!winner, ruleId: winner?.ruleId, status };
}

const conditions = (tags: string) =>
  tags ? { query: { tag: [...tags] } } : {};

const replay = Effect.fnUntraced(function* (operations: Operation[]) {
  const engine = yield* Engine.make;
  const history = yield* makeHistory;
  yield* history.capture({ enabled: true, query: true });
  const rules: Entry[] = [];
  const rows: Row[] = [];
  for (const step of operations) {
    switch (step.op) {
      case "save": {
        const rule = exactRule(
          "GET",
          Path.make(step.path),
          { status: step.status, next: [{ status: 202 }, { status: 200 }] },
          { priority: step.priority, ...conditions(step.tags) },
        );
        expect(yield* engine.save(rule)).toEqual(register(rules, step));
        break;
      }
      case "request": {
        const row = resolve(rules, step);
        rows.push(row);
        const url = new URL(step.path, "http://stub.test");
        for (const tag of step.tags) url.searchParams.append("tag", tag);
        const response = yield* httpAdapter(engine.resolve, history).pipe(
          Effect.provideService(
            HttpServerRequest.HttpServerRequest,
            HttpServerRequest.fromWeb(new Request(url.href)),
          ),
        );
        expect(response.status).toBe(row.status);
        break;
      }
      case "clear":
        expect((yield* history.clear).count).toBe(rows.length);
        rows.length = 0;
        break;
      case "verify": {
        const count = rows.filter(
          (r) => r.matched === step.matched && includesTags(r.tags, step.tags),
        ).length;
        const times = step.correct ? count : count + 1;
        const check = history.verify({
          matched: step.matched,
          ...conditions(step.tags),
          times,
        });
        if (step.correct) expect((yield* check).count).toBe(count);
        else
          expect(yield* Effect.flip(check)).toMatchObject({
            _tag: "VerificationFailed",
            expected: times,
            actual: count,
          });
        break;
      }
    }
    expect(yield* engine.rules).toEqual(
      rules.map((r) => ({
        method: "GET",
        path: Path.make(r.path),
        priority: r.priority,
        ruleId: r.ruleId,
        status: r.remaining[0] ?? 200,
        conditions: r.tags ? ["query.tag"] : [],
      })),
    );
    const snapshot = yield* history.requests();
    expect(
      snapshot.requests.map(({ path, query, matched, ruleId, status }) => ({
        path,
        tags: query?.map(([, value]) => value).join(""),
        matched,
        ruleId,
        status,
      })),
    ).toEqual(rows);
  }
});

test("rule decisions, sequence progress and recorded history agree with a reference model", () => {
  const exact = {
    op: "save",
    path: literal,
    tags: "",
    priority: 0,
    status: 503,
  } as const;
  const pattern = {
    ...exact,
    path: template,
    tags: "aa",
    status: 404,
  } as const;
  const hit = { op: "request", path: literal, tags: "aba" } as const;
  const promoted = { ...pattern, priority: 1 };
  fc.assert(
    fc.property(
      fc.array(operation, { maxLength: 32, size: "max" }),
      (operations) => {
        Effect.runSync(Effect.scoped(replay(operations)));
      },
    ),
    {
      seed: 20261215,
      numRuns: 100,
      examples: [
        [
          [
            exact,
            pattern,
            hit,
            promoted,
            hit,
            { op: "clear" },
            promoted,
            hit,
            { ...promoted, status: 503 },
            hit,
            hit,
            hit,
            hit,
            { op: "verify", tags: "aa", matched: true, correct: true },
          ],
        ],
      ],
    },
  );
});
