import { Effect, Exit, Scope } from "effect";
import {
  ServerClosed,
  type RunReport,
  type Explanation,
  type Rule,
  type ApplyOptions,
  type Applied,
  type Removed,
  type Reset,
  type ResetInput,
  type RemoveInput,
  type FixtureData,
  type ServerOptions,
  type RequestFilter,
  type CaptureOptions,
  type RecordedRequest,
  type History,
  type Verified,
  type Capturing,
  type Cleared,
  type Rules,
  type Port,
  type ListenerUrl,
} from "#model";
import { Stubd, type Registration } from "./effect.js";

export type {
  MatchOptions,
  CaptureOptions,
  RequestFilter,
  RecordedRequest,
  History,
} from "#model";
export { Fixture, Http, Rule, Response } from "#model";
import { routes, type Routes } from "./Routes.js";
export interface StubServer
  extends AsyncDisposable, Routes<Promise<Registration>> {
  readonly explain: (filter?: RequestFilter) => Promise<Explanation>;
  readonly check: (strict?: boolean) => Promise<RunReport>;
  readonly requests: (
    filter?: RequestFilter,
  ) => Promise<readonly RecordedRequest[]>;
  readonly history: (filter?: RequestFilter) => Promise<History>;
  readonly verify: (
    filter: RequestFilter & { readonly times: number },
  ) => Promise<Verified>;
  readonly waitFor: (
    filter?: RequestFilter & { readonly timeoutMs?: number },
  ) => Promise<RecordedRequest>;
  readonly capture: (
    enabled: boolean,
    options?: CaptureOptions,
  ) => Promise<Capturing>;
  readonly apply: (
    fixture: unknown,
    options?: ApplyOptions,
  ) => Promise<Applied>;
  readonly reset: (selector?: ResetInput) => Promise<Reset>;
  readonly remove: (selector: RemoveInput) => Promise<Removed>;
  readonly export: () => Promise<FixtureData>;
  readonly clear: () => Promise<Cleared>;
  readonly rules: () => Promise<Rules>;
  readonly url: ListenerUrl;
  readonly port: Port;
  readonly use: (rule: Rule.Rule) => Promise<Registration>;
  readonly close: () => Promise<void>;
}
export function stub(port: ServerOptions = 0): Promise<StubServer> {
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
      const run = <A, E>(operation: Effect.Effect<A, E>) =>
        closing
          ? Promise.reject(new ServerClosed())
          : Effect.runPromise(operation);
      return {
        url: server.url,
        explain: (filter?: RequestFilter) => run(server.explain(filter)),
        check: (strict?: boolean) => run(server.check(strict)),
        requests: (filter?: RequestFilter) => run(server.requests(filter)),
        history: (filter?: RequestFilter) => run(server.history(filter)),
        verify: (filter: RequestFilter & { readonly times: number }) =>
          run(server.verify(filter)),
        waitFor: (filter?: RequestFilter & { readonly timeoutMs?: number }) =>
          run(server.waitFor(filter)),
        capture: (enabled: boolean, options?: CaptureOptions) =>
          run(server.capture(enabled, options)),
        apply: (fixture: unknown, options?: ApplyOptions) =>
          run(server.apply(fixture, options)),
        reset: (selector?: ResetInput) => run(server.reset(selector)),
        remove: (selector: RemoveInput) => run(server.remove(selector)),
        export: () => run(server.export),
        clear: () => run(server.clear),
        rules: () => run(server.rules),
        port: server.port,
        use: (rule: Rule.Rule) => run(server.use(rule)),
        ...routes(
          (_method, verb) => (path, response, match) =>
            run(server[verb](path, response, match)),
        ),
        close,
        [Symbol.asyncDispose]: close,
      };
    }),
  );
}
