import { Config, Effect, Schema } from "effect";
import { RequestTimeout } from "@stubd/core";

const milliseconds = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: 60000 }),
);
export const timing = Config.all({
  idleMs: Config.schema(milliseconds, "STUBD_IDLE_MS").pipe(
    Config.withDefault(500),
  ),
  requestMs: Config.schema(milliseconds, "STUBD_REQUEST_MS").pipe(
    Config.withDefault(5000),
  ),
});
// A timeout cannot prove whether the daemon applied the request. Never replay it.
export const bounded =
  (duration: number) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    Effect.timeoutOrElse(self, {
      duration,
      orElse: () => new RequestTimeout(),
    });
