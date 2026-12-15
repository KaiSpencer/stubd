import { expect, test } from "bun:test";
import { matchers, type StubdMatchers } from "./testing/Assertions.js";

declare module "bun:test" {
  // oxlint-disable-next-line typescript/no-unused-vars, typescript/no-empty-object-type
  interface Matchers<T> extends StubdMatchers<void | Promise<void>> {}
}

expect.extend(matchers);
export { expect, test };
export { withStub, type StubdOptions } from "./testing/Lifecycle.js";
