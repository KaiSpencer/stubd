import { Effect, Exit, Scope } from "effect";
import type { ResponseBody, Port, ListenerUrl } from "#model";
import { Stubd, type Registration } from "./effect.js";

export interface StubServer extends AsyncDisposable {
  readonly url: ListenerUrl;
  readonly port: Port;
  readonly get: (path: string, response: ResponseBody) => Promise<Registration>;
  readonly close: () => Promise<void>;
}
export function stub(port = 0): Promise<StubServer> {
  return Effect.runPromise(
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const release = Scope.close(scope, Exit.void);
      const close = () => Effect.runPromise(release);
      const server = yield* Stubd.make(port).pipe(
        Scope.provide(scope),
        Effect.onError(() => release),
      );
      return {
        url: server.url,
        port: server.port,
        get: (path: string, response: ResponseBody) =>
          Effect.runPromise(server.get(path, response)),
        close,
        [Symbol.asyncDispose]: close,
      };
    }),
  );
}
