# stubd

```ts
// types/stubd/src/index.d.ts
// Exports: CaptureOptions, History, Http, MatchOptions, RecordedRequest, RequestFilter, Response, Rule, StubServer, stub
import { type Rule, type RequestFilter, type CaptureOptions, type RecordedRequest, type History, type Verified, type Capturing, type Cleared, type Rules, type Port, type ListenerUrl } from "../../core/src/Model.js";
import { type Registration } from "./effect.js";
export type { MatchOptions, CaptureOptions, RequestFilter, RecordedRequest, History, } from "../../core/src/Model.js";
export { Http, Rule, Response } from "../../core/src/Model.js";
import { type Routes } from "./Routes.js";
export interface StubServer extends AsyncDisposable, Routes<Promise<Registration>> {
    readonly requests: (filter?: RequestFilter) => Promise<readonly RecordedRequest[]>;
    readonly history: (filter?: RequestFilter) => Promise<History>;
    readonly verify: (filter: RequestFilter & {
        readonly times: number;
    }) => Promise<Verified>;
    readonly waitFor: (filter?: RequestFilter & {
        readonly timeoutMs?: number;
    }) => Promise<RecordedRequest>;
    readonly capture: (enabled: boolean, options?: CaptureOptions) => Promise<Capturing>;
    readonly clear: () => Promise<Cleared>;
    readonly rules: () => Promise<Rules>;
    readonly url: ListenerUrl;
    readonly port: Port;
    readonly use: (rule: Rule.Rule) => Promise<Registration>;
    readonly close: () => Promise<void>;
}
export declare function stub(port?: number): Promise<StubServer>;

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

// types/core/src/Http.d.ts
// Exports: Draft, delete, exact, get, head, headers, json, jsonExact, matching, options, patch, post, priority, put, query
import { Data, type Schema } from "effect";
import { Matcher, type Method, MatchOptions } from "./Matcher.js";
export declare class Draft extends Data.Class<{
    readonly match: Matcher;
}> {
    readonly behavior?: never;
}
export declare const exact: (method: Method) => (path: string) => Draft;
export declare const get: (path: string) => Draft;
export declare const post: (path: string) => Draft;
export declare const put: (path: string) => Draft;
export declare const patch: (path: string) => Draft;
declare const del: (path: string) => Draft;
export declare const head: (path: string) => Draft;
export declare const options: (path: string) => Draft;
export { del as delete };
export declare const matching: (options: MatchOptions) => (draft: Draft) => Readonly<Draft>;
export declare const query: (value: NonNullable<MatchOptions["query"]>) => (draft: Draft) => Readonly<Draft>;
export declare const headers: (value: NonNullable<MatchOptions["headers"]>) => (draft: Draft) => Readonly<Draft>;
export declare const json: (value: Schema.Json) => (draft: Draft) => Readonly<Draft>;
export declare const jsonExact: (value: Schema.Json) => (draft: Draft) => Readonly<Draft>;
export declare const priority: (value: number) => (draft: Draft) => Readonly<Draft>;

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

// types/core/src/Response.d.ts
// Exports: Description, empty, from, header, json, status, text
import { Schema as S } from "effect";
import { HttpResponse } from "./Behavior.js";
import { ResponseBody } from "./ResponseInput.js";
export { HttpResponse as Description };
export declare const from: (options: ResponseBody) => HttpResponse;
export declare const text: (text: string) => HttpResponse;
export declare const json: (json: S.Json) => HttpResponse;
export declare const empty: (status?: number) => HttpResponse;
export declare const status: {
    (status: number): (self: HttpResponse) => HttpResponse;
    (self: HttpResponse, status: number): HttpResponse;
};
export declare const header: {
    (name: string, value: string): (self: HttpResponse) => HttpResponse;
    (self: HttpResponse, name: string, value: string): HttpResponse;
};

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
