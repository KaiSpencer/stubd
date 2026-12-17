import type { RunReport } from "@stubd/core";
export { RunReport, counters } from "@stubd/core";
export function renderReport(report: RunReport) {
  return report.checks
    .map((check) => {
      const label =
        check._tag === "Unmatched"
          ? "unmatched requests"
          : check.method + " " + (check.name ?? "routes[" + check.index + "]");
      const last =
        !check.passed && check.lastStatus !== undefined
          ? " (last response " + check.lastStatus + ")"
          : "";
      const timing =
        check._tag === "Route" && check.minIntervalMs !== undefined
          ? "\n  Minimum interval: " +
            check.minIntervalMs +
            " ms, shortest observed: " +
            (check.shortestIntervalMs === undefined
              ? "fewer than two matches"
              : check.shortestIntervalMs + " ms")
          : "";
      const details =
        check._tag === "Route"
          ? [
              check.pendingJson
                ? "Pending JSON uploads: " + check.pendingJson
                : "",
              check.consistencyFailure
                ? "Attempt " +
                  check.consistencyFailure.attempt +
                  ": " +
                  check.consistencyFailure.reason +
                  (check.consistencyFailure.header
                    ? " " + check.consistencyFailure.header
                    : "")
                : "",
              check.after
                ? "Required earlier route: " +
                  check.after +
                  (check.outOfOrder ? " (out of order)" : "")
                : "",
              check.failedRetry !== undefined
                ? "Retry " +
                  check.failedRetry +
                  " needed " +
                  check.requiredWaitMs +
                  " ms after response, observed " +
                  (check.observedWaitMs === undefined
                    ? "overlap"
                    : check.observedWaitMs + " ms")
                : "",
            ]
              .filter(Boolean)
              .map((line) => "\n  " + line)
              .join("")
          : "";
      const reason = check.mismatch
        ? "\n  " +
          (check._tag === "Route"
            ? "Last rejected candidate: "
            : "Last unmatched request: ") +
          check.mismatch
        : "";
      return `stubd: ${check.passed ? "PASS" : "FAIL"} ${label}: expected ${check._tag === "Route" && check.maxRetries !== undefined ? "1 to " : ""}${check.expected}, received ${check.actual}${last}${timing}${details}${reason}`;
    })
    .join("\n");
}
