import { NextResponse } from "next/server";
import { log } from "@/lib/utils/logger";

/**
 * Log the full error server-side and return a generic JSON body to the client.
 * Use for unexpected DB/exception failures; keep Zod validation messages as-is.
 */
export function serverError(
  context: string,
  err: unknown,
  status = 500,
): NextResponse {
  const detail = err instanceof Error ? err.message : String(err);
  log.error(`[${context}]`, detail);
  return NextResponse.json({ error: "Internal error" }, { status });
}
