// Orval emits zod 4's top-level `zod.uuid()`, but the generated schemas import
// zod 3, which only has `zod.string().uuid()`. Rewrite after every codegen run.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const file = fileURLToPath(new URL("../api-zod/src/generated/api/api.ts", import.meta.url));
const source = readFileSync(file, "utf8");
const fixed = source.replaceAll("zod.uuid()", "zod.string().uuid()");
if (fixed !== source) writeFileSync(file, fixed);
