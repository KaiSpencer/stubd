import { expect, test } from "bun:test";

test("portable packages import only their own modules, Effect and declared lower layers", async () => {
  const ts = new Bun.Transpiler({ loader: "ts" });
  for (const name of ["core", "runtime"]) {
    const root = "packages/" + name + "/src";
    for await (const file of new Bun.Glob("**/*.ts").scan(root)) {
      const source = await Bun.file(root + "/" + file).text();
      for (const { path } of ts.scanImports(source)) {
        expect(
          path.startsWith("./") ||
            path === "effect" ||
            path.startsWith("effect/") ||
            (name === "runtime" && path === "@stubd/core"),
          file + " imports " + path,
        ).toBeTrue();
      }
    }
  }
});
