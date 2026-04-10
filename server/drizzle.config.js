import "dotenv/config";
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./db/schema.js",
  out: "./db/migrations",
  driver: "pg",
  dbCredentials: {
    connectionString: "postgresql://postgres:Simon123!@localhost:5440/cyms",
  },
});
