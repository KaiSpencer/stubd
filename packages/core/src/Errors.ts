import { Schema as S } from "effect";

export const IssueCode = S.Literals([
  "INVALID_FIELD",
  "INVALID_STATUS",
  "INVALID_JSON",
  "INVALID_HEADER",
  "RESERVED_HEADER",
  "BODY_NOT_ALLOWED",
  "CONFLICTING_BODY_TYPES",
  "MISSING_RESPONSE",
]);
export type IssueCode = typeof IssueCode.Type;
export const Issue = S.Struct({
  code: IssueCode,
  path: S.Array(S.String),
  message: S.String,
  suggestion: S.String,
});
const guidance: Record<IssueCode, readonly [string, string]> = {
  INVALID_FIELD: ["Invalid field.", "Check the input against stubd describe."],
  INVALID_STATUS: ["Invalid HTTP status.", "Use an integer from 200 to 599."],
  INVALID_JSON: ["Invalid JSON.", "Supply a valid JSON value."],
  INVALID_HEADER: [
    "Invalid header.",
    "Use distinct HTTP names, single-line ASCII values and a nonempty Content-Type.",
  ],
  RESERVED_HEADER: [
    "This header is managed by the transport or unsupported.",
    "Remove the encoding, framing or connection header.",
  ],
  BODY_NOT_ALLOWED: [
    "HEAD and HTTP 204, 205 and 304 require an empty response.",
    "Remove the body or change the method or status.",
  ],
  CONFLICTING_BODY_TYPES: [
    "A response cannot contain both text and JSON.",
    "Supply either text or json.",
  ],
  MISSING_RESPONSE: [
    "Missing response.",
    "Supply text, json or a status for an empty response.",
  ],
};
export const fieldIssue = (
  code: IssueCode,
  path: readonly string[],
  detail?: string,
) => {
  const [message, suggestion] = guidance[code];
  return Issue.make({ code, path, message: detail ?? message, suggestion });
};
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
export const invalidField = (code: IssueCode, field: string) =>
  new InvalidTarget({ issues: [fieldIssue(code, [field])] });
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
export class IncompatibleProtocol extends S.TaggedError<IncompatibleProtocol>()(
  "IncompatibleProtocol",
  {
    code: S.tag("INCOMPATIBLE_PROTOCOL"),
  },
) {
  override get message() {
    return "This session is running an older daemon protocol.";
  }
  get suggestion() {
    return "Stop its listeners with the previous CLI or choose a different --session.";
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

export class VerificationFailed extends S.TaggedError<VerificationFailed>()(
  "VerificationFailed",
  {
    code: S.tag("VERIFICATION_FAILED"),
    expected: S.Int,
    actual: S.Int,
  },
) {
  override get message() {
    return `Expected ${this.expected} requests, observed ${this.actual}.`;
  }
  get suggestion() {
    return "Inspect requests and unmatched paths.";
  }
}
export class HistoryIncomplete extends S.TaggedError<HistoryIncomplete>()(
  "HistoryIncomplete",
  {
    code: S.tag("HISTORY_INCOMPLETE"),
    dropped: S.Int,
  },
) {
  override get message() {
    return !this.dropped
      ? "Required request data was not captured."
      : `History has dropped ${this.dropped} requests.`;
  }
  get suggestion() {
    if (this.dropped) return "Clear history before repeating the test.";
    return "Enable the required capture options and clear history before repeating the test, or verify by rule ID.";
  }
}
export class WaitTimeout extends S.TaggedError<WaitTimeout>()("WaitTimeout", {
  code: S.tag("WAIT_TIMEOUT"),
  timeoutMs: S.Int,
}) {
  override get message() {
    return `No matching request within ${this.timeoutMs} ms.`;
  }
  get suggestion() {
    return "Inspect requests or increase timeoutMs.";
  }
}
export const StubdError = S.Union([
  InvalidTarget,
  PortInUse,
  ListenFailed,
  ServerClosed,
  VerificationFailed,
  HistoryIncomplete,
  WaitTimeout,
]);
export type StubdError = typeof StubdError.Type;
export const TransportFailure = S.Union([
  IncompatibleProtocol,
  SessionUnavailable,
  RequestTimeout,
  OutcomeUnknown,
]);
export type TransportFailure = typeof TransportFailure.Type;
export const Failure = S.Union([StubdError, TransportFailure]);
export type Failure = typeof Failure.Type;
export type BindError = InvalidTarget | ListenFailed | PortInUse;
export type RuleError = InvalidTarget | ServerClosed;
