import { jsonSchema } from "stubd/fixture";

const output = "apps/docs/public/schemas/v1.json";
await Bun.write(output, JSON.stringify(jsonSchema(), null, 2) + "\n");
await Bun.$`bun fmt ${output}`;
