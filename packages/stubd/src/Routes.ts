import {
  methods,
  type Method,
  type MatchOptions,
  type ResponseOptions,
} from "#model";

type Verb = Lowercase<Method>;
export type Routes<A> = Readonly<
  Record<
    Verb,
    (path: string, response: ResponseOptions, match?: MatchOptions) => A
  >
>;

// Object.fromEntries loses literal keys. Iterate the entire validated method
// set so both public SDKs expose the same shortcuts.
export const routes = <A>(
  make: (method: Method, verb: Verb) => Routes<A>[Verb],
): Routes<A> =>
  Object.fromEntries(
    methods.map((method) => {
      const verb = method.toLowerCase() as Verb;
      return [verb, make(method, verb)];
    }),
  ) as Routes<A>;
