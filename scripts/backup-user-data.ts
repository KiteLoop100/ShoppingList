/**
 * Full data backup of the Supabase `public` schema: one JSON file per table.
 *
 * Usage:  npx tsx scripts/backup-user-data.ts
 * Needs:  .env.local with NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
 * Output: backups/<YYYY-MM-DD>/<table>.json (JSON array of rows) plus _manifest.json
 *         (backups/ is git-ignored; files contain personal data, keep them private)
 *
 * READ ONLY: this script only issues GET requests / SELECT queries (service role bypasses RLS).
 * It never writes to the database. Existing files of the same day are overwritten.
 * Scope: tables of the `public` schema only; auth.users and Storage objects are NOT included.
 */
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

const PAGE_SIZE = 1000;
const MAX_ATTEMPTS = 3;

interface OpenApiColumn {
  description?: string;
}
interface OpenApiDefinition {
  properties?: Record<string, OpenApiColumn>;
}
interface OpenApiDocument {
  definitions?: Record<string, OpenApiDefinition>;
}

interface TableInfo {
  name: string;
  primaryKey: string[];
}

interface TableResult {
  table: string;
  rows: number;
  expected_count: number;
  order_by: string[];
  file: string;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name} in .env.local`);
  return value;
}

/** Local calendar date, YYYY-MM-DD. */
function today(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Lists all tables/views exposed by PostgREST (public schema) with their primary-key columns. */
async function listTables(url: string, serviceKey: string): Promise<TableInfo[]> {
  const res = await fetch(`${url}/rest/v1/`, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, Accept: "application/openapi+json" },
  });
  if (!res.ok) throw new Error(`OpenAPI schema request failed: HTTP ${res.status}`);
  const doc = (await res.json()) as OpenApiDocument;
  const definitions = doc.definitions ?? {};
  return Object.keys(definitions)
    .sort()
    .map((name) => {
      const props = definitions[name].properties ?? {};
      const primaryKey = Object.keys(props).filter((col) => props[col].description?.includes("<pk/>"));
      return { name, primaryKey };
    });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Runs a query with a few retries for transient network / 5xx errors. */
async function withRetry<T>(label: string, fn: () => PromiseLike<{ data: T | null; error: { message: string } | null; count?: number | null }>) {
  let lastError = "unknown error";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const { data, error, count } = await fn();
    if (!error) return { data, count: count ?? null };
    lastError = error.message;
    console.warn(`  [${label}] attempt ${attempt}/${MAX_ATTEMPTS} failed: ${lastError}`);
    if (attempt < MAX_ATTEMPTS) await sleep(500 * attempt);
  }
  throw new Error(`${label}: ${lastError}`);
}

async function countRows(supabase: SupabaseClient, table: string): Promise<number> {
  const { count } = await withRetry(`${table} count`, () =>
    supabase.from(table).select("*", { count: "exact", head: true }),
  );
  return count ?? 0;
}

/** Streams all rows of one table into a JSON array file, page by page. */
async function backupTable(supabase: SupabaseClient, info: TableInfo, dir: string): Promise<TableResult> {
  const expected = await countRows(supabase, info.name);
  const file = path.join(dir, `${info.name}.json`);
  const fd = fs.openSync(file, "w");
  let written = 0;
  try {
    fs.writeSync(fd, "[");
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data } = await withRetry(`${info.name} rows ${from}`, () => {
        let query = supabase.from(info.name).select("*");
        for (const col of info.primaryKey) query = query.order(col, { ascending: true });
        return query.range(from, from + PAGE_SIZE - 1);
      });
      const rows = (data ?? []) as Record<string, unknown>[];
      for (const row of rows) {
        fs.writeSync(fd, (written === 0 ? "\n" : ",\n") + JSON.stringify(row));
        written++;
      }
      if (rows.length < PAGE_SIZE) break;
    }
    fs.writeSync(fd, written === 0 ? "]\n" : "\n]\n");
  } finally {
    fs.closeSync(fd);
  }
  if (info.primaryKey.length === 0) {
    console.warn(`  [${info.name}] no primary key found: paging without ORDER BY, rows may shift if written during backup`);
  }
  if (written !== expected) {
    console.warn(`  [${info.name}] row count differs: wrote ${written}, count query said ${expected} (concurrent writes?)`);
  }
  return { table: info.name, rows: written, expected_count: expected, order_by: info.primaryKey, file: path.basename(file) };
}

async function main(): Promise<void> {
  const url = requireEnv("NEXT_PUBLIC_SUPABASE_URL");
  const serviceKey = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
  const supabase = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const tables = await listTables(url, serviceKey);
  if (tables.length === 0) throw new Error("No tables found in the PostgREST schema; refusing to write an empty backup");

  const dir = path.resolve(process.cwd(), "backups", today());
  fs.mkdirSync(dir, { recursive: true });
  console.log(`Backing up ${tables.length} tables from ${new URL(url).host} to ${dir}`);

  const results: TableResult[] = [];
  const failures: string[] = [];
  for (const info of tables) {
    try {
      const result = await backupTable(supabase, info, dir);
      results.push(result);
      console.log(`  ${info.name.padEnd(28)} ${String(result.rows).padStart(8)} rows`);
    } catch (e) {
      failures.push(info.name);
      console.error(`  ${info.name}: FAILED:`, e instanceof Error ? e.message : e);
    }
  }

  const manifest = {
    created_at: new Date().toISOString(),
    project_host: new URL(url).host,
    schema: "public",
    tables: results,
    failed_tables: failures,
  };
  fs.writeFileSync(path.join(dir, "_manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

  const total = results.reduce((sum, r) => sum + r.rows, 0);
  console.log(`\nDone: ${results.length}/${tables.length} tables, ${total} rows in total -> ${dir}`);
  if (failures.length > 0) {
    console.error(`Failed tables: ${failures.join(", ")}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error("Backup failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
