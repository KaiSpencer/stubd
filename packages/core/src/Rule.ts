import { Function, type Pipeable, Schema as S } from "effect";
import type { Draft } from "./Http.js";
import { RuleData as Wire, type Behavior } from "./RuleData.js";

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
    Object.freeze(this.match);
    Object.freeze(this.behavior);
    Object.freeze(this);
  }
}

export const respond: {
  (behavior: Behavior): (draft: Draft) => Rule;
  (draft: Draft, behavior: Behavior): Rule;
} = Function.dual(
  2,
  (draft: Draft, behavior: Behavior) =>
    new Rule({ match: draft.match, behavior }),
);

export type Encoded = typeof Wire.Encoded;
export const encode: (rule: Rule) => Encoded = S.encodeSync(Rule);
const decodeRule = S.decodeUnknownSync(Rule);
export const decode = (input: unknown): Rule =>
  decodeRule(input, { onExcessProperty: "error" });
