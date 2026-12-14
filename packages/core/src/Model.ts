import * as Http from "./Http.js";
import * as Response from "./Response.js";
import * as Rule from "./Rule.js";
import { Schema as S } from "effect";
import { Change, ResponseBody, Path } from "./RuleData.js";
export * from "./RuleData.js";
export * from "./Errors.js";
export const Port = S.Int.check(
  S.isBetween({ minimum: 1, maximum: 65535 }),
).pipe(S.brand("Port"));
export type Port = typeof Port.Type;
export const RequestedPort = S.Union([S.Literal(0), Port]);
export type RequestedPort = typeof RequestedPort.Type;
export const SessionName = S.String.check(
  S.isPattern(/^[a-zA-Z0-9_-]{1,40}$/),
).pipe(S.brand("SessionName"));
export type SessionName = typeof SessionName.Type;
export const SocketPath = S.String.check(S.isStartingWith("/")).pipe(
  S.brand("SocketPath"),
);
export type SocketPath = typeof SocketPath.Type;
export const ListenerUrl = S.TemplateLiteral([
  "http://127.0.0.1:",
  Port,
  S.Union([Path, S.Literal("")]),
])
  .check(S.isPattern(/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}(?:\/[^?#]*)?$/))
  .pipe(S.brand("ListenerUrl"));
export type ListenerUrl = typeof ListenerUrl.Type;
export const Get = S.Struct({
  port: RequestedPort,
  path: Path,
  ...ResponseBody.fields,
});
export const Stop = S.Struct({ port: Port });
export const Registration = S.TaggedStruct("Registered", {
  port: Port,
  url: ListenerUrl,
  action: Change,
});
export const Disposal = S.TaggedStruct("Disposed", {
  port: Port,
  action: S.Literals(["stopped", "absent"]),
});
export type Stop = typeof Stop.Type;
export type Get = typeof Get.Type;
export type Registration = typeof Registration.Type;
export type Disposal = typeof Disposal.Type;

export { Http, Response, Rule };
export const exactGet = (path: Path, text: string) =>
  Rule.respond(Http.get(path), Response.text(text));
