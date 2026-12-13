/**
 * WORKAROUND: Process a single flyer page via Claude Vision.
 * Extracts products + bounding boxes, writes to flyer_page_products junction table.
 * This will be replaced once structured retailer data feeds are available.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { getDemandGroupFallback } from "@/lib/products/demand-group-fallback";
import { flyerRateLimit, generalRateLimit } from "@/lib/api/rate-limit";
import { CLAUDE_MODEL_MAIN, FLYER_CLAUDE_TIMEOUT_MS, routeDeadline } from "@/lib/api/config";
import { isAdminRequest, requireApiKey, requireSupabaseAdmin } from "@/lib/api/guards";
import { requireAiUser, enforceAiLimits, aiBudgetErrorResponse } from "@/lib/api/ai-guard";
import { callClaudeJSON } from "@/lib/api/claude-client";
import { validateStoragePhotoUrl } from "@/lib/api/photo-processing/validate-photo-url";
import { loadDemandGroups, loadDemandSubGroups, buildDemandGroupsAndSubGroupsPrompt } from "@/lib/categories/constants";
import {
  buildFlyerPdfPagePrompt,
  type ExtractedProduct,
} from "@/lib/api/photo-processing/prompts";
import {
  detectProductBoxes,
  matchBboxesToProducts,
} from "@/lib/api/photo-processing/gemini-detect";
import { normalizeName } from "@/lib/products/normalize";

import { fetchOpenFoodFacts } from "@/lib/products/open-food-facts";
import { findExistingProduct } from "@/lib/products/find-existing";
import { upsertProduct } from "@/lib/products/upsert-product";
import { getDefaultDemandGroupCode, getAktionsartikelDemandGroupCode } from "@/lib/products/default-category";
import { log } from "@/lib/utils/logger";

/** One flyer page = one 16k-token Claude PDF call (timeout {@link FLYER_CLAUDE_TIMEOUT_MS}). */
export const maxDuration = 300;

const processFlyerPageSchema = z.object({
  upload_id: z.string().min(1).max(100),
  flyer_id: z.string().min(1).max(100),
  page_number: z.number().int().min(1),
});

export async function POST(request: Request) {
  // Total budget for the Claude call incl. retries; leaves time for DB writes.
  const deadlineAt = routeDeadline(maxDuration);

  const apiKeyCheck = requireApiKey();
  if (apiKeyCheck instanceof NextResponse) return apiKeyCheck;

  // Flyer processing is an admin flow. Allowed callers: the admin (cookie,
  // with or without a Supabase session, e.g. the reprocess script) OR the
  // session user who uploaded the flyer (continuation loop in the flyer UI).
  const isAdmin = isAdminRequest(request);
  const access = await requireAiUser(request);
  if (access instanceof NextResponse) {
    // Admin without a Supabase session: only a 401 may be waived. 503 (no
    // Upstash in production) and 500 (auth misconfigured) still apply.
    if (!isAdmin || access.status !== 401) return access;
  }
  const user = access instanceof NextResponse ? null : access.user;
  if (!user && !isAdmin) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const limitSubject = user?.id ?? "admin";

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = processFlyerPageSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid input", details: parsed.error.flatten() },
      { status: 400 }
    );
  }
  const { upload_id, flyer_id, page_number } = parsed.data;

  // 20/min burst control + 60/h flyer budget, each per user and per IP.
  const limited = await enforceAiLimits(request, limitSubject, [generalRateLimit, flyerRateLimit]);
  if (limited) return limited;

  const supabase = requireSupabaseAdmin();
  if (supabase instanceof NextResponse) return supabase;

  const now = new Date().toISOString();

  const { data: uploadRow, error: uploadErr } = await supabase
    .from("photo_uploads")
    .select("upload_id, user_id, status, extracted_data, products_created, products_updated")
    .eq("upload_id", upload_id)
    .single();

  // Service-role client bypasses RLS: only the uploader or the admin may
  // continue processing. Missing and foreign uploads both return 404.
  const isUploader = user !== null && uploadRow?.user_id === user.id;
  if (uploadErr || !uploadRow || (!isUploader && !isAdmin)) {
    return NextResponse.json({ error: "Upload not found" }, { status: 404 });
  }

  const extracted = (uploadRow.extracted_data ?? {}) as {
    flyer_id?: string;
    total_pages?: number;
    pages_processed?: number;
    special_valid_from?: string;
    special_valid_to?: string;
  };
  if (extracted.flyer_id !== flyer_id || !extracted.total_pages) {
    return NextResponse.json({ error: "Upload not associated with this flyer" }, { status: 400 });
  }
  const totalPages = extracted.total_pages;
  const validFrom = extracted.special_valid_from ?? now.slice(0, 10);
  const validTo = extracted.special_valid_to ?? validFrom;

  if (page_number > totalPages) {
    return NextResponse.json({ error: "page_number exceeds total_pages" }, { status: 400 });
  }

  // Idempotency: skip if this page was already processed
  if (extracted.pages_processed != null && page_number <= extracted.pages_processed) {
    return NextResponse.json({
      ok: true,
      upload_id,
      flyer_id,
      page_number,
      pages_processed: extracted.pages_processed,
      total_pages: totalPages,
      products_created: 0,
      products_updated: 0,
      completed: extracted.pages_processed >= totalPages,
      skipped: true,
    });
  }

  const { data: flyerRow } = await supabase
    .from("flyers")
    .select("country")
    .eq("flyer_id", flyer_id)
    .single();
  const flyerCountry = flyerRow?.country === "AT" ? "AT" : "DE";

  const { data: pageRow, error: pageErr } = await supabase
    .from("flyer_pages")
    .select("page_id, image_url")
    .eq("flyer_id", flyer_id)
    .eq("page_number", page_number)
    .single();

  if (pageErr || !pageRow?.image_url) {
    return NextResponse.json({ error: "Flyer page or PDF URL not found" }, { status: 404 });
  }

  // The page PDF URL is written by process-flyer.ts, but it is fetched with
  // the server, so it must still be one of OUR public storage objects.
  try {
    validateStoragePhotoUrl(pageRow.image_url);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Invalid flyer page URL";
    return NextResponse.json({ error: msg }, { status: 400 });
  }

  let pdfBase64: string;
  try {
    const res = await fetch(pageRow.image_url, { redirect: "error" });
    if (!res.ok) throw new Error(`Fetch PDF: ${res.status}`);
    const buf = await res.arrayBuffer();
    pdfBase64 = Buffer.from(buf).toString("base64");
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Failed to fetch page PDF";
    log.error("[process-flyer-page] PDF fetch failed:", msg);
    return NextResponse.json({ error: "Internal error" }, { status: 502 });
  }

  const [groups, subGroups] = await Promise.all([
    loadDemandGroups(supabase),
    loadDemandSubGroups(supabase),
  ]);
  const demandGroupsBlock = buildDemandGroupsAndSubGroupsPrompt(groups, subGroups);
  const flyerPagePrompt = buildFlyerPdfPagePrompt(demandGroupsBlock);

  const [geminiBoxes, claudeResult] = await Promise.allSettled([
    detectProductBoxes(pdfBase64),
    callClaudeJSON<{ products?: ExtractedProduct[] }>({
      model: CLAUDE_MODEL_MAIN,
      max_tokens: 16384,
      timeoutMs: FLYER_CLAUDE_TIMEOUT_MS,
      deadlineAt,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "document",
              source: {
                type: "base64",
                media_type: "application/pdf",
                data: pdfBase64,
              },
            },
            { type: "text", text: flyerPagePrompt },
          ],
        },
      ],
    }),
  ]);

  if (claudeResult.status === "rejected") {
    // Cap/budget refusals are not upload failures: leave the upload retryable.
    const budget = aiBudgetErrorResponse(claudeResult.reason);
    if (budget) return budget;
    const msg = claudeResult.reason instanceof Error ? claudeResult.reason.message : "Claude failed";
    log.error("[process-flyer-page] Claude failed:", msg);
    await supabase
      .from("photo_uploads")
      .update({
        status: "error",
        error_message: `Seite ${page_number}: ${msg}`,
        processed_at: now,
      })
      .eq("upload_id", upload_id);
    return NextResponse.json({ error: "Internal error" }, { status: 502 });
  }

  const claudeJson = claudeResult.value;
  const products = Array.isArray(claudeJson.products) ? claudeJson.products : [];

  const boxes = geminiBoxes.status === "fulfilled" ? geminiBoxes.value : [];
  const bboxMap = matchBboxesToProducts(
    boxes,
    products.map((p) => (p.name || "").trim()).filter(Boolean),
  );
  let productsCreated = 0;
  let productsUpdated = 0;

  const defaultDemandGroupCode = getDefaultDemandGroupCode();
  const aktionDemandGroupCode = getAktionsartikelDemandGroupCode();

  await supabase
    .from("flyer_page_products")
    .delete()
    .eq("flyer_id", flyer_id)
    .eq("page_number", page_number);

  for (const p of products) {
    const name = (p.name || "").trim();
    if (!name) continue;

    const nameNorm = normalizeName(name);
    const ean = p.ean_barcode?.trim() || null;
    let offData: Awaited<ReturnType<typeof fetchOpenFoodFacts>> = null;
    if (ean) offData = await fetchOpenFoodFacts(ean);

    const articleNumber = p.article_number != null ? String(p.article_number).trim() || null : null;
    const price = typeof p.price === "number" ? p.price : null;
    const brand = (p.brand ?? offData?.brand ?? null)?.trim() || null;
    const displayName = (offData?.name ?? name).trim();
    const fallbackDemand = getDemandGroupFallback(displayName);
    const demandGroupCode = (p.demand_group_code?.trim() || null) ?? fallbackDemand?.demand_group ?? null;
    const demandSubGroup = (p.demand_sub_group?.trim() || null) ?? fallbackDemand?.demand_sub_group ?? null;
    const nameNormalized = normalizeName(displayName);
    const specialStart = p.special_start_date ?? validFrom;
    const specialEnd = p.special_end_date ?? validTo;

    const existing = await findExistingProduct(supabase, {
      article_number: articleNumber,
      ean_barcode: ean,
      name_normalized: nameNorm,
    }, {
      skipEan: true,
      fuzzy: true,
    });

    let resultProductId: string | null = null;

    if (existing) {
      const result = await upsertProduct(supabase, {
        name: displayName,
        name_normalized: nameNormalized,
        article_number: articleNumber,
        brand,
        price,
        ...(price != null ? { price_updated_at: now } : {}),
        ean_barcode: ean,
        ...(demandGroupCode != null ? { demand_group_code: demandGroupCode } : {}),
        demand_sub_group: demandSubGroup,
        ...(p.is_private_label != null ? { is_private_label: p.is_private_label } : {}),
        ...(p.is_seasonal === true ? { is_seasonal: true } : {}),
        special_start_date: specialStart,
        special_end_date: specialEnd,
      }, existing.product_id);
      if (result) {
        productsUpdated++;
        resultProductId = result.product_id;
      }
    } else {
      const assortmentType = p.assortment_type === "special_nonfood"
        ? "special_nonfood"
        : "special_food";
      const result = await upsertProduct(supabase, {
        name: displayName,
        name_normalized: nameNormalized,
        demand_group_code: demandGroupCode ?? aktionDemandGroupCode ?? defaultDemandGroupCode,
        article_number: articleNumber,
        brand,
        price,
        price_updated_at: price != null ? now : null,
        assortment_type: assortmentType,
        source: "import",
        ean_barcode: ean,
        demand_sub_group: demandSubGroup,
        special_start_date: specialStart,
        special_end_date: specialEnd,
        country: flyerCountry,
        is_private_label: p.is_private_label ?? null,
        is_seasonal: p.is_seasonal === true,
      });
      if (result) {
        productsCreated++;
        resultProductId = result.product_id;
      }
    }

    if (resultProductId) {
      const geminiBbox = bboxMap.get(name) ?? null;
      await supabase.from("flyer_page_products").upsert({
        flyer_id,
        page_number,
        product_id: resultProductId,
        price_in_flyer: price,
        bbox: geminiBbox
          ? { y_min: geminiBbox[0], x_min: geminiBbox[1], y_max: geminiBbox[2], x_max: geminiBbox[3] }
          : null,
      }, { onConflict: "flyer_id,page_number,product_id" });
    }
  }

  const prevCreated = Number((uploadRow as { products_created?: number }).products_created) || 0;
  const prevUpdated = Number((uploadRow as { products_updated?: number }).products_updated) || 0;
  const newExtracted = {
    ...extracted,
    pages_processed: Math.max(page_number, extracted.pages_processed ?? 0),
  };

  const isLastPage = page_number === totalPages;

  const { error: updateErr } = await supabase
    .from("photo_uploads")
    .update({
      extracted_data: newExtracted as unknown as Record<string, unknown>,
      products_created: prevCreated + productsCreated,
      products_updated: prevUpdated + productsUpdated,
      ...(isLastPage
        ? {
            status: "completed",
            processed_at: now,
            error_message: null,
          }
        : {}),
    })
    .eq("upload_id", upload_id);

  if (updateErr) {
    return NextResponse.json({ error: "Failed to update progress" }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    upload_id,
    flyer_id,
    page_number,
    pages_processed: page_number,
    total_pages: totalPages,
    products_created: productsCreated,
    products_updated: productsUpdated,
    completed: isLastPage,
  });
}
