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

e2e("GET, POST and PUT remain independent with incoming request bodies", {
  via: "all",
  test: function* ({ stub, http }) {
    const path = "/items";
    yield* stub.get(path, "list");
    yield* http.request("HEAD", path).expect(404, "");
    const created = {
      status: 201,
      json: { id: 1, labels: ["new", "🌍"] },
      headers: { "X-Id": "abc", Location: "/items/1" },
    };
    expect((yield* stub.route("post", path, created)).action).toBe("created");
    expect((yield* stub.route("post", path, created)).action).toBe("unchanged");
    const headers = yield* http
      .request("POST", path + "?ignored=yes", "incoming")
      .expect(201, JSON.stringify(created.json));
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("x-id")).toBe("abc");
    expect(headers.get("location")).toBe("/items/1");
    yield* stub.route("put", path, { json: null });
    yield* http.request("PUT", path, "replacement").expect(200, "null");
    expect(
      (yield* stub.route("post", path, { ...created, status: 202 })).action,
    ).toBe("updated");
    yield* http.request("POST", path).expect(202, JSON.stringify(created.json));
    yield* http.get(path).expect(200, "list");
  },
});

e2e(
  "PATCH overrides headers while DELETE, HEAD and OPTIONS serve empty responses",
  {
    via: "all",
    test: function* ({ stub, http }) {
      const path = "/items";
      yield* stub.route("patch", path, {
        text: "limited",
        status: 429,
        headers: { "Retry-After": "30", "Content-Type": "text/custom" },
      });
      yield* stub.route("delete", path, { status: 204 });
      yield* stub.route("head", path, {
        status: 202,
        headers: { "X-Test": "head" },
      });
      yield* stub.route("options", path, {
        status: 200,
        headers: { Allow: "GET, POST" },
      });
      const limited = yield* http.request("PATCH", path).expect(429, "limited");
      expect(limited.get("retry-after")).toBe("30");
      expect(limited.get("content-type")).toBe("text/custom");
      yield* http.request("DELETE", path).expect(204, "");
      expect(
        (yield* http.request("HEAD", path).expect(202, "")).get("x-test"),
      ).toBe("head");
      expect(
        (yield* http.request("OPTIONS", path).expect(200, "")).get("allow"),
      ).toBe("GET, POST");
    },
  },
);

e2e("history distinguishes a stubbed 404 from an unmatched request", {
  via: "all",
  test: function* ({ stub, http }) {
    yield* stub.route("post", "/items", { status: 404 });
    yield* http.request("POST", "/items?secret=value", "private").expect(404);
    yield* http.get("/items").expect(404);
    const history = yield* stub.history();
    expect(history.requests).toHaveLength(2);
    expect(history.requests[0]).toMatchObject({
      method: "POST",
      path: "/items",
      matched: true,
      status: 404,
      capture: "off",
    });
    expect(history.requests[1]).toMatchObject({
      method: "GET",
      matched: false,
      status: 404,
    });
    expect(JSON.stringify(history)).not.toMatch(/private|secret/);
  },
});

e2e(
  "a retry sequence holds its last response and identical registration preserves progress",
  {
    via: "all",
    test: function* ({ stub, http }) {
      const plan = {
        status: 503,
        delayMs: 2,
        next: [
          { status: 429, headers: { "Retry-After": "1" } },
          { json: { ready: true }, delayMs: 1 },
        ],
      } as const;
      yield* stub.route("get", "/retry", plan);
      yield* http.get("/retry").expect(503, "");
      expect((yield* stub.route("get", "/retry", plan)).action).toBe(
        "unchanged",
      );
      const headers = yield* http.get("/retry?x=1").expect(429, "");
      expect(headers.get("retry-after")).toBe("1");
      for (let i = 0; i < 2; i++)
        yield* http.get("/retry").expect(200, '{"ready":true}');
      yield* stub.route("get", "/retry", { text: "new" });
      yield* http.get("/retry").expect(200, "new");
    },
  },
);
