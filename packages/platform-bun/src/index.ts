import * as Server from "@effect/platform-bun/BunHttpServer";
import * as Client from "@effect/platform-bun/BunHttpClient";
export { layer as services } from "@effect/platform-bun/BunServices";
export { runMain } from "@effect/platform-bun/BunRuntime";

// TCP needs per-request socket control for resets. Keep Bun native IPC.
export { platform } from "@stubd/platform-node";
export const ipcServer = (unix: string) =>
  Server.make({ unix, gracefulShutdownTimeout: 0 });
export const ipcClient = (unix: string) => Client.layerOptions({ unix });
