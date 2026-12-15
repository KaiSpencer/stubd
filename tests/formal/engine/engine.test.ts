import { Effect, Fiber, Schema } from "effect";
import { TestClock } from "effect/testing";
import { exactRule, Path } from "../../../packages/core/src";
import * as Engine from "../../../packages/core/src/Engine";
import { webAdapter } from "../../../packages/platform-web/src";
import { testEffect } from "../../contracts/effect";
import { spec, spock, trace } from "../spock";

const Action = Schema.Literals([
  "State::init",
  "State::begin",
  "State::repeat_save",
  "State::replace",
  "State::request",
  "State::finish",
  "State::cancel",
]);
const Generated = Schema.fromJsonString(
  Schema.Struct({
    traces: Schema.NonEmptyArray(
      Schema.Struct({
        events: Schema.NonEmptyArray(Schema.Struct({ action: Action })),
      }),
    ),
  }),
);

const schedules: (readonly (typeof Action.Type)[])[] = [
  [
    "State::init",
    "State::begin",
    "State::repeat_save",
    "State::request",
    "State::cancel",
    "State::request",
  ],
  [
    "State::init",
    "State::begin",
    "State::replace",
    "State::request",
    "State::finish",
    "State::request",
  ],
];
if (process.env["STUBD_FORMAL_EXTENDED"] === "1") {
  // Replay only actions. Expected states never enter the driver.
  const generated = Schema.decodeUnknownSync(Generated)(
    spock("engine", [
      "trace",
      "gen",
      spec("engine"),
      "--json",
      "--strategy",
      "random",
      "--count",
      "20",
      "--steps",
      "30",
      "--seed",
      "42",
    ]),
  );
  for (const { events } of generated.traces)
    schedules.push(events.map((event) => event.action));
}

for (const [index, schedule] of schedules.entries()) {
  testEffect(
    `engine schedule ${index + 1}`,
    TestClock.layer(),
    Effect.gen(function* () {
      const engine = yield* Engine.make;
      const run = trace("engine");
      const path = Path.make("/");
      const plan = exactRule("GET", path, {
        status: 503,
        setState: "started",
        delayMs: 50,
        next: [{ status: 204 }],
      });
      const handle = webAdapter("https://api.example", engine.resolve);
      const send = () => handle(new Request("https://api.example/"));
      let pending:
        | Fiber.Fiber<
            Effect.Success<ReturnType<typeof send>>,
            Effect.Error<ReturnType<typeof send>>
          >
        | undefined;
      for (const action of schedule) {
        let reply: number | undefined;
        switch (action) {
          case "State::init":
          case "State::repeat_save":
            yield* engine.save(plan);
            break;
          case "State::begin":
            pending = yield* Effect.forkChild(send(), {
              startImmediately: true,
            });
            break;
          case "State::replace":
            yield* engine.save(exactRule("GET", path, { status: 201 }));
            break;
          case "State::request":
            reply = (yield* send())?.status ?? 0;
            break;
          case "State::finish":
            if (!pending) return yield* Effect.die("No delayed request");
            yield* TestClock.adjust(50);
            reply = (yield* Fiber.join(pending))?.status ?? 0;
            break;
          case "State::cancel":
            if (!pending) return yield* Effect.die("No delayed request");
            yield* Fiber.interrupt(pending);
            break;
        }
        const { revision, rules } = yield* engine.inspect;
        run.observe(action, {
          changed: (yield* engine.definitions).scenario === "started",
          revision,
          status: rules[0]?.status ?? 0,
          pending: pending !== undefined && pending.pollUnsafe() === undefined,
          ...(reply === undefined ? {} : { reply }),
        });
      }
      run.check();
    }),
  );
}
