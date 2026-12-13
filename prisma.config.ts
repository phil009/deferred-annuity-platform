import "dotenv/config";
import { defineConfig } from "prisma/config";

// `prisma generate` needs no database, so DATABASE_URL may be absent (e.g. in the CI build step).
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    url: process.env.DATABASE_URL ?? "",
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
  },
});
