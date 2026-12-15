import { Function, Schema as S } from "effect";
import { Body, HttpResponse, HeaderName } from "./Behavior.js";
import { ResponseBody, validResponse } from "./ResponseInput.js";
export { HttpResponse as Description };
const input = ResponseBody.check(validResponse);
export const from = (options: ResponseBody) => {
  const {
    delayMs,
    stream,
    fault,
    setState,
    text,
    json,
    status = 200,
    headers = {},
  } = input.make(options);
  const body =
    json !== undefined
      ? Body.cases.Json.make({ value: json })
      : text !== undefined
        ? Body.cases.Text.make({ text })
        : Body.cases.Empty.make({});
  return new HttpResponse({
    status,
    headers,
    body,
    ...(stream ? { stream } : {}),
    ...(fault ? { fault } : {}),
    ...(setState ? { setState } : {}),
    ...(delayMs === undefined ? {} : { delayMs }),
  });
};
export const text = (text: string) => from({ text });
export const json = (json: S.Json) => from({ json });
export const empty = (status = 200) => from({ status });
export const status: {
  (status: number): (self: HttpResponse) => HttpResponse;
  (self: HttpResponse, status: number): HttpResponse;
} = Function.dual(
  2,
  (self: HttpResponse, status: number) => new HttpResponse({ ...self, status }),
);
export const header: {
  (name: string, value: string): (self: HttpResponse) => HttpResponse;
  (self: HttpResponse, name: string, value: string): HttpResponse;
} = Function.dual(
  3,
  (self: HttpResponse, name: string, value: string) =>
    new HttpResponse({
      ...self,
      headers: {
        ...self.headers,
        [HeaderName.make(name).toLowerCase()]: value,
      },
    }),
);
