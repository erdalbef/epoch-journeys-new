"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { z } from "zod";

const recordId = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);

const groupSchema = z.object({
  id: recordId,
  name: z.string().min(1).max(160),
});

const affiliationSchema = z.object({
  supplier: z.object({
    id: recordId,
    name: z.string(),
    hotelGroupId: recordId.nullable(),
    updatedAt: z.string().datetime(),
    hotelGroup: groupSchema.nullable(),
  }),
  automaticAction: z.literal(false),
}).refine(({ supplier }) =>
  supplier.hotelGroupId === (supplier.hotelGroup?.id ?? null)
);

const listSchema = z.object({
  groups: z.array(groupSchema).max(100),
  truncated: z.boolean(),
  automaticAction: z.literal(false),
});

const saveSchema = z.object({
  success: z.literal(true),
  supplier: z.object({
    id: recordId,
    name: z.string(),
    hotelGroupId: recordId.nullable(),
    updatedAt: z.string().datetime(),
  }),
  automaticAction: z.literal(false),
});

type Affiliation = z.infer<typeof affiliationSchema>["supplier"];
type Group = z.infer<typeof groupSchema>;

async function request(
  body: object,
  signal?: AbortSignal,
): Promise<unknown> {
  const response = await fetch("/api/admin/hotel-groups", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(20000)])
      : AbortSignal.timeout(20000),
    body: JSON.stringify(body),
  });

  const result: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const parsed = z.object({
      error: z.string().max(500),
    }).safeParse(result);

    throw new Error(parsed.success
      ? parsed.data.error
      : "Hotel Group request failed.");
  }

  return result;
}

async function loadAffiliation(
  supplierId: string,
  signal?: AbortSignal,
) {
  const result = affiliationSchema.safeParse(
    await request({
      action: "GET_AFFILIATION",
      supplierId,
    }, signal),
  );

  if (!result.success || result.data.supplier.id !== supplierId) {
    throw new Error("Hotel affiliation response could not be verified.");
  }

  return result.data.supplier;
}

async function loadGroups(
  search: string,
  signal?: AbortSignal,
) {
  const result = listSchema.safeParse(
    await request({ action: "LIST", search }, signal),
  );

  if (!result.success) {
    throw new Error("Hotel Group list could not be verified.");
  }

  return result.data;
}

function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Hotel Group request failed.";
}

export default function HotelGroupAssignment({
  supplierId,
}: {
  supplierId: string;
}) {
  const router = useRouter();

  const [current, setCurrent] = useState<Affiliation | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [selected, setSelected] = useState("");
  const [search, setSearch] = useState("");
  const [truncated, setTruncated] = useState(false);

  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    setBusy(true);
    setCurrent(null);
    setApproved(false);

    void Promise.all([
      loadAffiliation(supplierId, controller.signal),
      loadGroups("", controller.signal),
    ]).then(([affiliation, list]) => {
      if (controller.signal.aborted) return;

      setCurrent(affiliation);
      setSelected(affiliation.hotelGroupId ?? "");
      setGroups(list.groups);
      setTruncated(list.truncated);
      setSearch("");
      setError("");
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setError(errorMessage(error));
      }
    }).finally(() => {
      if (!controller.signal.aborted) {
        setBusy(false);
      }
    });

    return () => controller.abort();
  }, [supplierId]);

  const options = current?.hotelGroup &&
    !groups.some((group) => group.id === current.hotelGroup?.id)
    ? [current.hotelGroup, ...groups]
    : groups;

  const changed = current !== null &&
    (selected || null) !== current.hotelGroupId;

  const selectionValid = selected === "" ||
    options.some((group) => group.id === selected);

  async function refresh() {
    if (busy) return;

    setBusy(true);
    setApproved(false);
    setCurrent(null);
    setError("");

    try {
      const [affiliation, list] = await Promise.all([
        loadAffiliation(supplierId),
        loadGroups(search.trim()),
      ]);

      setCurrent(affiliation);
      setSelected(affiliation.hotelGroupId ?? "");
      setGroups(list.groups);
      setTruncated(list.truncated);
    } catch (error) {
      setError(errorMessage(error));
      setGroups([]);
    } finally {
      setBusy(false);
    }
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();

    if (
      !current || current.id !== supplierId ||
      !approved || busy || !changed || !selectionValid
    ) return;

    setBusy(true);
    setApproved(false);
    setError("");
    setSuccess("");

    const proposedGroupId = selected || null;

    try {
      const result = saveSchema.safeParse(
        await request({
          action: "ASSIGN",
          approved: true,
          supplierId,
          hotelGroupId: proposedGroupId,
          expectedHotelGroupId: current.hotelGroupId,
          expectedUpdatedAt: current.updatedAt,
        }),
      );

      if (
        !result.success ||
        result.data.supplier.id !== supplierId ||
        result.data.supplier.hotelGroupId !== proposedGroupId
      ) {
        throw new Error("Assignment response could not be verified.");
      }

      setSuccess("Hotel Group affiliation saved.");
      setCurrent(null);

      const updated = await loadAffiliation(supplierId);

      setCurrent(updated);
      setSelected(updated.hotelGroupId ?? "");

      router.refresh();
    } catch (error) {
      setCurrent(null);
      setError(
        `${errorMessage(error)} Refresh before making another change.`,
      );
    } finally {
      setBusy(false);
    }
  }

  const inputClass =
    "mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm";

  return (
    <section className="space-y-4 rounded-2xl border bg-white p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold">Hotel Group / Chain</h2>

        <Link
          href="/admin/suppliers/hotel-groups"
          className="text-sm font-semibold text-[#001F3F] underline"
        >
          Manage Hotel Groups
        </Link>
      </div>

      <p className="text-sm text-slate-600">
        Current affiliation:{" "}
        <strong>
          {current
            ? current.hotelGroup?.name ?? "No group assigned"
            : "Not loaded"}
        </strong>
      </p>

      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}

      {success && (
        <p role="status" className="text-sm text-green-700">
          {success}
        </p>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-48 flex-1 text-sm font-medium">
          Search Hotel Groups
          <input
            maxLength={160}
            value={search}
            disabled={busy}
            onChange={(event) => setSearch(event.target.value)}
            className={inputClass}
          />
        </label>

        <button
          type="button"
          disabled={busy}
          onClick={() => void refresh()}
          className="rounded-xl border px-4 py-2.5 text-sm font-semibold disabled:opacity-50"
        >
          Search / Refresh
        </button>
      </div>

      {truncated && (
        <p className="text-xs text-amber-800">
          Showing the first 100 matches. Refine the search.
        </p>
      )}

      <form onSubmit={save} className="space-y-4">
        <fieldset disabled={busy || !current} className="space-y-4">
          <label className="block text-sm font-medium">
            Hotel Group / Chain
            <select
              value={selected}
              onChange={(event) => {
                setSelected(event.target.value);
                setApproved(false);
                setSuccess("");
              }}
              className={inputClass}
            >
              <option value="">No group assigned</option>

              {options.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name}
                </option>
              ))}
            </select>
          </label>

          <p className="text-xs text-slate-600">
            This affiliation is commercial information only.
            It does not establish legal ownership, invoicing
            authority or payment beneficiary identity.
          </p>

          <label className="flex items-start gap-3 rounded-xl border p-4 text-sm">
            <input
              type="checkbox"
              checked={approved}
              disabled={!changed || !selectionValid}
              onChange={(event) =>
                setApproved(event.target.checked)
              }
            />
            I have reviewed and approve this change in affiliation.
          </label>

          <button
            type="submit"
            disabled={
              busy || !current || !approved ||
              !changed || !selectionValid
            }
            className="rounded-xl bg-[#8B0000] px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
          >
            Approve & Save Affiliation
          </button>
        </fieldset>
      </form>

      {busy && (
        <p role="status" className="text-sm text-slate-500">
          Processing...
        </p>
      )}
    </section>
  );
}