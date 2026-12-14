import { test } from "bun:test";
import { Cause, Effect, Exit, type Layer, type Scope } from "effect";

export const testEffect = <A, E, R, LE>(
  name: string,
  layer: Layer.Layer<R, LE>,
  program: Effect.Effect<A, E, R | Scope.Scope>,
) =>
  test(name, async () => {
    const exit = await Effect.runPromiseExit(
      Effect.scoped(program).pipe(Effect.provide(layer)),
    );
    if (Exit.isFailure(exit))
      throw new Error(Cause.pretty(exit.cause), { cause: exit.cause });
  });
