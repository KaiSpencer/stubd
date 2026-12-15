import { stub, type StubServer } from "stubd";
import { matchers } from "./Assertions.js";

export interface StubdOptions {
  readonly strict?: boolean;
  readonly fixture?: unknown;
}
export type StubdFixtures = { api: StubServer };

function diagnostics(api: StubServer) {
  return api
    .history({ explain: true })
    .then(({ requests, dropped }) =>
      [
        `stubd: ${requests.length} retained, ${dropped} dropped`,
        ...requests.flatMap((row) => [
          `#${row.id} ${row.method} → ${row.status} ${row.matched ? "matched " + row.ruleId : "unmatched"}`,
          ...(!row.matched
            ? (row.explanations ?? []).map((reason) => "  " + reason)
            : []),
        ]),
      ].join("\n"),
    );
}

export function runFixture(
  options: StubdOptions,
  use: (api: StubServer) => Promise<void>,
  failed: () => boolean,
  report: (summary: string) => Promise<void>,
) {
  return stub().then((api) => {
    // A closed listener or a failed attachment must not replace the test failure.
    const describe = () =>
      diagnostics(api)
        .then(report)
        .catch(() => {
          console.error("stubd: request diagnostics unavailable");
        });
    const check = () => {
      if (failed()) return describe();
      if (!options.strict) return;
      return matchers.toHaveNoUnmatchedRequests(api).then((result) => {
        if (!result.pass) throw new Error(result.message());
      });
    };
    return Promise.resolve()
      .then(() =>
        options.fixture === undefined ? undefined : api.apply(options.fixture),
      )
      .then(() => use(api))
      .then(check)
      .catch((error: unknown) =>
        describe().then(() => {
          throw error;
        }),
      )
      .finally(() => api.close());
  });
}

// A zero-argument test callback avoids the runners' done-callback convention.
export function withStub(
  use: (api: StubServer) => Promise<void>,
  options: StubdOptions = {},
) {
  return () =>
    runFixture(
      options,
      use,
      () => false,
      (summary) => {
        console.error(summary);
        return Promise.resolve();
      },
    );
}
