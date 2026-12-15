import { expect } from "bun:test";

export async function fixture(name: string, actual: unknown) {
  const file = Bun.file(import.meta.dir + "/fixtures/" + name + ".json");
  if (process.env["STUBD_UPDATE_FIXTURES"] === "1") {
    if (process.env["CI"] || process.env["STUBD_BIN"])
      throw new Error("Update fixtures locally from the source CLI only");
    await Bun.write(file, JSON.stringify(actual, null, 2) + "\n");
    return;
  }
  expect(actual, name).toStrictEqual(await file.json());
}
