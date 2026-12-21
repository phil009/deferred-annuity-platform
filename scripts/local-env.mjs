/**
 * Creates .env for local development and CI from .env.example, the keys of the running local
 * Supabase, and freshly generated secrets. Never overwrites an existing .env, and prints no values.
 *
 *   pnpm supabase:start && pnpm env:local
 */
import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

if (existsSync(".env")) {
  console.log(".env already exists, left unchanged.");
  process.exit(0);
}

const status = execSync("pnpm exec supabase status -o env", {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "inherit"],
});
const supabase = (name) => {
  const value = status.match(new RegExp(`^${name}="?([^"\\r\\n]+)"?`, "m"))?.[1];
  if (!value) throw new Error(`Local Supabase did not report ${name}. Is it running?`);
  return value;
};
const secret = () => randomBytes(32).toString("hex");

const values = {
  DATABASE_URL: supabase("DB_URL"),
  NEXT_PUBLIC_SUPABASE_URL: supabase("API_URL"),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: supabase("PUBLISHABLE_KEY"),
  SUPABASE_SECRET_KEY: supabase("SECRET_KEY"),
  CRON_SECRET: secret(),
  NIN_HASH_SECRET: secret(),
  // The suffix meets the password rules: upper case, lower case and a digit.
  SEED_USER_PASSWORD: `${randomBytes(9).toString("hex")}-Aa1`,
};

let file = readFileSync(".env.example", "utf8");
for (const [name, value] of Object.entries(values)) {
  const line = new RegExp(`^${name}=.*$`, "m");
  if (!line.test(file)) throw new Error(`${name} is missing from .env.example.`);
  file = file.replace(line, () => `${name}=${value}`);
}
writeFileSync(".env", file, { mode: 0o600 });
console.log("Created .env. The demo accounts' password is SEED_USER_PASSWORD in that file.");
