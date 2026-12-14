import { Effect, type Scope } from "effect";
import { makeServer } from "@stubd/runtime";
import { platform } from "#platform";

import type {
  Registration,
  BindError,
  RuleError,
  Port,
  ListenerUrl,
  Rule,
} from "#model";
export type { Registration, BindError, RuleError, StubdError } from "#model";

import { routes, type Routes } from "./Routes.js";
export interface Server extends Routes<Effect.Effect<Registration, RuleError>> {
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
        ...routes(route),
      })),
    ),
};
