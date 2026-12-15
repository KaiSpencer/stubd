import { test as base, expect, type TestAPI, type TestContext } from "vitest";
import type { StubServer, RequestFilter } from "./index.js";
import { matchers, type CountOptions } from "./testing/Assertions.js";
import {
  runFixture,
  type StubdFixtures,
  type StubdOptions,
} from "./testing/Lifecycle.js";

declare module "vitest" {
  // Vitest requires both original generic names for declaration merging.
  // oxlint-disable-next-line typescript/no-unused-vars
  interface Matchers<R, T> {
    toHaveReceived(
      method: NonNullable<RequestFilter["method"]>,
      path: string,
      options?: CountOptions,
    ): Promise<void>;
    toHaveNoUnmatchedRequests(): Promise<void>;
  }
}
expect.extend(matchers);
export { expect };
export type { StubdFixtures, StubdOptions };
export function stubdFixtures(options: StubdOptions = {}) {
  return {
    api: ({ task }: TestContext, use: (api: StubServer) => Promise<void>) =>
      runFixture(
        options,
        use,
        () => task.result?.state === "fail",
        (summary) => {
          console.error(summary);
          return Promise.resolve();
        },
      ),
  };
}
export const test: TestAPI<StubdFixtures> =
  base.extend<StubdFixtures>(stubdFixtures());
