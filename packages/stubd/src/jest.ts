import { expect, test as base } from "@jest/globals";
import { fixtureTest, type FixtureTest } from "./testing/FixtureTest.js";
import { matchers, type StubdMatchers } from "./testing/Assertions.js";

declare module "expect" {
  // oxlint-disable-next-line typescript/no-unused-vars, typescript/no-empty-object-type
  interface Matchers<R, T> extends StubdMatchers {}
}

expect.extend(matchers);
export { expect };
export const test: FixtureTest = fixtureTest(base);
export { stubdFixtures } from "./testing/FixtureTest.js";
export type { StubdOptions, StubdFixtures } from "./testing/Lifecycle.js";
