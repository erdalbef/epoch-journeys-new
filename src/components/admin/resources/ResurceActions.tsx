"use client";

import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ResourceStatus } from "@prisma/client";

export default function ResourceActions({
  resourceId,
  title,
  status,
  editHref,
}: {
  resourceId: string;
  title: string;
  status: ResourceStatus;
  editHref: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function changeStatus(nextStatus: ResourceStatus) {
    setBusy(true);

    try {
      const response = await fetch(`/api/admin/resources/${resourceId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        window.alert(data?.error || "Could not update resource status.");
        return;
      }

      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function removeResource() {
    const confirmed = window.confirm(
      `Permanently delete \"${title}\"?\n\nThis removes the database record and the uploaded file. This cannot be undone.`,
    );

    if (!confirmed) return;

    setBusy(true);

    try {
      const response = await fetch(`/api/admin/resources/${resourceId}`, {
        method: "DELETE",
      });

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        window.alert(data?.error || "Could not delete resource.");
        return;
      }

      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Link
        href={editHref}
        className={actionButtonClass("review")}
      >
        Edit
      </Link>

      {status === ResourceStatus.ACTIVE ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => changeStatus(ResourceStatus.ARCHIVED)}
          className={actionButtonClass("attention")}
        >
          Archive
        </button>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => changeStatus(ResourceStatus.ACTIVE)}
          className={actionButtonClass("confirm")}
        >
          Restore
        </button>
      )}

      <button
        type="button"
        disabled={busy}
        onClick={removeResource}
        className={actionButtonClass("danger")}
      >
        Delete
      </button>
    </>
  );
}
