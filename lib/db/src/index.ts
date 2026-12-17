import pg from "pg";
import type { PoolClient, QueryResult, QueryResultRow } from "pg";

const { Pool } = pg;

/**
 * Supabase's session pooler (port 5432) allows only 15 clients per project,
 * which a serverless deployment exhausts ("EMAXCONNSESSION") and which then
 * refuses every connection until the pool drains. The transaction pooler
 * (port 6543) has no such ceiling and is what this app's queries are written
 * for (every statement runs inside withOrg's transaction). On Vercel, a
 * session-pooler URL is therefore switched to the transaction pooler.
 */
export function useTransactionPoolerOnServerless(
  connectionString: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  if (env.VERCEL !== "1") return connectionString;
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    return connectionString;
  }
  const isSessionPooler =
    url.protocol.startsWith("postgres") &&
    url.hostname.endsWith(".pooler.supabase.com") &&
    (url.port === "" || url.port === "5432");
  if (!isSessionPooler) return connectionString;
  url.port = "6543";
  return url.toString();
}

export function createPool(connectionString: string): pg.Pool {
  if (!connectionString) {
    throw new Error("A database connection string is required.");
  }
  connectionString = useTransactionPoolerOnServerless(connectionString);

  // Serverless hosts (Vercel functions) run several concurrent instances,
  // so the per-instance pool size must stay small against the Supabase
  // pooler; long-running deployments keep the larger default.
  const configuredMax = Number.parseInt(process.env.CAMPUS_DB_POOL_MAX ?? "", 10);
  const max = Number.isFinite(configuredMax) && configuredMax > 0 ? configuredMax : 12;

  // Supabase pooler certificates chain to a root that Node's default CA
  // bundle rejects ("self-signed certificate in certificate chain"). In
  // pg >= 8.12 an sslmode=require/allow/prefer parameter in the URL is
  // treated as verify-full and OVERRIDES the ssl pool option, so the
  // parameter must be stripped from the URL itself. Encryption stays on;
  // identity verification is relaxed unless sslmode=verify-full is set.
  const sslmode = /[?&]sslmode=([^&]+)/.exec(connectionString)?.[1] ?? "";
  const relaxTls =
    sslmode !== "verify-full" &&
    (sslmode !== "" || /\.supabase\.(co|com)/.test(connectionString));
  let effectiveUrl = connectionString;
  let sslOption: pg.PoolConfig["ssl"];
  if (relaxTls) {
    effectiveUrl = connectionString
      .replace(/([?&])sslmode=[^&]*/g, "$1")
      .replace(/\?&+/, "?")
      .replace(/[?&]+$/, "")
      .replace(/&&+/g, "&");
    sslOption = { rejectUnauthorized: false };
  }

  const connection = new Pool({
    connectionString: effectiveUrl,
    max,
    ...(sslOption ? { ssl: sslOption } : {}),
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    statement_timeout: 10_000,
    query_timeout: 12_000,
    allowExitOnIdle: false,
  });

  connection.on("error", (error) => {
    process.emitWarning(error, {
      code: "PG_POOL_IDLE_CLIENT_ERROR",
      detail: "The PostgreSQL pool received an idle client error.",
    });
  });

  return connection;
}

export function resolveDatabaseUrl(env: NodeJS.ProcessEnv): string {
  const databaseUrl =
    env.NODE_ENV === "production"
      ? env.CAMPUS_DATABASE_URL
      : env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error(
      env.NODE_ENV === "production"
        ? "CAMPUS_DATABASE_URL must be set in production; refusing to use the platform database connection."
        : "DATABASE_URL must be set outside production; refusing to use the production database connection.",
    );
  }

  return databaseUrl;
}

export const pool = createPool(resolveDatabaseUrl(process.env));

export async function assertLeastPrivilegeDatabaseRole(
  connection: pg.Pool = pool,
): Promise<void> {
  const result = await connection.query<{
    role_name: string;
    rolsuper: boolean;
    rolbypassrls: boolean;
  }>(
    `SELECT current_user AS role_name, role.rolsuper, role.rolbypassrls
       FROM pg_roles AS role
      WHERE role.rolname = current_user`,
  );
  const role = result.rows[0];
  if (!role || role.rolsuper || role.rolbypassrls) {
    throw new Error(
      `Database role "${role?.role_name ?? "unknown"}" is privileged; ` +
        "Campus Live requires a non-superuser role with NOBYPASSRLS.",
    );
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function withOrg<T>(
  orgId: string,
  callback: (client: PoolClient) => Promise<T>,
): Promise<T> {
  if (!UUID_RE.test(orgId)) {
    throw new Error("withOrg requires a UUID organization id.");
  }
  const client = await pool.connect();
  try {
    // BEGIN + set_config in one parameterless (simple-protocol) query — one
    // round trip instead of two; parameterized multi-command statements are
    // rejected by the extended protocol. orgId is strictly a UUID (checked
    // above) so inlining it is safe.
    await client.query(`BEGIN; SELECT set_config('app.org_id', '${orgId.toLowerCase()}', true)`);
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export type { PoolClient, QueryResult, QueryResultRow };
