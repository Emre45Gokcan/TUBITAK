import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { TEST_DATABASE_URL, assertThrowawayDatabase } from "../test-database";

/** Brings the local test database to the latest migration (it's created by `npm run db:local`). */
export default async function setup() {
  const pool = new Pool({ connectionString: assertThrowawayDatabase(TEST_DATABASE_URL) });
  try {
    await migrate(drizzle({ client: pool }), { migrationsFolder: "drizzle" });
  } catch (error) {
    throw new Error(
      `Could not prepare the test database. Is \`npm run db:local\` running?\n${(error as Error).message}`,
    );
  } finally {
    await pool.end();
  }
}
