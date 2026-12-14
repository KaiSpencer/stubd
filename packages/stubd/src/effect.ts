import { Effect, type Scope } from "effect";
import { makeServer } from "@stubd/runtime";
import { platform } from "#platform";

import type {
  Registration,
  BindError,
  RuleError,
  Port,
  ListenerUrl,
  ResponseBody,
  Rule,
} from "#model";
export type { Registration, BindError, RuleError, StubdError } from "#model";

export interface Server {
  readonly port: Port;
  readonly url: ListenerUrl;
  readonly use: (rule: Rule.Rule) => Effect.Effect<Registration, RuleError>;
  readonly get: (
    path: string,
    response: ResponseBody,
  ) => Effect.Effect<Registration, RuleError>;
}
export const Stubd: {
  readonly make: (
    port?: number,
  ) => Effect.Effect<Server, BindError, Scope.Scope>;
} = {
  make: (port = 0) =>
    makeServer(port).pipe(
      Effect.provide(platform),
      Effect.map(({ port, url, get, use }) => ({ port, url, get, use })),
    ),
};
