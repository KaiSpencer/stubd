import type { StubServer } from "../index.js";
import {
  runFixture,
  type StubdFixtures,
  type StubdOptions,
} from "./Lifecycle.js";

type Register<Body> = (name: string, body: Body, timeout?: number) => void;
type Tests<Body> = Register<Body> & {
  readonly concurrent: Register<Body>;
  readonly only: Register<Body>;
  readonly skip: Register<Body>;
  readonly todo: (name: string) => void;
};
type NativeBody = () => Promise<void>;
type FixtureBody = (context: StubdFixtures) => Promise<void> | void;
export type FixtureTest = Tests<FixtureBody> & {
  readonly extend: (fixtures: ReturnType<typeof stubdFixtures>) => FixtureTest;
};

export function stubdFixtures(options: StubdOptions = {}) {
  return {
    api: (use: (api: StubServer) => Promise<void>) =>
      runFixture(
        options,
        use,
        () => false,
        (summary) => {
          console.error(summary);
          return Promise.resolve();
        },
      ),
  };
}

// Bun and Jest treat a positional argument as a done callback. Register a
// zero-argument function so the runner awaits setup, the test and cleanup.
export function fixtureTest(
  base: Tests<NativeBody>,
  fixtures = stubdFixtures(),
): FixtureTest {
  const bind =
    (register: Register<NativeBody>): Register<FixtureBody> =>
    (name, body, timeout) =>
      register(
        name,
        () => fixtures.api((api) => Promise.resolve(body({ api }))),
        timeout,
      );
  return Object.assign(bind(base), {
    // Bun rejects even reading test.only in CI. Resolve modifiers only when called.
    concurrent: bind((...args) => base.concurrent(...args)),
    only: bind((...args) => base.only(...args)),
    skip: bind((...args) => base.skip(...args)),
    todo: (name: string) => base.todo(name),
    extend: (next: ReturnType<typeof stubdFixtures>) => fixtureTest(base, next),
  });
}
