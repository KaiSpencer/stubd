import { Data } from "effect";
import { Matcher, Path } from "./Matcher.js";

// A draft can be reused, but cannot be registered before it has a behavior.
export class Draft extends Data.Class<{ readonly match: Matcher }> {
  declare readonly behavior?: never;
}

export const get = (path: string): Draft =>
  Object.freeze(
    new Draft({
      match: Object.freeze(
        Matcher.cases.Exact.make({ method: "GET", path: Path.make(path) }),
      ),
    }),
  );
