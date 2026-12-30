import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import artifact from "../packages/chain/card-package.json" with { type: "json" };
const result = execFileSync(
  process.env.SUI_BIN || "sui",
  [
    "move",
    "build",
    "-e",
    "mainnet",
    "--dump-bytecode-as-base64",
    "--no-tree-shaking",
  ],
  { cwd: "contracts/card", encoding: "utf8" },
);
assert.deepEqual(
  JSON.parse(result),
  artifact,
  "Card module changed. Rebuild and review before publishing.",
);
console.log("Mainnet package matches the browser artifact.");
