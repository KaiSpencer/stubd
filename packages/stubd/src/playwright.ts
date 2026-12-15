import {
  test as base,
  expect as original,
  type TestInfo,
  type TestType,
  type PlaywrightTestArgs,
  type PlaywrightTestOptions,
  type PlaywrightWorkerArgs,
  type PlaywrightWorkerOptions,
  type Expect,
} from "@playwright/test";
import type { StubServer } from "./index.js";
import { matchers } from "./testing/Assertions.js";
import {
  runFixture,
  type StubdFixtures,
  type StubdOptions,
} from "./testing/Lifecycle.js";

export const expect: Expect<typeof matchers> = original.extend(matchers);
export type { StubdFixtures, StubdOptions };
export function stubdFixtures(options: StubdOptions = {}) {
  return {
    api: (
      {}: object,
      use: (api: StubServer) => Promise<void>,
      info: TestInfo,
    ) =>
      runFixture(
        options,
        use,
        () => info.status !== "passed",
        (summary) =>
          info.attach("stubd requests", {
            body: summary,
            contentType: "text/plain",
          }),
      ),
  };
}
export const test: TestType<
  PlaywrightTestArgs & PlaywrightTestOptions & StubdFixtures,
  PlaywrightWorkerArgs & PlaywrightWorkerOptions
> = base.extend<StubdFixtures>(stubdFixtures());
