import { Schema as S } from "effect";

export const Issue = S.Struct({ path: S.Array(S.String), message: S.String });
export class InvalidTarget extends S.TaggedError<InvalidTarget>()(
  "InvalidTarget",
  {
    code: S.tag("INVALID_TARGET"),
    issues: S.Array(Issue),
  },
) {
  override get message() {
    return "Invalid listener, HTTP route or response.";
  }
  get suggestion() {
    return "Check the field issues and run stubd describe for valid inputs.";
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
export class RequestTimeout extends S.TaggedError<RequestTimeout>()(
  "RequestTimeout",
  { code: S.tag("REQUEST_TIMEOUT") },
) {
  override get message() {
    return "The daemon did not reply in time. The outcome is unknown.";
  }
  get suggestion() {
    return "Check the session before retrying. Repeating a port-zero request may allocate a second listener.";
  }
}
export class OutcomeUnknown extends S.TaggedError<OutcomeUnknown>()(
  "OutcomeUnknown",
  {
    code: S.tag("OUTCOME_UNKNOWN"),
  },
) {
  override get message() {
    return "The daemon reply was lost or invalid. The outcome is unknown.";
  }
  get suggestion() {
    return "Check the session before retrying. Repeating a port-zero request may allocate a second listener.";
  }
}

export const StubdError = S.Union([
  InvalidTarget,
  PortInUse,
  ListenFailed,
  ServerClosed,
]);
export type StubdError = typeof StubdError.Type;
export const TransportFailure = S.Union([
  SessionUnavailable,
  RequestTimeout,
  OutcomeUnknown,
]);
export type TransportFailure = typeof TransportFailure.Type;
export const Failure = S.Union([StubdError, TransportFailure]);
export type Failure = typeof Failure.Type;
export type BindError = InvalidTarget | ListenFailed | PortInUse;
export type RuleError = InvalidTarget | ServerClosed;
