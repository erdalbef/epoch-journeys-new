"use client";

import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { useEffect, useState } from "react";
import { itineraryProcurementStays } from "@/lib/epoch-ai/hotelStayCities";
import { MAX_SAVED_FLYER_BYTES, type openRepeatTourFlyer } from "@/lib/epoch-ai/repeatTourFlyer";
import { flyerItinerary, FLYER_PHOTO_LICENSE, type FlyerBannerCredit, type TourFlyerDraft } from "@/lib/epoch-ai/tourFlyerDraft";

export const flyerEndpoint = "/api/admin/epoch-ai/tour-flyers";
export const flyerButton = "rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-50";
const input = "mt-1 w-full rounded-lg border border-slate-300 p-2 text-sm font-normal";
const section = "grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm";

async function responseError(response: Response, fallback: string) {
  const data = await response.json().catch(() => null);
  return new Error(data?.error || data?.message || fallback);
}

export function downloadFlyer(file: Blob, filename: string) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function saveWordFlyer(file: Blob, filename: string) {
  const body = new FormData();
  body.set("document", file, filename);
  const response = await fetch(`${flyerEndpoint}?save`, { method: "POST", body });
  if (!response.ok) throw await responseError(response, "Could not save the flyer.");
}

type SavedFlyer = { key: string; filename: string; uploadedAt: string };
type Source = { filename: string; file: Blob; flyer: Awaited<ReturnType<typeof openRepeatTourFlyer>> };

export function RepeatFlyer({ itinerary }: { itinerary: string }) {
  const [source, setSource] = useState<Source>();
  const [saved, setSaved] = useState<SavedFlyer[]>();
  const [cursor, setCursor] = useState<string>();
  const [startDate, setStartDate] = useState("");
  const [changes, setChanges] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [review, setReview] = useState<{ file: Blob; filename: string }>();
  const [sourceIsSaved, setSourceIsSaved] = useState(false);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await work();
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not prepare the flyer.");
    } finally {
      setBusy(false);
    }
  }

  async function openFile(file: Blob, filename: string, isSaved: boolean) {
    if (!/\.docx$/i.test(filename) || file.size > MAX_SAVED_FLYER_BYTES) {
      throw new Error("Choose a Word .docx flyer up to 4 MB.");
    }
    const { openRepeatTourFlyer } = await import("@/lib/epoch-ai/repeatTourFlyer");
    const flyer = await openRepeatTourFlyer(await file.arrayBuffer());
    setSource({ filename, file, flyer });
    setSourceIsSaved(isSaved);
    setStartDate(flyer.startDate);
    setChanges({});
    setReview(undefined);
  }

  async function loadSaved(next?: string) {
    const params = new URLSearchParams({ saved: "" });
    if (next) params.set("cursor", next);
    const response = await fetch(`${flyerEndpoint}?${params}`, { cache: "no-store" });
    if (!response.ok) throw await responseError(response, "Could not open Saved flyers.");
    const data: { flyers: SavedFlyer[]; cursor?: string } = await response.json();
    setSaved((previous) => next ? [...previous ?? [], ...data.flyers] : data.flyers);
    setCursor(data.cursor || undefined);
  }

  const differences = review && source ? source.flyer.changedDays(itinerary) : [];
  const updatedFields = source?.flyer.fields.filter(({ key, value }) => changes[key]?.trim() && changes[key].trim() !== value) ?? [];

  return (
    <div className={`mt-5 ${section}`}>
      <h3 className="font-semibold text-[#001F3F]">Repeat a tour</h3>
      <p>Start with a previous Glory Tours Word flyer. Choose the latest itinerary above to compare day-by-day text.</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-56 flex-1 font-medium">
          Upload previous Word flyer
          <input className={input} type="file" accept=".docx" disabled={busy} onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void run(() => openFile(file, file.name, false));
          }} />
        </label>
        <button type="button" className={actionButtonClass("review")} disabled={busy} onClick={() => void run(() => loadSaved())}>Open Saved flyers</button>
      </div>
      {saved && (
        <div className="rounded-lg border bg-white p-3">
          <h4 className="font-semibold">Saved flyers</h4>
          {!saved.length && <p className="mt-1">No Word flyers have been saved yet.</p>}
          {saved.length > 0 && <ul className="mt-1 divide-y">
            {saved.map(({ key, filename, uploadedAt }) => (
              <li key={key} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div><span className="break-all">{filename}</span>
                  <span className="ml-2 text-xs text-slate-500">{new Date(uploadedAt).toLocaleDateString()}</span></div>
                <button type="button" className={actionButtonClass("review")} disabled={busy} onClick={() => void run(async () => {
                  const params = new URLSearchParams({ savedKey: key });
                  const response = await fetch(`${flyerEndpoint}?${params}`, { cache: "no-store" });
                  if (!response.ok) throw await responseError(response, "Could not open this flyer.");
                  await openFile(await response.blob(), filename, true);
                })}>Use flyer</button>
              </li>
            ))}
          </ul>}
          {cursor && <button type="button" className={actionButtonClass("review")} disabled={busy} onClick={() => void run(() => loadSaved(cursor))}>Show older flyers</button>}
        </div>
      )}
      {source && <>
        <div className="flex flex-wrap items-center gap-3 border-t pt-3">
          <p className="break-all font-semibold">{source.filename}</p>
          {!sourceIsSaved && <button type="button" className={actionButtonClass("confirm")} disabled={busy} onClick={() => void run(async () => {
            await saveWordFlyer(source.file, source.filename);
            setSourceIsSaved(true);
            setStatus("Original added to Saved flyers.");
          })}>Save original flyer</button>}
          <button type="button" className={actionButtonClass("review")} disabled={busy} onClick={() => downloadFlyer(source.file, source.filename)}>Download original</button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="font-medium">Departure date
            <input type="date" className={input} value={startDate} disabled={busy} onChange={(event) => {
              setStartDate(event.target.value);
              setReview(undefined);
            }} />
          </label>
          {source.flyer.fields.map(({ key, label, value }) => (
            <label className="font-medium" key={key}>{label}
              <input className={input} value={changes[key] ?? ""} placeholder={value} maxLength={350} disabled={busy}
                onChange={(event) => {
                  setChanges({ ...changes, [key]: event.target.value });
                  setReview(undefined);
                }} />
            </label>
          ))}
        </div>
        <div><button type="button" className={actionButtonClass("review")} disabled={busy || !startDate} onClick={() => void run(async () => {
          const file = await source.flyer.revise(startDate, changes);
          const base = source.filename.replace(/(?:-\d{4}-\d{2}-\d{2})?\.docx$/i, "");
          setReview({ file, filename: `${base}-${startDate}.docx` });
        })}>Review revised flyer</button></div>
      </>}
      {review && source && <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-3">
        <h4 className="font-semibold">Review before downloading</h4>
        {startDate !== source.flyer.startDate && <p>Departure moved to {startDate}. The travel dates and daily headings have been updated.</p>}
        {updatedFields.length > 0 && <ul className="list-disc pl-5">
          {updatedFields.map(({ key, label }) => <li key={key}>{label} — {changes[key]}</li>)}
        </ul>}
        <p>Check the prices, discounts and payment deadlines before sharing. Blank edits use the original values.</p>
        {differences.length > 0 && <details open>
          <summary className="font-medium">Itinerary differences to review in Word</summary>
          <ul className="list-disc pl-5">{differences.map((difference) => <li key={difference}>{difference}</li>)}</ul>
          <p>The Word draft uses the original route text.</p>
        </details>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={actionButtonClass("review")} onClick={() => downloadFlyer(review.file, review.filename)}>Download revised Word flyer</button>
          <button type="button" className={actionButtonClass("confirm")} disabled={busy} onClick={() => void run(async () => {
            await saveWordFlyer(review.file, review.filename);
            setStatus("Revised Word flyer saved as a new copy.");
          })}>Save revised flyer</button>
        </div>
      </div>}
      {busy && <p role="status">Working on the flyer…</p>}
      {status && <p role="status">{status}</p>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
    </div>
  );
}

export type ReviewedBanner = { file: Blob; credits: FlyerBannerCredit[] };
type Photo = { place: string; urls: string[]; source: string; license: string; author: string; commonsPageId?: number };
type Candidate = { photo: Photo; image: HTMLImageElement; brightness: number };
type LoadPhoto = (source: string) => Promise<HTMLImageElement>;
type CommonsImage = {
  index: number;
  pageid: number;
  title: string;
  imageinfo?: {
    mime?: string; url?: string; thumburl?: string; descriptionurl?: string; size?: number;
    width?: number; height?: number; extmetadata?: Record<string, { value?: string }>;
  }[];
};

function httpsFrom(value: string | undefined, host: string) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.origin === `https://${host}` ? url.href : null;
  } catch {
    return null;
  }
}

function metadataText(value: string | undefined) {
  if (!value) return "";
  const template = document.createElement("template");
  template.innerHTML = value;
  return (template.content.textContent ?? "").replace(/\s+/g, " ").trim();
}

function commonsPhoto(place: string, page: CommonsImage): Photo | null {
  const info = page.imageinfo?.[0];
  const metadata = info?.extmetadata;
  const license = metadata?.LicenseShortName?.value?.trim();
  if (!license || !info || !["image/jpeg", "image/png", "image/webp"].includes(info.mime ?? "") ||
      (info.width ?? 0) < 750 || (info.height ?? 0) < 350 ||
      metadataText(metadata?.Restrictions?.value) ||
      /\b(map|flag|logo|drawing|portrait|illustration|stamp|emblem|coat of arms)\b/i.test(page.title)) return null;

  const source = httpsFrom(info.descriptionurl, "commons.wikimedia.org");
  const original = (info.size ?? Infinity) <= 6 * 1024 * 1024 ? httpsFrom(info.url, "upload.wikimedia.org") : null;
  const urls = [...new Set([httpsFrom(info.thumburl, "upload.wikimedia.org"), original].filter((url): url is string => Boolean(url)))];
  if (!source || !urls.length) return null;

  const artist = metadataText(metadata?.Artist?.value);
  if (/^(?:CC0(?: 1\.0)?|Public domain)$/i.test(license)) {
    return { place, urls, source, license, author: artist || "See source" };
  }

  const licenseUrl = httpsFrom(metadata?.LicenseUrl?.value, "creativecommons.org");
  if (license !== "CC BY 4.0" || (licenseUrl !== FLYER_PHOTO_LICENSE && licenseUrl + "/" !== FLYER_PHOTO_LICENSE)) return null;
  const author = metadataText(metadata?.Attribution?.value) || artist;
  if (!author || /^(?:unknown|anonymous|not provided)$/i.test(author) || author.length > 64 ||
      !Number.isSafeInteger(page.pageid) || page.pageid < 1) return null;
  return {
    place, urls, source, license, author, commonsPageId: page.pageid,
  };
}

async function commonsPhotos(place: string, licenseFilter: string) {
  const query = new URLSearchParams({
    action: "query", generator: "search", gsrnamespace: "6", gsrlimit: "32",
    gsrsearch: `${place} filetype:bitmap${licenseFilter}`,
    prop: "imageinfo", iiprop: "url|mime|size|extmetadata", iiurlwidth: "960",
    iiextmetadatafilter: "LicenseShortName|LicenseUrl|Artist|Attribution|Restrictions",
    format: "json", formatversion: "2", origin: "*",
  });
  const response = await fetch(`https://commons.wikimedia.org/w/api.php?${query}`, {
    credentials: "omit", signal: AbortSignal.timeout(10000),
    headers: { "Api-User-Agent": "EpochJourneysTourFlyers/1.0 (https://www.epochjourneys.com)" },
  });
  if (!response.ok) throw new Error("Could not reach Wikimedia Commons.");
  const data: { error?: unknown; query?: { pages?: CommonsImage[] } } = await response.json();
  if (data.error) throw new Error("Wikimedia Commons could not complete the photo search.");
  const rank = ({ title, index }: CommonsImage) =>
    index - (/panoram|cityscape|skyline|view|old town|waterfront|harbou?r|\bbay\b/i.test(title) ? 15 : 0)
      + (/night|sunset|dusk|twilight|evening|nocturn/i.test(title) ? 18 : 0);
  return (data.query?.pages ?? []).sort((left, right) => rank(left) - rank(right)).flatMap((page) => {
    const photo = commonsPhoto(place, page);
    return photo ? [photo] : [];
  });
}

function photoBrightness(image: HTMLImageElement) {
  try {
    const sample = document.createElement("canvas");
    sample.width = 24;
    sample.height = 16;
    const context = sample.getContext("2d");
    if (!context) return 0.5;
    context.drawImage(image, 0, 0, sample.width, sample.height);
    const { data } = context.getImageData(0, 0, sample.width, sample.height);
    let light = 0;
    for (let index = 0; index < data.length; index += 4) {
      light += data[index] * 0.2126 + data[index + 1] * 0.7152 + data[index + 2] * 0.0722;
    }
    return light / (sample.width * sample.height * 255);
  } catch {
    return 0.5;
  }
}

async function loadCandidate(photo: Photo, loadPhoto: LoadPhoto): Promise<Candidate | null> {
  for (const url of photo.urls) {
    const image = await loadPhoto(url).catch(() => null);
    if (image) return { photo, image, brightness: photoBrightness(image) };
  }
  return null;
}

async function findPhotos(place: string, loadPhoto: LoadPhoto, excluded: string[] = [], count = 1) {
  const seen = new Set(excluded);
  const candidates: Candidate[] = [];
  let matches = 0;
  let successfulSearch = false;
  for (const filter of [" incategory:CC-BY-4.0", ""]) {
    const photos = await commonsPhotos(place, filter).catch(() => null);
    if (!photos) continue;
    successfulSearch = true;
    const batch = photos.filter(({ source }) => !seen.has(source)).slice(0, count === 1 ? 3 : 5);
    batch.forEach(({ source }) => seen.add(source));
    matches += batch.length;
    const loaded = await Promise.all(batch.map((photo) => loadCandidate(photo, loadPhoto)));
    candidates.push(...loaded.filter((candidate): candidate is Candidate => candidate !== null));
    if (candidates.length >= count && candidates.some(({ brightness }) => brightness >= 0.46)) break;
  }
  // Prefer well-lit images and use the search order to break close results.
  const ranked = candidates.map((candidate, index) => ({
    candidate, rank: index - 12 * candidate.brightness,
  })).sort((a, b) => a.rank - b.rank);
  return {
    candidates: ranked.slice(0, count).map(({ candidate }) => candidate),
    issue: !successfulSearch ? "photo service unavailable" : matches ? "photo files failed to load" : "no eligible photos",
  };
}

function photoLocations(draft: TourFlyerDraft) {
  const cities = [...new Set(itineraryProcurementStays(draft.itinerary, draft.destinations.split(",")).map(({ city }) => city).filter(Boolean))];
  const locations = cities.length ? cities : draft.destinations.split(/[,;\n]/).map((place) => place.trim()).filter(Boolean);
  if (locations.length <= 4) return locations.join("\n");
  return Array.from({ length: 4 }, (_, index) => locations[Math.round(index * (locations.length - 1) / 3)]).join("\n");
}

function catholicLandmark(draft: TourFlyerDraft) {
  const locations = photoLocations(draft).split("\n").filter(Boolean);
  for (const { heading, body } of flyerItinerary(draft.itinerary)) {
    const memorial = /\b(?:Memorial House of Mother Teresa|Mother Teresa(?:['’]s)? Memorial House)\b/i.exec(body)?.[0];
    const venue = /\bMass at (?:the )?((?:Sts?\.|[\p{L}\p{M}\p{N} ’'–-]){4,85})/iu.exec(body)?.[1]
      .split(/\s+(?:followed by|before|where|then|and (?:continue|visit|transfer|return))\b/i)[0].trim();
    const site = memorial || (venue && /\b(cathedral|basilica|church|shrine|abbey|chapel|monastery)\b/i.test(venue) &&
      !/^(?:a|another|local|hotel|parish)\b/i.test(venue) ? venue : "");
    if (site) {
      const city = locations.find((location) => heading.toLowerCase().includes(location.toLowerCase()));
      return city && !site.toLowerCase().includes(city.toLowerCase()) ? `${site}, ${city}` : site;
    }
  }
  return "";
}

export function DestinationBanner({ draft, loadPhoto, composeBanner, approvedFile, onBannerChange }: {
  draft: TourFlyerDraft;
  loadPhoto: LoadPhoto;
  composeBanner: (photos: HTMLImageElement[]) => Promise<Blob>;
  approvedFile?: Blob;
  onBannerChange: (banner: ReviewedBanner | undefined) => void;
}) {
  const [places, setPlaces] = useState(() => photoLocations(draft));
  const [landmark, setLandmark] = useState(() => catholicLandmark(draft));
  const [proposal, setProposal] = useState<{ file: Blob; panels: Candidate[]; missing: string[] }>();
  const [alternatives, setAlternatives] = useState<{ panel: number; query: string; choices: Candidate[]; shown: string[]; message?: string }>();
  const [preview, setPreview] = useState("");
  const approved = !!proposal && proposal.file === approvedFile;
  const [error, setError] = useState("");
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (!proposal) return;
    const url = URL.createObjectURL(proposal.file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [proposal]);

  async function search() {
    const requested = [...new Set(places.split(/\n|;/).map((place) => place.trim()).filter(Boolean))];
    const catholicSite = landmark.trim();
    const queries = [...new Set([...(catholicSite ? [catholicSite] : []), ...requested])];
    if (!queries.length || requested.length > 4) {
      setError("Enter a Catholic site or up to four destinations, one on each line.");
      return;
    }
    setSearching(true);
    setError("");
    setProposal(undefined);
    setAlternatives(undefined);
    onBannerChange(undefined);
    try {
      const results = await Promise.all(queries.map((place) => findPhotos(place, loadPhoto)));
      const selected: Candidate[] = [];
      const used = new Set<string>();
      const missing: string[] = [];
      for (const [index, result] of results.entries()) {
        const candidate = result.candidates[0];
        if (!candidate || used.has(candidate.photo.source)) {
          missing.push(`${queries[index]} (${candidate ? "same photo as another stop" : result.issue})`);
          continue;
        }
        used.add(candidate.photo.source);
        selected.push(candidate);
      }
      if (!selected.length) {
        throw new Error(`Could not make a banner. ${missing.join("; ")}. Try a specific landmark or add your own approved photos.`);
      }
      // Give the pilgrimage site a panel between broader destination views.
      if (selected[0].photo.place === catholicSite && selected.length > 1) {
        const [first, second] = selected;
        [selected[0], selected[1]] = [second, first];
      }
      const panels = selected.length > 4 ? [...selected.slice(0, 3), selected.at(-1)!] : selected;
      const file = await composeBanner(panels.map(({ image }) => image));
      setProposal({ file, panels, missing });
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not find destination photos.");
    } finally {
      setSearching(false);
    }
  }

  async function searchAlternatives(panel: number, query: string, shown: string[] = []) {
    if (!proposal || !query.trim()) return;
    setSearching(true);
    setError("");
    setAlternatives({ panel, query, choices: [], shown });
    try {
      const excluded = [...proposal.panels.map(({ photo }) => photo.source), ...shown];
      const { candidates, issue } = await findPhotos(query.trim(), loadPhoto, excluded, 3);
      setAlternatives({
        panel, query, choices: candidates, shown: [...shown, ...candidates.map(({ photo }) => photo.source)],
        message: candidates.length ? undefined : `No new photos for this search (${issue}). Try a different landmark or city.`,
      });
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not find alternative photos.");
    } finally {
      setSearching(false);
    }
  }

  async function replacePhoto(panel: number, choice: Candidate) {
    if (!proposal) return;
    setSearching(true);
    setError("");
    try {
      const panels = proposal.panels.map((candidate, index) => index === panel ? choice : candidate);
      const file = await composeBanner(panels.map(({ image }) => image));
      setProposal({ ...proposal, panels, file });
      setAlternatives(undefined);
      onBannerChange(undefined);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not update the banner.");
    } finally {
      setSearching(false);
    }
  }

  return <div className={`sm:col-span-2 ${section}`}>
    <label className="font-semibold text-[#001F3F]">Find photos for a destination banner
      <textarea className={input} rows={3} value={places} maxLength={300} disabled={searching}
        placeholder="One destination or city per line" onChange={(event) => {
          setPlaces(event.target.value); setProposal(undefined); setAlternatives(undefined); onBannerChange(undefined);
        }} />
    </label>
    <label className="font-medium">Catholic site to feature
      <input className={input} value={landmark} maxLength={140} disabled={searching}
        placeholder="Church, shrine or other pilgrimage site" onChange={(event) => {
          setLandmark(event.target.value); setProposal(undefined); setAlternatives(undefined); onBannerChange(undefined);
        }} />
    </label>
    <div><button type="button" className={actionButtonClass("review")} disabled={searching || (!places.trim() && !landmark.trim())} onClick={() => void search()}>
      {searching ? "Finding photos…" : "Find photos and make banner"}
    </button></div>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {proposal && preview && <>
      {/* This object URL is a local, user-reviewable JPEG. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={preview} width="1780" height="312" className="w-full rounded-lg" alt="Proposed destination banner" />
      {proposal.missing.length > 0 && <p>Photos unavailable for {proposal.missing.join(", ")}.</p>}
      <ul className="space-y-2">
        {proposal.panels.map(({ photo }, panel) => <li key={photo.source} className="flex flex-wrap items-center justify-between gap-2">
          <span>{photo.place} · {photo.author} · {photo.license} · <a className="underline" href={photo.source} target="_blank" rel="noreferrer">Source and license</a></span>
          <button type="button" className={actionButtonClass("review")} disabled={searching}
            onClick={() => void searchAlternatives(panel, photo.place)}>Find alternatives for {photo.place}</button>
        </li>)}
      </ul>
      {alternatives && <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-3">
        <label className="font-medium">Alternative photo search
          <input className={input} value={alternatives.query} maxLength={140} disabled={searching}
            onChange={(event) => setAlternatives({ ...alternatives, query: event.target.value, choices: [], shown: [], message: undefined })} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={actionButtonClass("review")} disabled={searching || !alternatives.query.trim()}
            onClick={() => void searchAlternatives(alternatives.panel, alternatives.query, alternatives.shown)}>
            {searching ? "Finding photos…" : alternatives.shown.length ? "Find more alternatives" : "Search alternatives"}
          </button>
          <button type="button" className={actionButtonClass("secondary")} disabled={searching} onClick={() => setAlternatives(undefined)}>Close alternatives</button>
        </div>
        {alternatives.message && <p role="status">{alternatives.message}</p>}
        {!!alternatives.choices.length && <ul className="grid gap-3 sm:grid-cols-3">
          {alternatives.choices.map((choice, index) => <li key={choice.photo.source} className="space-y-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={choice.image.src} alt={`Alternative ${index + 1} for ${choice.photo.place}`} className="aspect-video w-full rounded object-cover" />
            <a className="block text-xs underline" href={choice.photo.source} target="_blank" rel="noreferrer">
              {choice.photo.author} · {choice.photo.license}
            </a>
            <button type="button" className={actionButtonClass("review")} disabled={searching}
              onClick={() => void replacePhoto(alternatives.panel, choice)}>Use alternative {index + 1}</button>
          </li>)}
        </ul>}
      </div>}
      <div><button type="button" className={actionButtonClass("review")} disabled={approved || searching} onClick={() => {
        const credits = proposal.panels.flatMap(({ photo }, index) => photo.commonsPageId
          ? [{ panel: index + 1, author: photo.author, commonsPageId: photo.commonsPageId }] : []);
        onBannerChange({ file: proposal.file, credits });
      }}>{approved ? "Banner selected" : "Use this banner"}</button></div>
    </>}
  </div>;
}
