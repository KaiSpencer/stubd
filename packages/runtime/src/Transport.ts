import { Context, type Effect, type Scope } from "effect";
import type { HttpServer, HttpServerError } from "effect/http";
import type { RequestedPort } from "@stubd/core";

export class Transport extends Context.Service<
  Transport,
  {
    readonly listen: (
      port: typeof RequestedPort.Type,
    ) => Effect.Effect<
      HttpServer.HttpServer["Service"],
      HttpServerError.ServeError,
      Scope.Scope
    >;
  }
>()("@stubd/runtime/Transport") {}
