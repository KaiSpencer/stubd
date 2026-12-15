import { renderReport } from "./RunReport";
import { Console, Effect, FileSystem, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import {
  invalid,
  invalidField,
  maxBytes,
  type Started,
  type Start,
} from "@stubd/core";
import { definitions, temporary } from "./Operations";
import { DaemonClient } from "./DaemonClient";

const parse = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json));
const read = Effect.fn("FixtureFile.read")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const info = yield* fs
    .stat(file)
    .pipe(Effect.mapError(() => invalidField("INVALID_FIXTURE", "file")));
  if (info.size > maxBytes)
    return yield* invalidField("FIXTURE_TOO_LARGE", "file");
  return yield* fs
    .readFileString(file)
    .pipe(Effect.mapError(() => invalidField("INVALID_FIXTURE", "file")));
});
const decode = (text: string) =>
  parse(text).pipe(Effect.mapError(() => invalidField("INVALID_JSON", "file")));
export const load = (file: string) => Effect.flatMap(read(file), decode);
export const display = (
  result: Started,
  format: string,
  fixture: Start["fixture"],
) =>
  Console.log(
    format === "json"
      ? JSON.stringify(result)
      : [
          "Listening on " + result.url,
          ...fixture.routes.map((r) =>
            [
              r.method,
              r.path,
              [r.response, ...(r.response.next ?? [])]
                .map((s) => s.fault ?? s.status ?? 200)
                .join(" → "),
              r.name ?? "",
            ]
              .join(" ")
              .trim(),
          ),
          result.routes.length + " routes loaded",
        ].join("\n"),
  );

export const watch = Effect.fn("FixtureFile.watch")(function* (
  file: string,
  port: number,
  format: string,
) {
  const client = yield* DaemonClient;
  let previous: string | undefined = yield* read(file);
  const input = { port, fixture: yield* decode(previous) };
  const validated = yield* Schema.decodeUnknownEffect(
    definitions.start.payload,
  )(input, { onExcessProperty: "error" }).pipe(Effect.mapError(invalid));
  const server = yield* Effect.acquireRelease(
    definitions.start.run(validated),
    (s) =>
      client
        .stop({ port: s.port, owner: s.owner })
        .pipe(
          Effect.catch(() =>
            Console.error("Check stubd list to confirm cleanup."),
          ),
        ),
  );
  yield* display(server, format, validated.fixture);
  const target = { port: server.port, owner: server.owner };
  // Poll the path instead of an inode so atomic editor saves and temporary
  // deletion are both recoverable. Only changed content triggers an apply.
  while (true) {
    yield* Effect.sleep(300);
    yield* client.inspect.rules(target);
    const current = yield* read(file).pipe(
      Effect.catch(() => Effect.succeed(undefined)),
    );
    if (current === previous) continue;
    previous = current;
    if (current === undefined) {
      yield* Console.error("Cannot read fixture. Keeping previous routes.");
      continue;
    }
    yield* decode(current).pipe(
      Effect.flatMap((fixture) =>
        definitions.apply.run({ ...target, fixture }),
      ),
      Effect.flatMap((result) =>
        Console.log(
          format === "json"
            ? JSON.stringify(result)
            : "Reloaded " + result.routes.length + " routes",
        ),
      ),
      Effect.catchTag("InvalidTarget", (e) =>
        Console.error(
          "Keeping previous routes.",
          e.issues.map((i) => i.path.join(".") + " " + i.message).join("\n"),
        ),
      ),
    );
  }
});

export const runChild = Effect.fn("FixtureFile.run")(function* (
  file: string,
  env: string,
  args: readonly string[],
  strictMode: boolean,
  format: string,
) {
  const [command, ...argv] = args;
  if (!command) return yield* invalidField("INVALID_FIELD", "command");
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(env) || env === "STUBD_PORT")
    return yield* invalidField("INVALID_FIELD", "env");
  const server = yield* temporary(yield* load(file), strictMode);
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const child = yield* spawner
    .spawn(
      ChildProcess.make(command, argv, {
        stdin: "inherit",
        stdout: format === "json" ? 2 : "inherit",
        stderr: "inherit",
        shell: false,
        extendEnv: true,
        env: {
          STUBD_URL: server.url,
          STUBD_PORT: String(server.port),
          [env]: server.url,
        },
        forceKillAfter: 2000,
      }),
    )
    .pipe(Effect.mapError(() => invalidField("INVALID_FIELD", "command")));
  const report = server.report(yield* child.exitCode);
  if (format === "json") yield* Console.log(JSON.stringify(report));
  else if (report.checks.length) yield* Console.error(renderReport(report));
  return report.exitCode;
});
