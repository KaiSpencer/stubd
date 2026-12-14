import { Schema as S } from "effect";
export * from "./Errors.js";
export const Port = S.Int.check(
  S.isBetween({ minimum: 1, maximum: 65535 }),
).pipe(S.brand("Port"));
export type Port = typeof Port.Type;
export const RequestedPort = S.Union([S.Literal(0), Port]);
export type RequestedPort = typeof RequestedPort.Type;
// Bun fetch collapses leading slashes. Only accept paths that round-trip.
const pathPattern =
  /^(?!.*\/(?:\.|%2[eE]){1,2}(?:\/|$))\/(?!\/)[A-Za-z0-9\-._~!$&'()*+,;=:@%/]*$/;
export const Path = S.String.check(
  S.isPattern(pathPattern, {
    expected:
      "an exact URL path without dot segments or a second leading slash",
    toJsonSchema: () => [{ pattern: pathPattern.source }, true],
  }),
)
  .annotate({
    description:
      "Exact URL path starting with /. Omit query, fragment and dot segments. Percent-encode spaces and Unicode.",
  })
  .pipe(S.brand("Path"));
export type Path = typeof Path.Type;
export const SessionName = S.String.check(
  S.isPattern(/^[a-zA-Z0-9_-]{1,40}$/),
).pipe(S.brand("SessionName"));
export type SessionName = typeof SessionName.Type;
export const SocketPath = S.String.check(S.isStartingWith("/")).pipe(
  S.brand("SocketPath"),
);
export type SocketPath = typeof SocketPath.Type;
export const ListenerUrl = S.String.check(
  S.isPattern(/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}(?:\/[^?#]*)?$/),
).pipe(S.brand("ListenerUrl"));
export type ListenerUrl = typeof ListenerUrl.Type;
export const ResponseBody = S.Struct({ text: S.String });
export type ResponseBody = typeof ResponseBody.Type;
export const Get = S.Struct({
  port: RequestedPort,
  path: Path,
  ...ResponseBody.fields,
});
export const Stop = S.Struct({ port: Port });
export const Registration = S.TaggedStruct("Registered", {
  port: Port,
  url: ListenerUrl,
  action: S.Literals(["created", "updated", "unchanged"]),
});
export const Disposal = S.TaggedStruct("Disposed", {
  port: Port,
  action: S.Literals(["stopped", "absent"]),
});
export type Stop = typeof Stop.Type;
export type Get = typeof Get.Type;
export type Registration = typeof Registration.Type;
export type Disposal = typeof Disposal.Type;
