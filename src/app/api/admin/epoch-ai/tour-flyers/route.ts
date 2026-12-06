import { randomUUID } from "node:crypto";
import { get, list, put } from "@vercel/blob";
import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { authOptions } from "@/lib/authOptions";
import { db } from "@/lib/db";
import { readWordDocument } from "@/lib/documents/readOfficeDocument";
import { buildGloryToursFlyer, condenseGloryItinerary, FlyerLayoutError } from "@/lib/epoch-ai/buildGloryToursFlyer";
import { MAX_SAVED_FLYER_BYTES, WORD_FLYER_TYPE } from "@/lib/epoch-ai/repeatTourFlyer";
import { flyerBannerCreditsSchema, flyerFilename, FLYER_BANNER_MAX_BYTES, tourFlyerSchema } from "@/lib/epoch-ai/tourFlyerDraft";
import { checkRateLimit } from "@/lib/rate-limit";
import { isTrustedEpochAiOrigin } from "@/lib/security/epochAiTrustedOrigin";
import { isRequestWithinLimit } from "@/lib/security/requestBodyLimit";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";

export const runtime = "nodejs";
export const maxDuration = 35;

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const itineraryFilter = { not: null };
const savedPrefix = "epoch-ai/tour-flyers/";
const savedKey = /^\d{13}-[a-f0-9-]{36}\/([a-z0-9-]{1,100}\.docx)$/;

function errorResponse(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers });
}

async function savedFlyers(params: URLSearchParams) {
  const key = params.get("savedKey");
  if (key !== null) {
    const filename = savedKey.exec(key)?.[1];
    if (!filename) return errorResponse("Invalid saved flyer.", 400);
    const file = await get(savedPrefix + key, { access: "private" });
    if (!file || file.statusCode !== 200) return errorResponse("Saved flyer not found.", 404);
    return new Response(file.stream, {
      headers: { ...headers, "Content-Type": WORD_FLYER_TYPE, "Content-Disposition": `attachment; filename="${filename}"` },
    });
  }
  const cursor = params.get("cursor") || undefined;
  const result = await list({ prefix: savedPrefix, limit: 25, cursor });
  const flyers = result.blobs.flatMap(({ pathname, uploadedAt }) => {
    const key = pathname.slice(savedPrefix.length);
    const filename = savedKey.exec(key)?.[1];
    return filename ? [{ key, filename, uploadedAt }] : [];
  });
  return NextResponse.json({ flyers, cursor: result.hasMore ? result.cursor : null }, { headers });
}

async function saveFlyer(request: Request) {
  if (!(await isRequestWithinLimit(request, MAX_SAVED_FLYER_BYTES + 16 * 1024))) {
    return errorResponse("Choose a Word flyer up to 4 MB.", 413);
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return errorResponse("Could not read the uploaded Word flyer.", 400);
  }
  const file = form.get("document");
  if (!(file instanceof File) || !/\.docx$/i.test(file.name) || !file.size || file.size > MAX_SAVED_FLYER_BYTES) {
    return errorResponse("Choose a Word .docx flyer up to 4 MB.", 400);
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  try {
    await readWordDocument(bytes);
  } catch {
    return errorResponse("Choose a readable Word .docx flyer.", 400);
  }
  const filename = file.name.toLowerCase().replace(/\.docx$/, "").normalize("NFKD").replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "-").slice(0, 90).replace(/^-+|-+$/g, "") || "glory-tours-flyer";
  const order = String(9_999_999_999_999 - Date.now()).padStart(13, "0");
  const key = `${order}-${randomUUID()}/${filename}.docx`;
  try {
    await put(savedPrefix + key, bytes, { access: "private", addRandomSuffix: false, contentType: WORD_FLYER_TYPE });
    return NextResponse.json({ key }, { status: 201, headers });
  } catch (error) {
    console.error("EPOCH_TOUR_FLYER_SAVE_ERROR", error instanceof Error ? error.name : "Unknown");
    return errorResponse("Could not save the flyer. You can still download the Word copy.", 503);
  }
}

export async function GET(request: Request) {
  const denied = await requireAdminApiAccess();
  if (denied) return denied;

  const params = new URL(request.url).searchParams;
  if (params.has("saved") || params.has("savedKey")) {
    try {
      return await savedFlyers(params);
    } catch (error) {
      console.error("EPOCH_TOUR_FLYER_LIBRARY_ERROR", error instanceof Error ? error.name : "Unknown");
      return errorResponse("Could not open Saved flyers. Try again shortly.", 503);
    }
  }
  const id = params.get("id")?.trim();
  const q = params.get("q")?.trim().slice(0, 150) ?? "";
  try {
    if (id) {
      const tour = await db.tour.findUnique({
        where: { id },
        select: {
          title: true, destinations: true, itinerary: true, inclusions: true, exclusions: true,
          mainImageUrl: true, imageUrl2: true, imageUrl3: true, imageUrl4: true,
        },
      });
      if (!tour?.itinerary?.trim()) return errorResponse("This tour has no saved itinerary.", 404);
      return NextResponse.json({ tour: {
        title: tour.title,
        destinations: tour.destinations.join(", "),
        itinerary: tour.itinerary,
        inclusions: tour.inclusions.join(". "),
        exclusions: tour.exclusions.join(". "),
        photos: [...new Set([tour.mainImageUrl, tour.imageUrl2, tour.imageUrl3, tour.imageUrl4].filter(Boolean))],
      } }, { headers });
    }

    const find = (query: string) => {
      const contains = { contains: query, mode: "insensitive" as const };
      return db.tour.findMany({
        where: {
          itinerary: itineraryFilter,
          NOT: { itinerary: "" },
          OR: query ? [
            { title: contains }, { tourCode: contains },
            { partnerTourAliases: { some: { isActive: true, partnerPackageName: contains } } },
          ] : undefined,
        },
        select: { id: true, title: true, tourCode: true, destinations: true },
        orderBy: { updatedAt: "desc" },
        take: 12,
      });
    };
    const exactSearch = await find(q);
    const shortQuery = q.replace(/^the\s+/i, "").replace(/\s+tour$/i, "").trim();
    const tours = !exactSearch.length && shortQuery && shortQuery !== q ? await find(shortQuery) : exactSearch;
    return NextResponse.json({ tours }, { headers });
  } catch (error) {
    console.error("EPOCH_TOUR_FLYER_SOURCE_ERROR", error instanceof Error ? error.name : "Unknown");
    return errorResponse("Could not load saved tours.", 500);
  }
}

export async function POST(request: Request) {
  const denied = await requireAdminApiAccess();
  if (denied) return denied;

  if (!request.headers.get("content-type")?.startsWith("multipart/form-data;")) {
    return errorResponse("Send the flyer as form data.", 415);
  }
  if (new URL(request.url).searchParams.has("save")) return saveFlyer(request);
  if (!(await isRequestWithinLimit(request, FLYER_BANNER_MAX_BYTES + 192 * 1024))) {
    return errorResponse("The flyer export is too large.", 413);
  }

  let form: FormData;
  let payload: unknown;
  let creditsPayload: unknown = [];
  try {
    form = await request.formData();
    const raw = form.get("flyer");
    if (typeof raw !== "string") return errorResponse("Flyer details are required.", 400);
    payload = JSON.parse(raw);
    const rawCredits = form.get("bannerCredits");
    if (rawCredits !== null) {
      if (typeof rawCredits !== "string" || rawCredits.length > 4096) return errorResponse("Banner photo credits are invalid.", 400);
      creditsPayload = JSON.parse(rawCredits);
    }
  } catch {
    return errorResponse("The flyer details could not be read.", 400);
  }

  const result = tourFlyerSchema.safeParse(payload);
  if (!result.success) return errorResponse(result.error.issues[0].message, 400);
  const credits = flyerBannerCreditsSchema.safeParse(creditsPayload);
  if (!credits.success) return errorResponse("Banner photo credits are invalid.", 400);

  const photo = form.get("banner");
  if (!photo || typeof photo === "string" || photo.type !== "image/jpeg" || photo.size > FLYER_BANNER_MAX_BYTES) {
    return errorResponse("Add a destination banner to the flyer.", 400);
  }
  const banner = new Uint8Array(await photo.arrayBuffer());
  if (banner[0] !== 0xff || banner[1] !== 0xd8 || banner[2] !== 0xff) {
    return errorResponse("The destination banner must be a JPEG.", 400);
  }

  try {
    let shortened = false;
    let document: Uint8Array;
    try {
      document = await buildGloryToursFlyer(result.data, banner, credits.data);
    } catch (error) {
      if (!(error instanceof FlyerLayoutError) || !error.canShortenItinerary) throw error;
      if (!isTrustedEpochAiOrigin(request.headers.get("origin"), process.env.NODE_ENV ?? "development",
        process.env.EPOCH_ALLOWED_ORIGINS ?? "")) throw error;
      const actor = (await getServerSession(authOptions))?.user?.id;
      if (!actor || !checkRateLimit(`epoch-ai-flyer-condense:${actor}`, 8, 10 * 60_000).allowed) throw error;
      const itinerary = await condenseGloryItinerary(result.data.itinerary, request.signal).catch(() => null);
      if (!itinerary) throw error;
      document = await buildGloryToursFlyer({ ...result.data, itinerary }, banner, credits.data);
      shortened = true;
    }
    return new Response(new Uint8Array(document), {
      headers: {
        ...headers,
        "X-Epoch-Flyer-Itinerary": shortened ? "shortened" : "original",
        "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename="${flyerFilename(result.data.title)}"`,
      },
    });
  } catch (error) {
    if (error instanceof FlyerLayoutError) return errorResponse(error.message, 422);
    console.error("EPOCH_TOUR_FLYER_EXPORT_ERROR", error instanceof Error ? error.name : "Unknown");
    return errorResponse("Could not prepare the Glory Tours Word flyer.", 500);
  }
}
