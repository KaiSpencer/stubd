import {
  explainHistory,
  type Explanation,
  Initial,
  strict,
  invalid,
} from "#model";
import { Effect, Schema, type Scope } from "effect";
import { makeServer } from "@stubd/runtime";
import { platform } from "#platform";

import type {
  RunReport,
  ApplyOptions,
  Applied,
  Removed,
  Reset,
  ResetInput,
  RemoveInput,
  FixtureData,
  ServerOptions,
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
  readonly explain: (
    filter?: RequestFilter,
  ) => Effect.Effect<Explanation, RuleError | HistoryIncomplete>;
  readonly check: (strict?: boolean) => Effect.Effect<RunReport, ServerClosed>;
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
  readonly apply: (
    fixture: unknown,
    options?: ApplyOptions,
  ) => Effect.Effect<Applied, RuleError>;
  readonly reset: (selector?: ResetInput) => Effect.Effect<Reset, RuleError>;
  readonly remove: (selector: RemoveInput) => Effect.Effect<Removed, RuleError>;
  readonly export: Effect.Effect<FixtureData, RuleError>;
  readonly clear: Effect.Effect<Cleared, ServerClosed>;
  readonly rules: Effect.Effect<Rules, ServerClosed>;
  readonly port: Port;
  readonly url: ListenerUrl;
  readonly use: (rule: Rule.Rule) => Effect.Effect<Registration, RuleError>;
}
export const Stubd: {
  readonly make: (
    port?: ServerOptions,
  ) => Effect.Effect<Server, BindError, Scope.Scope>;
} = {
  make: (port = 0) =>
    Schema.decodeUnknownEffect(Initial)(port, strict).pipe(
      Effect.mapError(invalid),
      Effect.flatMap((o) =>
        typeof o === "number" ? makeServer(o) : makeServer(o.port, o.fixture),
      ),
      Effect.provide(platform),
      Effect.map(
        ({
          port,
          url,
          apply,
          remove,
          reset,
          export: dump,
          route,
          use,
          check,
          requests,
          verify,
          waitFor,
          capture,
          clear,
          rules,
        }) => ({
          check,
          explain: (filter?: RequestFilter) =>
            Effect.map(requests({ ...filter, explain: true }), explainHistory),
          requests: (filter?: RequestFilter) =>
            Effect.map(requests(filter), (h) => h.requests),
          apply,
          remove,
          reset,
          export: dump,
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
