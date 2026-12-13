/**
 * Apply or discard pending thumbnail overwrites for an upload (F13 duplicate handling).
 */

import { NextResponse } from "next/server";
import { isAdminRequest, requireAuth, requireSupabaseAdmin } from "@/lib/api/guards";
import { validateBody } from "@/lib/api/validate-request";
import { applyThumbnailOverwritesSchema } from "@/lib/api/schemas";
import { generalRateLimit, checkRateLimit, getIdentifier } from "@/lib/api/rate-limit";

export async function POST(request: Request) {
  const validated = await validateBody(request, applyThumbnailOverwritesSchema);
  if (validated instanceof NextResponse) return validated;
  const { upload_id, apply } = validated;

  const identifier = getIdentifier(request);
  const rateLimited = await checkRateLimit(generalRateLimit, identifier);
  if (rateLimited) return rateLimited;

  const auth = await requireAuth(request);
  if (auth instanceof NextResponse) return auth;

  const supabase = requireSupabaseAdmin();
  if (supabase instanceof NextResponse) return supabase;

  const admin = isAdminRequest(request);
  let fetchQuery = supabase
    .from("photo_uploads")
    .select("pending_thumbnail_overwrites, user_id")
    .eq("upload_id", upload_id);
  if (!admin) {
    fetchQuery = fetchQuery.eq("user_id", auth.user.id);
  }
  const { data: row } = await fetchQuery.single();

  if (!row) {
    return NextResponse.json({ error: "Upload not found" }, { status: 404 });
  }

  const pending = (row.pending_thumbnail_overwrites ?? null) as
    | Array<{ product_id: string; thumbnail_url: string }>
    | null;

  if (pending?.length && apply) {
    for (const { product_id, thumbnail_url } of pending) {
      await supabase
        .from("products")
        .update({ thumbnail_url, photo_source_id: upload_id, updated_at: new Date().toISOString() })
        .eq("product_id", product_id);
    }
  }

  let clearQuery = supabase
    .from("photo_uploads")
    .update({ pending_thumbnail_overwrites: null })
    .eq("upload_id", upload_id);
  if (!admin) {
    clearQuery = clearQuery.eq("user_id", auth.user.id);
  }
  await clearQuery;

  return NextResponse.json({ ok: true });
}
