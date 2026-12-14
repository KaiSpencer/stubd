import { Effect, Exit, Scope } from "effect";
import {
  ServerClosed,
  type ResponseBody,
  type Rule,
  type RuleError,
  type Port,
  type ListenerUrl,
} from "#model";
import { Stubd, type Registration } from "./effect.js";

export { Http, Rule, Response } from "#model";
export interface StubServer extends AsyncDisposable {
  readonly url: ListenerUrl;
  readonly port: Port;
  readonly use: (rule: Rule.Rule) => Promise<Registration>;
  readonly get: (path: string, response: ResponseBody) => Promise<Registration>;
  readonly close: () => Promise<void>;
}
export function stub(port = 0): Promise<StubServer> {
  return Effect.runPromise(
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const release = Scope.close(scope, Exit.void);
      // Scope.close marks the scope closed before async finalizers finish.
      // Share one Promise across close and async disposal.
      let closing: Promise<void> | undefined;
      const close = () => (closing ??= Effect.runPromise(release));
      const server = yield* Stubd.make(port).pipe(
        Scope.provide(scope),
        Effect.onError(() => release),
      );
      const run = (operation: Effect.Effect<Registration, RuleError>) =>
        closing
          ? Promise.reject(new ServerClosed())
          : Effect.runPromise(operation);
      return {
        url: server.url,
        port: server.port,
        use: (rule: Rule.Rule) => run(server.use(rule)),
        get: (path: string, response: ResponseBody) =>
          run(server.get(path, response)),
        close,
        [Symbol.asyncDispose]: close,
      };
    }),
  );
}
