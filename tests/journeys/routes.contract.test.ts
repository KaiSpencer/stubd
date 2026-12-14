import { expect } from "bun:test";
import { Effect } from "effect";
import { e2e } from "../e2e/Contract";

e2e("a new route serves its text", {
  via: "all",
  test: function* ({ stub, http }) {
    const route = yield* stub.get("/hello", "Hello 🌍");
    expect(route.action).toBe("created");

    const headers = yield* http.get("/hello").expect(200, "Hello 🌍");
    expect(headers.get("content-type")?.split(";")[0]).toBe("text/plain");
  },
});

e2e("registering the same response twice leaves the route unchanged", {
  via: "all",
  test: function* ({ stub, http }) {
    yield* stub.get("/hello", "Hello");
    const repeated = yield* stub.get("/hello", "Hello");
    expect(repeated.action).toBe("unchanged");
    yield* http.get("/hello").expect(200, "Hello");
  },
});

e2e("a route can be updated to serve an empty body", {
  via: "all",
  test: function* ({ stub, http }) {
    yield* stub.get("/hello", "Before");
    const replacement = yield* stub.get("/hello", "");
    expect(replacement.action).toBe("updated");
    yield* http.get("/hello").expect(200, "");
  },
});

e2e("adding a second route preserves the first", {
  via: "all",
  test: function* ({ stub, http }) {
    yield* stub.get("/first", "One");
    const second = yield* stub.get("/second", "Two");
    expect(second.action).toBe("created");
    yield* Effect.all(
      [
        http.get("/second").expect(200, "Two"),
        http.get("/first").expect(200, "One"),
      ],
      { concurrency: 2 },
    );
  },
});

e2e("stopping the listener releases its port", {
  via: "all",
  test: function* ({ stub, http }) {
    yield* stub.get("/hello", "Hello");
    yield* http.get("/hello").expect(200, "Hello");
    yield* stub.stop();
    yield* http.expectClosed();
  },
});
