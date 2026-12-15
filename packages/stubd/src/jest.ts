import { expect, test } from "@jest/globals";
import { matchers, type StubdMatchers } from "./testing/Assertions.js";

declare module "expect" {
  // oxlint-disable-next-line typescript/no-unused-vars, typescript/no-empty-object-type
  interface Matchers<R, T> extends StubdMatchers {}
}

expect.extend(matchers);
export { expect, test };
export { withStub, type StubdOptions } from "./testing/Lifecycle.js";
