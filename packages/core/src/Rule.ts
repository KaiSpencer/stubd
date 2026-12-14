import { normalize } from "./Matcher.js";
import { Function, type Pipeable, Schema as S } from "effect";
import type { Draft } from "./Http.js";
import type { HttpResponse } from "./Behavior.js";
import { Behavior, RuleData as Wire } from "./RuleData.js";

// Schema.Class inherits pipe from Data.Class. Its encoded form contains
// only the matcher and behavior, with no methods or platform objects.
export class Rule extends S.Class<Rule, Pipeable.Pipeable>("@stubd/Rule")(
  Wire,
) {
  // Preserve Schema's exact input and options (including its trusted decode
  // payload). Freeze after validation for new, make and decode alike.
  // @effect-diagnostics-next-line overriddenSchemaConstructor:off
  constructor(fields: Wire, options?: S.MakeOptions) {
    super(fields, options);
    if (this.match.options)
      Object.assign(this, {
        match: { ...this.match, options: normalize(this.match.options) },
      });
    Object.freeze(this.match);
    if (this.behavior._tag === "Sequence") Object.freeze(this.behavior.next);
    Object.freeze(this.behavior);
    Object.freeze(this);
  }
}

export const respond: {
  (response: HttpResponse): (draft: Draft) => Rule;
  (draft: Draft, response: HttpResponse): Rule;
} = Function.dual(
  2,
  (draft: Draft, response: HttpResponse) =>
    new Rule({
      match: draft.match,
      behavior: Behavior.cases.Static.make({ response }),
    }),
);

export type Encoded = typeof Wire.Encoded;
export const encode: (rule: Rule) => Encoded = S.encodeSync(Rule);
const decodeRule = S.decodeUnknownSync(Rule);
export const decode = (input: unknown): Rule =>
  decodeRule(input, { onExcessProperty: "error" });
