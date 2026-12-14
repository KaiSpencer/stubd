import { test } from "bun:test";
import { Cause, Effect, Exit, type Layer, type Scope } from "effect";

// Interrupt the fiber and await its scope before Bun advances to the next test.
export const deadline = <A, E, R>(
  program: Effect.Effect<A, E, R>,
  ms: number,
) => Effect.scoped(program).pipe(Effect.timeout(ms));

export const testEffect = <A, E, R, LE>(
  name: string,
  layer: Layer.Layer<R, LE>,
  program: Effect.Effect<A, E, R | Scope.Scope>,
  timeout = 5000,
) =>
  test(
    name,
    async () => {
      const exit = await Effect.runPromiseExit(
        deadline(Effect.scoped(program).pipe(Effect.provide(layer)), timeout),
      );
      if (Exit.isFailure(exit))
        throw new Error(Cause.pretty(exit.cause), { cause: exit.cause });
    },
    timeout + 10000,
  );
