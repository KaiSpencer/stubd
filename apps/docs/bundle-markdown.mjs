import { cpSync, statSync } from "node:fs";

// Vocs prefers local Markdown but its Vercel adapter only ships it as static
// assets. A server-side fetch can return the preview login page instead.
if (process.env.VERCEL) {
  const server = ".vercel/output/functions/RSC.func/dist";
  statSync(server + "/server/index.js");
  for (const asset of ["assets/md", "llms.txt", "llms-full.txt"]) {
    cpSync("dist/public/" + asset, server + "/public/" + asset, {
      recursive: true,
    });
  }
}
