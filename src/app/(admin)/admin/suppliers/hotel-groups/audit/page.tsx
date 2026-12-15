"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { z } from "zod";

const eventTypes = [
  "GROUP_CREATED",
  "GROUP_UPDATED",
  "HOTEL_ASSIGNED",
  "HOTEL_UNASSIGNED",
  "HOTEL_GROUP_CHANGED",
] as const;

const eventSchema = z.object({
  id: z.string(),
  actorId: z.string(),
  eventType: z.enum(eventTypes),
  targetType: z.enum(["HOTEL", "HOTEL_GROUP"]),
  targetId: z.string(),
  targetName: z.string(),
  previousValues: z.unknown().nullable(),
  newValues: z.unknown().nullable(),
  createdAt: z.string().datetime(),
  actor: z.object({
    id: z.string(),
    fullName: z.string().nullable(),
    email: z.string(),
  }).nullable(),
});

const responseSchema = z.object({
  events: z.array(eventSchema).max(50),
  page: z.number().int(),
  pageSize: z.number().int(),
  hasMore: z.boolean(),
  readOnly: z.literal(true),
});

const groupsSchema = z.object({
  groups: z.array(z.object({
    id: z.string(),
    name: z.string(),
  })).max(100),
  truncated: z.boolean(),
  automaticAction: z.literal(false),
});

type AuditEvent = z.infer<typeof eventSchema>;

type Filters = {
  groupId: string;
  targetName: string;
  targetId: string;
  actorSearch: string;
  eventType: string;
  targetType: string;
  from: string;
  to: string;
};

const emptyFilters: Filters = {
  groupId: "",
  targetName: "",
  targetId: "",
  actorSearch: "",
  eventType: "",
  targetType: "",
  from: "",
  to: "",
};

async function requestJson(
  url: string,
  init?: RequestInit,
): Promise<unknown> {
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
  });

  const result: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const parsed = z.object({
      error: z.string().max(500),
    }).safeParse(result);

    throw new Error(
      parsed.success
        ? parsed.data.error
        : "Audit History request failed.",
    );
  }

  return result;
}

async function loadGroups(
  search: string,
  signal?: AbortSignal,
) {
  const result = groupsSchema.safeParse(
    await requestJson("/api/admin/hotel-groups", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "LIST",
        search,
      }),
      signal,
    }),
  );

  if (!result.success) {
    throw new Error("Hotel Group list could not be verified.");
  }

  return result.data;
}

async function loadAudit(
  page: number,
  filters: Filters,
  signal?: AbortSignal,
) {
  const params = new URLSearchParams();

  params.set("page", String(page));
  params.set("pageSize", "30");

  for (const [key, value] of Object.entries(filters)) {
    if (value.trim()) {
      params.set(key, value.trim());
    }
  }

  const result = responseSchema.safeParse(
    await requestJson(
      `/api/admin/hotel-groups/audit?${params.toString()}`,
      { signal },
    ),
  );

  if (!result.success) {
    throw new Error("Audit History response could not be verified.");
  }

  return result.data;
}

function formatValues(value: unknown) {
  if (value === null || value === undefined) {
    return "No previous information";
  }

  return JSON.stringify(value, null, 2);
}

function formatDate(value: string) {
  return new Date(value).toISOString().replace("T", " ").slice(0, 23) + " UTC";
}

function eventLabel(value: AuditEvent["eventType"]) {
  const labels: Record<AuditEvent["eventType"], string> = {
    GROUP_CREATED: "Hotel Group registered",
    GROUP_UPDATED: "Hotel Group amended",
    HOTEL_ASSIGNED: "Hotel assigned to group",
    HOTEL_UNASSIGNED: "Hotel removed from group",
    HOTEL_GROUP_CHANGED: "Hotel group changed",
  };

  return labels[value];
}

function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : "An unexpected error occurred.";
}

export default function HotelGroupAuditPage() {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [groups, setGroups] = useState<
    { id: string; name: string }[]
  >([]);

  const [draft, setDraft] = useState<Filters>({ ...emptyFilters });
  const [applied, setApplied] = useState<Filters>({ ...emptyFilters });

  const [groupSearch, setGroupSearch] = useState("");
  const [groupTruncated, setGroupTruncated] = useState(false);
  const [groupBusy, setGroupBusy] = useState(false);

  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    void loadGroups("", controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setGroups(result.groups);
        setGroupTruncated(result.truncated);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setError(errorMessage(error));
        }
      });

    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    setBusy(true);
    setError("");

    void loadAudit(page, applied, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setEvents(result.events);
        setHasMore(result.hasMore);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setEvents([]);
          setHasMore(false);
          setError(errorMessage(error));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setBusy(false);
        }
      });

    return () => controller.abort();
  }, [page, applied, refreshKey]);

  function updateFilter(key: keyof Filters, value: string) {
    setDraft((previous) => ({
      ...previous,
      [key]: value,
    }));
  }

  function applyFilters(event: React.FormEvent) {
    event.preventDefault();
    setPage(1);
    setApplied({ ...draft });
    setRefreshKey((value) => value + 1);
  }

  function clearFilters() {
    setDraft({ ...emptyFilters });
    setApplied({ ...emptyFilters });
    setPage(1);
    setRefreshKey((value) => value + 1);
  }

  async function findGroups() {
    setGroupBusy(true);
    setError("");

    try {
      const result = await loadGroups(groupSearch.trim());
      setGroups(result.groups);
      setGroupTruncated(result.truncated);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setGroupBusy(false);
    }
  }

  const inputClass =
    "mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm";

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6">
      <div className="space-y-2">
        <Link
          href="/admin/suppliers/hotel-groups"
          className="text-sm font-semibold text-[#001F3F] underline"
        >
          Back to Hotel Groups / Chains
        </Link>

        <h1 className="text-3xl font-bold text-slate-950">
          Hotel Group Audit History
        </h1>

        <p className="text-sm text-slate-600">
          Review the history of Hotel Group registrations,
          amendments and individual hotel affiliations.
          All records are read-only.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          {error}
        </div>
      )}

      <form
        onSubmit={applyFilters}
        className="space-y-4 rounded-2xl border bg-white p-6"
      >
        <h2 className="text-lg font-bold">Search and filter history</h2>

        <div className="grid gap-4 md:grid-cols-2">
          <label className="text-sm font-medium">
            Search Hotel Group
            <div className="flex gap-2">
              <input
                value={groupSearch}
                maxLength={160}
                onChange={(event) => setGroupSearch(event.target.value)}
                className={inputClass}
                placeholder="Group name..."
              />
              <button
                type="button"
                disabled={groupBusy}
                onClick={() => void findGroups()}
                className="mt-1 rounded-xl border px-3 text-sm font-semibold disabled:opacity-50"
              >
                Find
              </button>
            </div>
          </label>

          <label className="text-sm font-medium">
            Hotel Group / Chain
            <select
              value={draft.groupId}
              onChange={(event) => updateFilter("groupId", event.target.value)}
              className={inputClass}
            >
              <option value="">All groups</option>
              {draft.groupId &&
                !groups.some((group) => group.id === draft.groupId) && (
                  <option value={draft.groupId}>
                    Selected group ({draft.groupId})
                  </option>
                )}
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name}
                </option>
              ))}
            </select>
          </label>

          <label className="text-sm font-medium">
            Hotel name
            <input
              value={draft.targetName}
              maxLength={160}
              onChange={(event) => updateFilter("targetName", event.target.value)}
              className={inputClass}
              placeholder="Hotel Regina..."
            />
          </label>

          <label className="text-sm font-medium">
            Hotel or record ID
            <input
              value={draft.targetId}
              maxLength={100}
              onChange={(event) => updateFilter("targetId", event.target.value)}
              className={inputClass}
              placeholder="Record ID..."
            />
          </label>

          <label className="text-sm font-medium">
            Administrator name or email
            <input
              value={draft.actorSearch}
              maxLength={160}
              onChange={(event) => updateFilter("actorSearch", event.target.value)}
              className={inputClass}
              placeholder="Administrator..."
            />
          </label>

          <label className="text-sm font-medium">
            Event type
            <select
              value={draft.eventType}
              onChange={(event) => updateFilter("eventType", event.target.value)}
              className={inputClass}
            >
              <option value="">All events</option>
              {eventTypes.map((type) => (
                <option key={type} value={type}>
                  {eventLabel(type)}
                </option>
              ))}
            </select>
          </label>

          <label className="text-sm font-medium">
            Record type
            <select
              value={draft.targetType}
              onChange={(event) => updateFilter("targetType", event.target.value)}
              className={inputClass}
            >
              <option value="">All records</option>
              <option value="HOTEL">Individual hotels</option>
              <option value="HOTEL_GROUP">Hotel Groups</option>
            </select>
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm font-medium">
              From date (UTC)
              <input
                type="date"
                value={draft.from}
                onChange={(event) => updateFilter("from", event.target.value)}
                className={inputClass}
              />
            </label>

            <label className="text-sm font-medium">
              To date (UTC)
              <input
                type="date"
                value={draft.to}
                onChange={(event) => updateFilter("to", event.target.value)}
                className={inputClass}
              />
            </label>
          </div>
        </div>

        {groupTruncated && (
          <p className="text-xs text-amber-800">
            More than 100 groups exist. Search by group name to find additional groups.
          </p>
        )}

        <div className="flex flex-wrap gap-3">
          <button
            type="submit"
            className="rounded-xl bg-[#8B0000] px-5 py-2.5 text-sm font-semibold text-white"
          >
            Apply filters
          </button>

          <button
            type="button"
            onClick={clearFilters}
            className="rounded-xl border px-5 py-2.5 text-sm font-semibold"
          >
            Clear filters
          </button>
        </div>
      </form>

      <section className="space-y-4 rounded-2xl border bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold">Recorded activities</h2>
          <span className="rounded-full border px-3 py-1 text-xs font-semibold">
            Read-only
          </span>
        </div>

        {busy && (
          <p role="status" className="text-sm text-slate-500">
            Loading audit history...
          </p>
        )}

        {!busy && events.length === 0 && !error && (
          <p className="text-sm text-slate-600">
            No matching audit events found.
          </p>
        )}

        {!busy && events.map((item) => (
          <article
            key={item.id}
            className="space-y-3 rounded-xl border p-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <span className="text-xs font-bold tracking-wide text-[#8B0000]">
                  {item.eventType}
                </span>
                <h3 className="font-semibold text-slate-950">
                  {eventLabel(item.eventType)}
                </h3>
                <p className="text-sm text-slate-700">
                  {item.targetName}
                </p>
              </div>

              <span className="text-xs text-slate-500">
                {formatDate(item.createdAt)}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm">
                <strong>{item.actor?.fullName || "Administrator"}</strong>
                <p className="text-xs text-slate-500">
                  {item.actor?.email || item.actorId}
                </p>
              </div>

              <Link
                href={
                  item.targetType === "HOTEL"
                    ? `/admin/suppliers/${encodeURIComponent(item.targetId)}`
                    : "/admin/suppliers/hotel-groups"
                }
                className="text-sm font-semibold text-[#001F3F] underline"
              >
                Open related record
              </Link>
            </div>

            <details className="rounded-lg bg-slate-50 p-3">
              <summary className="cursor-pointer text-sm font-semibold">
                Compare previous and new information
              </summary>

              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <div className="min-w-0">
                  <h4 className="mb-2 text-xs font-bold uppercase text-slate-600">
                    Previous values
                  </h4>
                  <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-lg border bg-white p-3 text-xs">
                    {formatValues(item.previousValues)}
                  </pre>
                </div>

                <div className="min-w-0">
                  <h4 className="mb-2 text-xs font-bold uppercase text-slate-600">
                    New values
                  </h4>
                  <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-lg border bg-white p-3 text-xs">
                    {formatValues(item.newValues)}
                  </pre>
                </div>
              </div>
            </details>

            <p className="text-xs text-slate-400">
              Event ID: {item.id}
            </p>
          </article>
        ))}

        <div className="flex items-center justify-between border-t pt-4">
          <button
            type="button"
            disabled={busy || page <= 1}
            onClick={() => setPage((value) => Math.max(1, value - 1))}
            className="rounded-xl border px-4 py-2 text-sm font-semibold disabled:opacity-40"
          >
            Previous
          </button>

          <span className="text-sm text-slate-600">
            Page {page}
          </span>

          <button
            type="button"
            disabled={busy || !hasMore}
            onClick={() => setPage((value) => value + 1)}
            className="rounded-xl border px-4 py-2 text-sm font-semibold disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </section>
    </div>
  );
}