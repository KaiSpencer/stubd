import { Effect, type Scope } from "effect";
import { makeServer } from "@stubd/runtime";
import { platform } from "#platform";

import type {
  Registration,
  InvalidTarget,
  ListenFailed,
  PortInUse,
  ServerClosed,
  Port,
} from "#model";
export type { Registration } from "#model";

export type BindError = InvalidTarget | ListenFailed | PortInUse;
export type RuleError = InvalidTarget | ServerClosed;
export type StubdError = BindError | RuleError;
export interface Server {
  readonly port: Port;
  readonly url: string;
  readonly get: (
    path: string,
    response: { readonly text: string },
  ) => Effect.Effect<Registration, RuleError>;
}
export const Stubd: {
  readonly make: (
    port?: number,
  ) => Effect.Effect<Server, BindError, Scope.Scope>;
} = {
  make: (port = 0) => makeServer(port).pipe(Effect.provide(platform)),
};
