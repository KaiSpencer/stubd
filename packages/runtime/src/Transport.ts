import { Context, type Effect, type Scope } from "effect";
import type {
  HttpServer,
  HttpServerError,
  HttpServerRequest,
} from "effect/http";
import type { RequestedPort } from "@stubd/core";

export class Transport extends Context.Service<
  Transport,
  {
    readonly disconnect?: (
      request: HttpServerRequest.HttpServerRequest,
      mode: "reset" | "drop",
    ) => void;
    readonly listen: (
      port: RequestedPort,
    ) => Effect.Effect<
      HttpServer.HttpServer["Service"],
      HttpServerError.ServeError,
      Scope.Scope
    >;
  }
>()("@stubd/runtime/Transport") {}
