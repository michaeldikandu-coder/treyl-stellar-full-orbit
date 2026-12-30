import { spawn } from "node:child_process";
import { parseEnv } from "node:util";
import { readFileSync } from "node:fs";

const config = parseEnv(readFileSync(".env", "utf8"));
const env = { ...process.env };
for (const key of [
  "DATABASE_URL",
  "KLYRO_API_KEY",
  "KLYRO_WEBHOOK_SECRET",
  "TREYL_LOCAL_ORIGIN",
  "TREYL_ACTIVATION_SUI",
  "TREYL_ACTIVATION_STELLAR",
  "TREYL_ACTIVATION_MICROS",
  "TREYL_ACTIVATION_AUTOMATIC",
  "TREYL_ACTIVATION_NOTIFY_TO",
  "TREYL_ACTIVATION_NOTIFY_FROM",
  "RESEND_API_KEY",
  "CRON_SECRET",
  "TREYL_CARD_PACKAGE",
]) {
  env[key] ??= config[key];
}
if (
  !env.DATABASE_URL ||
  !env.KLYRO_API_KEY ||
  !env.KLYRO_WEBHOOK_SECRET ||
  !["http://localhost:3200", "http://127.0.0.1:3200"].includes(
    env.TREYL_LOCAL_ORIGIN ?? "",
  )
) {
  throw Error(
    "Missing database, API key, webhook secret or local browser origin.",
  );
}
const api = spawn(".tools/treyl-card-api", [], { env, stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => api.kill(signal));
api.on("exit", (code) => process.exit(code ?? 1));
