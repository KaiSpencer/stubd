import { Effect, type Scope } from "effect";
import { makeServer } from "@stubd/runtime";
import { platform } from "#platform";

import type {
  Registration,
  BindError,
  RuleError,
  Port,
  ListenerUrl,
  ResponseOptions,
  Method,
  Rule,
} from "#model";
export type { Registration, BindError, RuleError, StubdError } from "#model";

type Routes = {
  readonly [K in Lowercase<Method>]: (
    path: string,
    response: ResponseOptions,
  ) => Effect.Effect<Registration, RuleError>;
};
export interface Server extends Routes {
  readonly port: Port;
  readonly url: ListenerUrl;
  readonly use: (rule: Rule.Rule) => Effect.Effect<Registration, RuleError>;
}
export const Stubd: {
  readonly make: (
    port?: number,
  ) => Effect.Effect<Server, BindError, Scope.Scope>;
} = {
  make: (port = 0) =>
    makeServer(port).pipe(
      Effect.provide(platform),
      Effect.map(({ port, url, route, use }) => ({
        port,
        url,
        use,
        get: route("GET"),
        post: route("POST"),
        put: route("PUT"),
        patch: route("PATCH"),
        delete: route("DELETE"),
        head: route("HEAD"),
        options: route("OPTIONS"),
      })),
    ),
};
