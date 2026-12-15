import { Predicate } from "effect";
import type { StubServer, RequestFilter } from "../index.js";

type Method = NonNullable<RequestFilter["method"]>;
export interface CountOptions {
  readonly times: number;
}

function count(
  api: StubServer,
  filter: RequestFilter,
  times: number,
  label: string,
) {
  const frequency = times === 1 ? "once" : `exactly ${times} times`;
  return api.verify({ ...filter, times }).then(
    () => ({
      pass: true,
      message: () => `Expected ${label} not to occur ${frequency}.`,
    }),
    (error: unknown) => {
      // Missing evidence, invalid input and closed servers must also fail under .not.
      if (
        !Predicate.isTagged(error, "VerificationFailed") ||
        !("actual" in error) ||
        typeof error.actual !== "number"
      )
        throw error;
      const actual = error.actual;
      return {
        pass: false,
        message: () => `Expected ${label} ${frequency}, received ${actual}.`,
      };
    },
  );
}

export const matchers = {
  toHaveReceived(
    api: StubServer,
    method: Method,
    path: string,
    { times }: CountOptions = { times: 1 },
  ) {
    return count(api, { method, path }, times, `${method} ${path}`);
  },
  toHaveNoUnmatchedRequests(api: StubServer) {
    return count(api, { matched: false }, 0, "unmatched requests");
  },
};
