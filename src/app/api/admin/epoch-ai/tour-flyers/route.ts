import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { buildGloryToursFlyer } from "@/lib/epoch-ai/buildGloryToursFlyer";
import { flyerFilename, FLYER_BANNER_MAX_BYTES, tourFlyerSchema } from "@/lib/epoch-ai/tourFlyerDraft";
import { isRequestWithinLimit } from "@/lib/security/requestBodyLimit";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";

export const runtime = "nodejs";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const itineraryFilter = { not: null };

function errorResponse(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers });
}

export async function GET(request: Request) {
  const denied = await requireAdminApiAccess();
  if (denied) return denied;

  const params = new URL(request.url).searchParams;
  const id = params.get("id")?.trim();
  const q = params.get("q")?.trim().slice(0, 150) ?? "";
  try {
    if (id) {
      const tour = await db.tour.findUnique({
        where: { id },
        select: {
          title: true, destinations: true, itinerary: true, inclusions: true,
          mainImageUrl: true, imageUrl2: true, imageUrl3: true, imageUrl4: true,
        },
      });
      if (!tour?.itinerary?.trim()) return errorResponse("This tour has no saved itinerary.", 404);
      return NextResponse.json({ tour: {
        title: tour.title,
        destinations: tour.destinations.join(", "),
        itinerary: tour.itinerary,
        inclusions: tour.inclusions.join(". "),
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
  if (!(await isRequestWithinLimit(request, FLYER_BANNER_MAX_BYTES + 192 * 1024))) {
    return errorResponse("The flyer export is too large.", 413);
  }

  let form: FormData;
  let payload: unknown;
  try {
    form = await request.formData();
    const raw = form.get("flyer");
    if (typeof raw !== "string") return errorResponse("Flyer details are required.", 400);
    payload = JSON.parse(raw);
  } catch {
    return errorResponse("The flyer details could not be read.", 400);
  }

  const result = tourFlyerSchema.safeParse(payload);
  if (!result.success) return errorResponse(result.error.issues[0].message, 400);

  const photo = form.get("banner");
  if (!photo || typeof photo === "string" || photo.type !== "image/jpeg" || photo.size > FLYER_BANNER_MAX_BYTES) {
    return errorResponse("Add a destination banner to the flyer.", 400);
  }
  const banner = new Uint8Array(await photo.arrayBuffer());
  if (banner[0] !== 0xff || banner[1] !== 0xd8 || banner[2] !== 0xff) {
    return errorResponse("The destination banner must be a JPEG.", 400);
  }

  try {
    const document = await buildGloryToursFlyer(result.data, banner);
    return new Response(new Uint8Array(document), {
      headers: {
        ...headers,
        "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename="${flyerFilename(result.data.title)}"`,
      },
    });
  } catch (error) {
    console.error("EPOCH_TOUR_FLYER_EXPORT_ERROR", error instanceof Error ? error.name : "Unknown");
    return errorResponse("Could not prepare the Glory Tours Word flyer.", 500);
  }
}
