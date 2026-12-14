import { Effect, type Scope } from "effect";
import { makeServer } from "@stubd/runtime";
import { platform } from "#platform";

import type {
  RequestFilter,
  CaptureOptions,
  RecordedRequest,
  History,
  Verified,
  Capturing,
  Cleared,
  Rules,
  VerificationFailed,
  HistoryIncomplete,
  WaitTimeout,
  ServerClosed,
  Registration,
  BindError,
  RuleError,
  Port,
  ListenerUrl,
  Rule,
} from "#model";
export type {
  MatchOptions,
  CaptureOptions,
  Registration,
  BindError,
  RuleError,
  StubdError,
} from "#model";

import { routes, type Routes } from "./Routes.js";
export interface Server extends Routes<Effect.Effect<Registration, RuleError>> {
  readonly requests: (
    filter?: RequestFilter,
  ) => Effect.Effect<readonly RecordedRequest[], RuleError | HistoryIncomplete>;
  readonly history: (
    filter?: RequestFilter,
  ) => Effect.Effect<History, RuleError | HistoryIncomplete>;
  readonly verify: (
    filter: RequestFilter & { readonly times: number },
  ) => Effect.Effect<
    Verified,
    RuleError | VerificationFailed | HistoryIncomplete
  >;
  readonly waitFor: (
    filter?: RequestFilter & { readonly timeoutMs?: number },
  ) => Effect.Effect<RecordedRequest, RuleError | WaitTimeout>;
  readonly capture: (
    enabled: boolean,
    options?: CaptureOptions,
  ) => Effect.Effect<Capturing, RuleError>;
  readonly clear: Effect.Effect<Cleared, ServerClosed>;
  readonly rules: Effect.Effect<Rules, ServerClosed>;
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
      Effect.map(
        ({
          port,
          url,
          route,
          use,
          requests,
          verify,
          waitFor,
          capture,
          clear,
          rules,
        }) => ({
          requests: (filter?: RequestFilter) =>
            Effect.map(requests(filter), (h) => h.requests),
          history: requests,
          verify,
          waitFor: (filter?: RequestFilter & { readonly timeoutMs?: number }) =>
            Effect.map(waitFor(filter), (o) => o.request),
          capture: (enabled: boolean, options?: CaptureOptions) =>
            capture({ ...options, enabled }),
          clear,
          rules,
          port,
          url,
          use,
          ...routes(route),
        }),
      ),
    ),
};
