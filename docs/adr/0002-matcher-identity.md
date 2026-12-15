# ADR 2 · Separate matcher identity from precedence

Accepted

A caller needs to replace a response without accidentally adding a competing
rule. Within one engine, identify a matcher by HTTP method, encoded path shape
and canonical request conditions. Parameter names are labels. For example,
`GET /users/:id` and `GET /users/:name` address the same rule when their
conditions agree. Different conditions can coexist on that path.

Normalize header names and surrounding value whitespace, query key and value
order, and JSON object key order. Preserve repeated query values and JSON array
order. Keep partial and exact JSON conditions distinct.

## Choosing a winner

Among matching rules, apply these tie-breakers in order.

1. Higher priority, with zero as the default.
2. Fewer path parameters.
3. Greater condition weight, counting query values, headers and JSON leaves.
   Each array or empty object counts as one leaf.
4. Exact JSON matching over otherwise tied alternatives.
5. Most recently **created** rule.

Priority and behavior can change without changing the rule ID or creation
rank. A replacement starts its response sequence afresh. An unchanged
registration preserves progress. Only the winning rule advances.

This lets a high-priority template override a literal route. Equal ranks still
depend on creation order, so use explicit priority when that order can vary.
Resolution keeps one rule snapshot across asynchronous body reads. Reserve
the winning step synchronously once the body has been checked, before any
response delay. A slower read may therefore receive a later step.

See [normalization](../../packages/core/src/Matcher.ts),
[precedence](../../packages/core/src/Precedence.ts),
[registration and resolution](../../packages/core/src/Engine.ts) and the
[reference model](../../tests/contracts/engine-history.test.ts).
