# stubd/effect

```ts
// types/stubd/src/effect.d.ts
// Exports: BindError, CaptureOptions, MatchOptions, Registration, RuleError, Server, Stubd, StubdError
import { Effect, type Scope } from "effect";
import type { RequestFilter, CaptureOptions, RecordedRequest, History, Verified, Capturing, Cleared, Rules, VerificationFailed, HistoryIncomplete, WaitTimeout, ServerClosed, Registration, BindError, RuleError, Port, ListenerUrl, Rule } from "../../core/src/Model.js";
export type { MatchOptions, CaptureOptions, Registration, BindError, RuleError, StubdError, } from "../../core/src/Model.js";
import { type Routes } from "./Routes.js";
export interface Server extends Routes<Effect.Effect<Registration, RuleError>> {
    readonly requests: (filter?: RequestFilter) => Effect.Effect<readonly RecordedRequest[], RuleError | HistoryIncomplete>;
    readonly history: (filter?: RequestFilter) => Effect.Effect<History, RuleError | HistoryIncomplete>;
    readonly verify: (filter: RequestFilter & {
        readonly times: number;
    }) => Effect.Effect<Verified, RuleError | VerificationFailed | HistoryIncomplete>;
    readonly waitFor: (filter?: RequestFilter & {
        readonly timeoutMs?: number;
    }) => Effect.Effect<RecordedRequest, RuleError | WaitTimeout>;
    readonly capture: (enabled: boolean, options?: CaptureOptions) => Effect.Effect<Capturing, RuleError>;
    readonly clear: Effect.Effect<Cleared, ServerClosed>;
    readonly rules: Effect.Effect<Rules, ServerClosed>;
    readonly port: Port;
    readonly url: ListenerUrl;
    readonly use: (rule: Rule.Rule) => Effect.Effect<Registration, RuleError>;
}
export declare const Stubd: {
    readonly make: (port?: number) => Effect.Effect<Server, BindError, Scope.Scope>;
};

// types/core/src/Behavior.d.ts
import { Schema as S, type Pipeable } from "effect";
declare const fields: S.Struct<{
    readonly delayMs: S.optionalKey<S.Int>;
    readonly status: S.Int;
    readonly headers: S.$Record<S.String, S.String>;
    readonly body: S.TaggedUnion<{
        readonly Empty: S.TaggedStruct<"Empty", {}>;
        readonly Json: S.TaggedStruct<"Json", {
            readonly value: S.Codec<S.Json, S.Json, never, never>;
        }>;
        readonly Text: S.TaggedStruct<"Text", {
            readonly text: S.String;
        }>;
    }>;
}>;
declare const HttpResponse_base: S.Class<HttpResponse, S.Struct<{
    readonly delayMs: S.optionalKey<S.Int>;
    readonly status: S.Int;
    readonly headers: S.$Record<S.String, S.String>;
    readonly body: S.TaggedUnion<{
        readonly Empty: S.TaggedStruct<"Empty", {}>;
        readonly Json: S.TaggedStruct<"Json", {
            readonly value: S.Codec<S.Json, S.Json, never, never>;
        }>;
        readonly Text: S.TaggedStruct<"Text", {
            readonly text: S.String;
        }>;
    }>;
}>, Pipeable.Pipeable>;
export declare class HttpResponse extends HttpResponse_base {
    #private;
    constructor(input: typeof fields.Type, options?: S.MakeOptions);
    get content(): string | null;
}

// types/core/src/Errors.d.ts
import { Schema as S } from "effect";
declare const InvalidTarget_base: S.Class<InvalidTarget, S.TaggedStruct<"InvalidTarget", {
    readonly code: S.tag<"INVALID_TARGET">;
    readonly issues: S.$Array<S.Struct<{
        readonly code: S.Literals<readonly ["INVALID_FIELD", "INVALID_STATUS", "INVALID_JSON", "INVALID_HEADER", "RESERVED_HEADER", "BODY_NOT_ALLOWED", "CONFLICTING_BODY_TYPES", "MISSING_RESPONSE"]>;
        readonly path: S.$Array<S.String>;
        readonly message: S.String;
        readonly suggestion: S.String;
    }>>;
}>, import("effect/Cause").YieldableError>;
export declare class InvalidTarget extends InvalidTarget_base {
    get message(): string;
    get suggestion(): string;
}
declare const PortInUse_base: S.Class<PortInUse, S.TaggedStruct<"PortInUse", {
    readonly code: S.tag<"PORT_IN_USE">;
    readonly port: S.Int;
}>, import("effect/Cause").YieldableError>;
export declare class PortInUse extends PortInUse_base {
    get message(): string;
    get suggestion(): string;
}
declare const ListenFailed_base: S.Class<ListenFailed, S.TaggedStruct<"ListenFailed", {
    readonly code: S.tag<"LISTEN_FAILED">;
    readonly port: S.Int;
}>, import("effect/Cause").YieldableError>;
export declare class ListenFailed extends ListenFailed_base {
    get message(): string;
    get suggestion(): string;
}
declare const ServerClosed_base: S.Class<ServerClosed, S.TaggedStruct<"ServerClosed", {
    readonly code: S.tag<"SERVER_CLOSED">;
}>, import("effect/Cause").YieldableError>;
export declare class ServerClosed extends ServerClosed_base {
    get message(): string;
    get suggestion(): string;
}
declare const VerificationFailed_base: S.Class<VerificationFailed, S.TaggedStruct<"VerificationFailed", {
    readonly code: S.tag<"VERIFICATION_FAILED">;
    readonly expected: S.Int;
    readonly actual: S.Int;
}>, import("effect/Cause").YieldableError>;
export declare class VerificationFailed extends VerificationFailed_base {
    get message(): string;
    get suggestion(): string;
}
declare const HistoryIncomplete_base: S.Class<HistoryIncomplete, S.TaggedStruct<"HistoryIncomplete", {
    readonly code: S.tag<"HISTORY_INCOMPLETE">;
    readonly dropped: S.Int;
}>, import("effect/Cause").YieldableError>;
export declare class HistoryIncomplete extends HistoryIncomplete_base {
    get message(): string;
    get suggestion(): "Clear history before repeating the test." | "Enable the required capture options and clear history before repeating the test, or verify by rule ID.";
}
declare const WaitTimeout_base: S.Class<WaitTimeout, S.TaggedStruct<"WaitTimeout", {
    readonly code: S.tag<"WAIT_TIMEOUT">;
    readonly timeoutMs: S.Int;
}>, import("effect/Cause").YieldableError>;
export declare class WaitTimeout extends WaitTimeout_base {
    get message(): string;
    get suggestion(): string;
}
export declare const StubdError: S.Union<readonly [typeof InvalidTarget, typeof PortInUse, typeof ListenFailed, typeof ServerClosed, typeof VerificationFailed, typeof HistoryIncomplete, typeof WaitTimeout]>;
export type StubdError = typeof StubdError.Type;
export type BindError = InvalidTarget | ListenFailed | PortInUse;
export type RuleError = InvalidTarget | ServerClosed;

// types/core/src/Http.d.ts
import { Data, type Schema } from "effect";
import { Matcher, type Method, MatchOptions } from "./Matcher.js";
export declare class Draft extends Data.Class<{
    readonly match: Matcher;
}> {
    readonly behavior?: never;
}

// types/core/src/Matcher.d.ts
import { Schema as S } from "effect";
export declare const Method: S.Literals<readonly ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]>;
export type Method = typeof Method.Type;
export declare const MatchOptions: S.Struct<{
    readonly query: S.optionalKey<S.$Record<S.String, S.Union<readonly [S.String, S.$Array<S.String>]>>>;
    readonly headers: S.optionalKey<S.$Record<S.String, S.String>>;
    readonly json: S.optionalKey<S.Codec<S.Json, S.Json, never, never>>;
    readonly jsonExact: S.optionalKey<S.Codec<S.Json, S.Json, never, never>>;
    readonly priority: S.optionalKey<S.Int>;
}>;
export type MatchOptions = typeof MatchOptions.Type;
export declare const Matcher: S.TaggedUnion<{
    readonly Exact: S.TaggedStruct<"Exact", {
        readonly method: S.Literals<readonly ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]>;
        readonly path: S.brand<S.String, "Path">;
        readonly options: S.optionalKey<S.Struct<{
            readonly query: S.optionalKey<S.$Record<S.String, S.Union<readonly [S.String, S.$Array<S.String>]>>>;
            readonly headers: S.optionalKey<S.$Record<S.String, S.String>>;
            readonly json: S.optionalKey<S.Codec<S.Json, S.Json, never, never>>;
            readonly jsonExact: S.optionalKey<S.Codec<S.Json, S.Json, never, never>>;
            readonly priority: S.optionalKey<S.Int>;
        }>>;
    }>;
}>;
export type Matcher = typeof Matcher.Type;

// types/core/src/Model.d.ts
import { Schema as S } from "effect";
export declare const Port: S.brand<S.Int, "Port">;
export type Port = typeof Port.Type;
export declare const ListenerUrl: S.brand<S.TemplateLiteral<readonly ["http://127.0.0.1:", S.brand<S.Int, "Port">, S.Union<readonly [S.brand<S.String, "Path">, S.Literal<"">]>]>, "ListenerUrl">;
export type ListenerUrl = typeof ListenerUrl.Type;
export declare const Registration: S.TaggedStruct<"Registered", {
    readonly port: S.brand<S.Int, "Port">;
    readonly url: S.brand<S.TemplateLiteral<readonly ["http://127.0.0.1:", S.brand<S.Int, "Port">, S.Union<readonly [S.brand<S.String, "Path">, S.Literal<"">]>]>, "ListenerUrl">;
    readonly action: S.Literals<readonly ["created", "updated", "unchanged"]>;
    readonly ruleId: S.String;
}>;
export type Registration = typeof Registration.Type;
export declare const Filter: S.Struct<{
    readonly query: S.optionalKey<S.$Record<S.String, S.Union<readonly [S.String, S.$Array<S.String>]>>>;
    readonly headers: S.optionalKey<S.$Record<S.String, S.String>>;
    readonly json: S.optionalKey<S.Codec<S.Json, S.Json, never, never>>;
    readonly jsonExact: S.optionalKey<S.Codec<S.Json, S.Json, never, never>>;
    readonly method: S.optionalKey<S.Literals<readonly ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]>>;
    readonly path: S.optionalKey<S.brand<S.String, "Path">>;
    readonly matched: S.optionalKey<S.Boolean>;
    readonly ruleId: S.optionalKey<S.String>;
    readonly explain: S.optionalKey<S.Boolean>;
}>;
export type RequestFilter = Omit<typeof Filter.Type, "path"> & {
    readonly path?: string;
};
export declare const Capture: S.Struct<{
    readonly enabled: S.Boolean;
    readonly query: S.optionalKey<S.Boolean>;
    readonly headers: S.optionalKey<S.$Array<S.String>>;
}>;
export type CaptureOptions = Omit<typeof Capture.Type, "enabled">;
export declare const RecordedRequest: S.Struct<{
    readonly id: S.Int;
    readonly timestamp: S.Int;
    readonly method: S.String;
    readonly path: S.String;
    readonly matched: S.Boolean;
    readonly status: S.Int;
    readonly headers: S.$Record<S.String, S.String>;
    readonly headersTruncated: S.Boolean;
    readonly ruleId: S.optionalKey<S.String>;
    readonly explanations: S.optionalKey<S.$Array<S.String>>;
    readonly query: S.optionalKey<S.$Array<S.Tuple<readonly [S.String, S.String]>>>;
    readonly redacted: S.optionalKey<S.$Array<S.String>>;
    readonly validJson: S.optionalKey<S.Boolean>;
    readonly capture: S.Literals<readonly ["off", "captured", "too-large", "unavailable"]>;
    readonly body: S.optionalKey<S.Codec<S.Json, S.Json, never, never>>;
}>;
export type RecordedRequest = typeof RecordedRequest.Type;
export declare const History: S.TaggedStruct<"History", {
    readonly requests: S.$Array<S.Struct<{
        readonly id: S.Int;
        readonly timestamp: S.Int;
        readonly method: S.String;
        readonly path: S.String;
        readonly matched: S.Boolean;
        readonly status: S.Int;
        readonly headers: S.$Record<S.String, S.String>;
        readonly headersTruncated: S.Boolean;
        readonly ruleId: S.optionalKey<S.String>;
        readonly explanations: S.optionalKey<S.$Array<S.String>>;
        readonly query: S.optionalKey<S.$Array<S.Tuple<readonly [S.String, S.String]>>>;
        readonly redacted: S.optionalKey<S.$Array<S.String>>;
        readonly validJson: S.optionalKey<S.Boolean>;
        readonly capture: S.Literals<readonly ["off", "captured", "too-large", "unavailable"]>;
        readonly body: S.optionalKey<S.Codec<S.Json, S.Json, never, never>>;
    }>>;
    readonly dropped: S.Int;
    readonly capturing: S.Boolean;
}>;
export declare const Verified: S.TaggedStruct<"Verified", {
    readonly count: S.Int;
}>;
export declare const Cleared: S.TaggedStruct<"Cleared", {
    readonly count: S.Int;
}>;
export declare const Capturing: S.TaggedStruct<"Capturing", {
    readonly enabled: S.Boolean;
    readonly query: S.optionalKey<S.Boolean>;
    readonly headers: S.optionalKey<S.$Array<S.String>>;
}>;
export declare const Rules: S.TaggedStruct<"Rules", {
    readonly rules: S.$Array<S.Struct<{
        readonly method: S.Literals<readonly ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]>;
        readonly path: S.brand<S.String, "Path">;
        readonly status: S.Int;
        readonly ruleId: S.String;
        readonly priority: S.Int;
        readonly conditions: S.$Array<S.String>;
    }>>;
}>;
export type History = typeof History.Type;
export type Rules = typeof Rules.Type;
export type Verified = typeof Verified.Type;
export type Cleared = typeof Cleared.Type;
export type Capturing = typeof Capturing.Type;

// types/core/src/ResponseInput.d.ts
import { Schema as S } from "effect";
export declare const ResponseBody: S.Struct<{
    readonly delayMs: S.optionalKey<S.Int>;
    readonly text: S.optionalKey<S.String>;
    readonly json: S.optionalKey<S.Codec<S.Json, S.Json, never, never>>;
    readonly status: S.optionalKey<S.Int>;
    readonly headers: S.optionalKey<S.$Record<S.String, S.String>>;
}>;
export type ResponseBody = typeof ResponseBody.Type;
type Step = ResponseBody & ({
    readonly text: string;
    readonly json?: never;
} | {
    readonly json: S.Json;
    readonly text?: never;
} | {
    readonly status: number;
    readonly text?: never;
    readonly json?: never;
});
export type ResponseOptions = Step & {
    readonly next?: readonly [Step, ...Step[]];
};

// types/core/src/Rule.d.ts
// Exports: Encoded, Rule, decode, encode, respond
import { type Pipeable, Schema as S } from "effect";
import type { Draft } from "./Http.js";
import type { HttpResponse } from "./Behavior.js";
import { RuleData as Wire } from "./RuleData.js";
declare const Rule_base: S.Class<Rule, S.Struct<{
    readonly match: S.TaggedUnion<{
        readonly Exact: S.TaggedStruct<"Exact", {
            readonly method: S.Literals<readonly ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]>;
            readonly path: S.brand<S.String, "Path">;
            readonly options: S.optionalKey<S.Struct<{
                readonly query: S.optionalKey<S.$Record<S.String, S.Union<readonly [S.String, S.$Array<S.String>]>>>;
                readonly headers: S.optionalKey<S.$Record<S.String, S.String>>;
                readonly json: S.optionalKey<S.Codec<S.Json, S.Json, never, never>>;
                readonly jsonExact: S.optionalKey<S.Codec<S.Json, S.Json, never, never>>;
                readonly priority: S.optionalKey<S.Int>;
            }>>;
        }>;
    }>;
    readonly behavior: S.TaggedUnion<{
        readonly Sequence: S.TaggedStruct<"Sequence", {
            readonly response: typeof HttpResponse;
            readonly next: S.NonEmptyArray<typeof HttpResponse>;
        }>;
        readonly Static: S.TaggedStruct<"Static", {
            readonly response: typeof HttpResponse;
        }>;
    }>;
}>, Pipeable.Pipeable>;
export declare class Rule extends Rule_base {
    constructor(fields: Wire, options?: S.MakeOptions);
}
export declare const respond: {
    (response: HttpResponse): (draft: Draft) => Rule;
    (draft: Draft, response: HttpResponse): Rule;
};
export type Encoded = typeof Wire.Encoded;
export declare const encode: (rule: Rule) => Encoded;
export declare const decode: (input: unknown) => Rule;
export {};

// types/core/src/RuleData.d.ts
import { Schema as S } from "effect";
export declare const RuleData: S.Struct<{
    readonly match: S.TaggedUnion<{
        readonly Exact: S.TaggedStruct<"Exact", {
            readonly method: S.Literals<readonly ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]>;
            readonly path: S.brand<S.String, "Path">;
            readonly options: S.optionalKey<S.Struct<{
                readonly query: S.optionalKey<S.$Record<S.String, S.Union<readonly [S.String, S.$Array<S.String>]>>>;
                readonly headers: S.optionalKey<S.$Record<S.String, S.String>>;
                readonly json: S.optionalKey<S.Codec<S.Json, S.Json, never, never>>;
                readonly jsonExact: S.optionalKey<S.Codec<S.Json, S.Json, never, never>>;
                readonly priority: S.optionalKey<S.Int>;
            }>>;
        }>;
    }>;
    readonly behavior: S.TaggedUnion<{
        readonly Sequence: S.TaggedStruct<"Sequence", {
            readonly response: typeof import("./Behavior.js").HttpResponse;
            readonly next: S.NonEmptyArray<typeof import("./Behavior.js").HttpResponse>;
        }>;
        readonly Static: S.TaggedStruct<"Static", {
            readonly response: typeof import("./Behavior.js").HttpResponse;
        }>;
    }>;
}>;
export type RuleData = typeof RuleData.Type;

// types/stubd/src/Routes.d.ts
import { type Method, type MatchOptions, type ResponseOptions } from "../../core/src/Model.js";
type Verb = Lowercase<Method>;
export type Routes<A> = Readonly<Record<Verb, (path: string, response: ResponseOptions, match?: MatchOptions) => A>>;
```
