import { Predicate } from "effect";
import type { StubServer, RequestFilter } from "../index.js";

type Method = NonNullable<RequestFilter["method"]>;
export interface CountOptions {
  readonly times: number;
}

export interface StubdMatchers<Result = Promise<void>> {
  toHaveReceived(method: Method, path: string, options?: CountOptions): Result;
  toHaveNoUnmatchedRequests(): Result;
}

function canVerify(value: unknown): value is Pick<StubServer, "verify"> {
  return (
    Predicate.hasProperty(value, "verify") && typeof value.verify === "function"
  );
}

function count(
  api: unknown,
  filter: RequestFilter,
  times: number,
  label: string,
) {
  if (!canVerify(api)) throw new TypeError("Expected a stubd server.");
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
    api: unknown,
    method: Method,
    path: string,
    { times }: CountOptions = { times: 1 },
  ) {
    return count(api, { method, path }, times, `${method} ${path}`);
  },
  toHaveNoUnmatchedRequests(api: unknown) {
    return count(api, { matched: false }, 0, "unmatched requests");
  },
};
