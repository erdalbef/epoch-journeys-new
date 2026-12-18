"use client";

import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import Link from "next/link";
import { useEffect, useState } from "react";
import { z } from "zod";

const groupSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/),
  name: z.string().min(1).max(160),
  website: z.string().nullable(),
  salesContactName: z.string().nullable(),
  salesEmail: z.string().nullable(),
  salesPhone: z.string().nullable(),
  notes: z.string().nullable(),
  updatedAt: z.string().datetime(),
  _count: z.object({
    suppliers: z.number().int().nonnegative(),
  }),
});

const listSchema = z.object({
  groups: z.array(groupSchema).max(100),
  truncated: z.boolean(),
  automaticAction: z.literal(false),
});

const saveSchema = z.object({
  success: z.literal(true),
  group: groupSchema,
  automaticAction: z.literal(false),
});

type Group = z.infer<typeof groupSchema>;

const emptyDraft = {
  name: "",
  website: "",
  salesContactName: "",
  salesEmail: "",
  salesPhone: "",
  notes: "",
};

type Draft = typeof emptyDraft;

const fields = [
  ["name", "Hotel Group / Chain name", 160, "text"],
  ["website", "Central website", 300, "url"],
  ["salesContactName", "Commercial contact", 160, "text"],
  ["salesEmail", "Central sales email", 254, "email"],
  ["salesPhone", "Central telephone", 50, "tel"],
] as const;

const inputClass =
  "mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm";

const buttonClass =
  "rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold disabled:opacity-50";

async function apiRequest(
  body: object,
  signal?: AbortSignal,
): Promise<unknown> {
  const response = await fetch("/api/admin/hotel-groups", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    body: JSON.stringify(body),
    signal,
  });

  const result: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const error = z.object({
      error: z.string().max(500),
    }).safeParse(result);

    throw new Error(
      error.success
        ? error.data.error
        : "Hotel Group request failed.",
    );
  }

  return result;
}

async function readGroups(
  search: string,
  signal?: AbortSignal,
) {
  const result = listSchema.safeParse(
    await apiRequest({ action: "LIST", search }, signal),
  );

  if (!result.success) {
    throw new Error("Unexpected Hotel Group list response.");
  }

  return result.data;
}

function nullable(value: string) {
  return value.trim() || null;
}

function message(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Unexpected Hotel Group error.";
}

export default function HotelGroupsPage() {
  const [groups, setGroups] = useState<Group[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const [search, setSearch] = useState("");

  const [editing, setEditing] = useState<Group | null>(null);
  const [draft, setDraft] = useState<Draft>({ ...emptyDraft });

  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    void readGroups("", controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setGroups(result.groups);
        setTruncated(result.truncated);
        setLoaded(true);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setError(message(error));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setBusy(false);
        }
      });

    return () => controller.abort();
  }, []);

  function resetForm() {
    setEditing(null);
    setDraft({ ...emptyDraft });
    setApproved(false);
  }

  function editGroup(group: Group) {
    setEditing(group);
    setDraft({
      name: group.name,
      website: group.website ?? "",
      salesContactName: group.salesContactName ?? "",
      salesEmail: group.salesEmail ?? "",
      salesPhone: group.salesPhone ?? "",
      notes: group.notes ?? "",
    });
    setApproved(false);
    setError("");
    setSuccess("");
  }

  function updateField(key: keyof Draft, value: string) {
    setDraft((previous) => ({
      ...previous,
      [key]: value,
    }));
    setApproved(false);
  }

  async function refreshGroups() {
    if (busy) return;

    setBusy(true);
    setError("");

    try {
      const result = await readGroups(search.trim());
      setGroups(result.groups);
      setTruncated(result.truncated);
      setLoaded(true);
    } catch (error) {
      setError(message(error));
      setLoaded(false);
      setGroups([]);
    } finally {
      setBusy(false);
    }
  }

  async function saveGroup(event: React.FormEvent) {
    event.preventDefault();

    if (busy || !approved || !draft.name.trim()) {
      return;
    }

    setBusy(true);
    setError("");
    setSuccess("");
    setApproved(false);

    const group = {
      name: draft.name.trim(),
      website: nullable(draft.website),
      salesContactName: nullable(draft.salesContactName),
      salesEmail: nullable(draft.salesEmail),
      salesPhone: nullable(draft.salesPhone),
      notes: nullable(draft.notes),
    };

    const input = editing
      ? {
          action: "UPDATE",
          approved: true,
          groupId: editing.id,
          expectedUpdatedAt: editing.updatedAt,
          group,
        }
      : {
          action: "CREATE",
          approved: true,
          group,
        };

    try {
      const result = saveSchema.safeParse(
        await apiRequest(input),
      );

      if (!result.success) {
        throw new Error("Save response could not be verified.");
      }

      const saved = result.data.group;

      resetForm();

      setSuccess(
        `${saved.name} was successfully ${editing ? "updated" : "registered"}.`,
      );

      setGroups([]);
      setLoaded(false);

      try {
        const refreshed = await readGroups(search.trim());
        setGroups(refreshed.groups);
        setTruncated(refreshed.truncated);
        setLoaded(true);
      } catch {
        setError("Group saved. Refresh the list to see current records.");
      }
    } catch (error) {
      setError(
        `${message(error)} Refresh the list before retrying.`,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <div>
        <Link
          href="/admin/suppliers"
          className="text-sm font-semibold text-[#001F3F]"
        >
          Back to Supplier CRM
        </Link>

        <h1 className="mt-3 text-3xl font-bold text-slate-950">
          Hotel Groups / Chains
        </h1>

        <p className="mt-2 text-sm text-slate-600">
          Manage shared commercial identities and central contacts.
          Individual hotels retain their own legal and financial records.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {error}
        </div>
      )}

      {success && (
        <div role="status" className="rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-800">
          {success}
        </div>
      )}

      <section className="space-y-4 rounded-2xl border bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold">Registered Hotel Groups</h2>
          <Link
            href="/admin/suppliers/hotel-groups/audit"
            className={actionButtonClass("review")}
          >
            Audit History
          </Link>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-48 flex-1 text-sm font-medium">
            Search group name
            <input
              value={search}
              maxLength={160}
              disabled={busy}
              onChange={(event) => setSearch(event.target.value)}
              className={inputClass}
            />
          </label>

          <button
            type="button"
            disabled={busy}
            onClick={() => void refreshGroups()}
            className={actionButtonClass("review")}
          >
            Search / Refresh
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => {
              resetForm();
              setError("");
              setSuccess("");
            }}
            className={actionButtonClass("review")}
          >
            New Group
          </button>
        </div>

        {busy && (
          <p role="status" className="text-sm text-slate-500">
            Processing...
          </p>
        )}

        {!busy && loaded && groups.length === 0 && (
          <p className="text-sm text-slate-600">
            No matching Hotel Groups registered.
          </p>
        )}

        {!busy && !loaded && (
          <p className="text-sm text-slate-600">
            Group list unavailable. Refresh to load current records.
          </p>
        )}

        {loaded && truncated && (
          <p className="text-sm text-amber-800">
            Showing the first 100 results. Refine the search.
          </p>
        )}

        {groups.map((group) => (
          <div
            key={group.id}
            className="flex flex-wrap items-center justify-between gap-4 border-t py-4"
          >
            <div className="min-w-0">
              <h3 className="font-semibold break-words">{group.name}</h3>
              <p className="text-sm text-slate-600">
                {group._count.suppliers} linked suppliers
              </p>
              <p className="break-all text-sm text-slate-600">
                {group.salesEmail || "Central sales email not recorded"}
              </p>
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={() => editGroup(group)}
              className={actionButtonClass("review")}
            >
              Edit
            </button>
          </div>
        ))}
      </section>

      <form
        onSubmit={saveGroup}
        className="space-y-4 rounded-2xl border bg-white p-6"
      >
        <h2 className="text-lg font-bold">
          {editing ? `Edit ${editing.name}` : "Register Hotel Group"}
        </h2>

        <fieldset disabled={busy} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            {fields.map(([key, label, limit, type]) => (
              <label key={key} className="text-sm font-medium">
                {label}{key === "name" ? " *" : ""}
                <input
                  type={type}
                  required={key === "name"}
                  maxLength={limit}
                  value={draft[key]}
                  onChange={(event) =>
                    updateField(key, event.target.value)
                  }
                  className={inputClass}
                />
              </label>
            ))}
          </div>

          <label className="block text-sm font-medium">
            Commercial notes
            <textarea
              maxLength={2000}
              value={draft.notes}
              onChange={(event) =>
                updateField("notes", event.target.value)
              }
              className={`${inputClass} min-h-24`}
            />
          </label>

          <p className="text-xs text-slate-600">
            Group affiliation does not establish legal ownership,
            invoicing authority or payment beneficiary identity.
          </p>

          <label className="flex items-start gap-3 rounded-xl border p-4 text-sm">
            <input
              type="checkbox"
              checked={approved}
              onChange={(event) =>
                setApproved(event.target.checked)
              }
            />
            I have reviewed and approve this Hotel Group information.
          </label>

          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={resetForm}
              className={actionButtonClass("secondary")}
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={busy || !approved || !draft.name.trim()}
              className={actionButtonClass("confirm")}
            >
              {editing
                ? "Approve & Save Group"
                : "Approve & Register Group"}
            </button>
          </div>
        </fieldset>
      </form>
    </div>
  );
}