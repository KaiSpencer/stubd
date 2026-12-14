import { Function, Schema as S, type Pipeable } from "effect";
import {
  HeaderValue,
  Static,
  ResponseBody,
  validResponse,
} from "./Behavior.js";

export class Description extends S.Class<Description, Pipeable.Pipeable>(
  "@stubd/Response",
)(Static) {
  constructor(fields: typeof Static.Type, options?: S.MakeOptions) {
    super(fields, options);
    Object.freeze(this.headers);
    Object.freeze(this);
  }
}

const input = ResponseBody.check(validResponse);
export const from = (options: ResponseBody) => {
  const { status = 200, headers = {}, text, json } = input.make(options);
  const body = json === undefined ? (text ?? null) : JSON.stringify(json);
  const entries = Object.entries(headers).map(
    ([k, v]) => [k.toLowerCase(), v.trim()] as const,
  );
  return new Description({
    status,
    body,
    headers: {
      ...(body === null
        ? {}
        : {
            "content-type":
              json === undefined
                ? "text/plain; charset=utf-8"
                : "application/json",
          }),
      ...Object.fromEntries(entries),
    },
  });
};
export const text = (text: string) => from({ text });
export const json = (json: S.Json) => from({ json });
export const empty = (status = 200) => from({ status });
export const status: {
  (status: number): (self: Description) => Description;
  (self: Description, status: number): Description;
} = Function.dual(
  2,
  (self: Description, status: number) => new Description({ ...self, status }),
);
export const header: {
  (name: string, value: string): (self: Description) => Description;
  (self: Description, name: string, value: string): Description;
} = Function.dual(
  3,
  (self: Description, name: string, value: string) =>
    new Description({
      ...self,
      headers: {
        ...self.headers,
        [name.toLowerCase()]: HeaderValue.make(value).trim(),
      },
    }),
);
