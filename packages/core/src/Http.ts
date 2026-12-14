import { Data } from "effect";
import { Matcher, Path, type Method } from "./Matcher.js";

// A draft can be reused, but cannot be registered before it has a behavior.
export class Draft extends Data.Class<{ readonly match: Matcher }> {
  declare readonly behavior?: never;
}

export const exact =
  (method: Method) =>
  (path: string): Draft =>
    Object.freeze(
      new Draft({
        match: Object.freeze(
          Matcher.cases.Exact.make({ method, path: Path.make(path) }),
        ),
      }),
    );
export const get = exact("GET");
export const post = exact("POST");
export const put = exact("PUT");
export const patch = exact("PATCH");
const del = exact("DELETE");
export const head = exact("HEAD");
export const options = exact("OPTIONS");
export { del as delete };
