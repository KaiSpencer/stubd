import { Schema as S } from "effect";

export class InvalidTarget extends S.TaggedError<InvalidTarget>()(
  "InvalidTarget",
  {
    code: S.tag("INVALID_TARGET"),
  },
) {
  override get message() {
    return "Expected a valid port and exact HTTP path.";
  }
  get suggestion() {
    return "Use :2222/hello or :0/hello for get and :2222 for stop.";
  }
}
export class PortInUse extends S.TaggedError<PortInUse>()("PortInUse", {
  code: S.tag("PORT_IN_USE"),
  port: S.Int,
}) {
  override get message() {
    return `Port ${this.port} is in use.`;
  }
  get suggestion() {
    return "Use port 0 or a different port.";
  }
}
export class ListenFailed extends S.TaggedError<ListenFailed>()(
  "ListenFailed",
  {
    code: S.tag("LISTEN_FAILED"),
    port: S.Int,
  },
) {
  override get message() {
    return `Cannot listen on port ${this.port}.`;
  }
  get suggestion() {
    return "Check permissions or use port 0.";
  }
}
export class SessionUnavailable extends S.TaggedError<SessionUnavailable>()(
  "SessionUnavailable",
  {
    code: S.tag("SESSION_UNAVAILABLE"),
  },
) {
  override get message() {
    return "Cannot reach the local daemon.";
  }
  get suggestion() {
    return "Check the session name and local socket permissions.";
  }
}
export class ServerClosed extends S.TaggedError<ServerClosed>()(
  "ServerClosed",
  {
    code: S.tag("SERVER_CLOSED"),
  },
) {
  override get message() {
    return "This server has closed.";
  }
  get suggestion() {
    return "Create a new server.";
  }
}
export const Failure = S.Union([
  InvalidTarget,
  PortInUse,
  ListenFailed,
  SessionUnavailable,
  ServerClosed,
]);
export type Failure = typeof Failure.Type;
export const Port = S.Int.check(
  S.isBetween({ minimum: 1, maximum: 65535 }),
).pipe(S.brand("Port"));
export type Port = typeof Port.Type;
export const RequestedPort = S.Union([S.Literal(0), Port]);
export const Path = S.String.check(
  S.isPattern(/^\/[A-Za-z0-9\-._~!$&'()*+,;=:@%/]*$/),
  S.isPattern(/^(?!.*\/(?:\.|%2[eE]){1,2}(?:\/|$))/),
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
export const Get = S.Struct({
  port: RequestedPort,
  path: Path,
  text: S.String,
});
export const Stop = S.Struct({ port: Port });
export const Registration = S.TaggedStruct("Registered", {
  port: Port,
  url: S.String,
  action: S.Literals(["created", "updated", "unchanged"]),
});
export const Disposal = S.TaggedStruct("Disposed", {
  port: Port,
  action: S.Literals(["stopped", "absent"]),
});
export type Get = typeof Get.Type;
export type Registration = typeof Registration.Type;
export type Disposal = typeof Disposal.Type;
