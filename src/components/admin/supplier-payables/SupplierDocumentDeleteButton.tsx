"use client";

import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { useState } from "react";
import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

type Props = {
  documentId: string;
  fileName?: string | null;
  compact?: boolean;
};

export default function SupplierDocumentDeleteButton({
  documentId,
  fileName,
  compact = false,
}: Props) {
  const router = useRouter();
  const [deleting, setDeleting] = useState(false);

  async function removeDocument() {
    const confirmed = window.confirm(
      fileName
        ? `Delete "${fileName}"? The stored file will also be permanently removed. This cannot be undone.`
        : "Delete this supplier document? The stored file will also be permanently removed. This cannot be undone.",
    );

    if (!confirmed || deleting) return;

    setDeleting(true);

    try {
      const response = await fetch(
        `/api/admin/finance/documents/${documentId}`,
        { method: "DELETE" },
      );

      const data = (await response.json().catch(() => null)) as
        | { success?: boolean; error?: string }
        | null;

      if (!response.ok || !data?.success) {
        throw new Error(
          data?.error || "Failed to delete supplier document.",
        );
      }

      toast.success("Supplier document removed.");
      router.refresh();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Failed to delete supplier document.",
      );
    } finally {
      setDeleting(false);
    }
  }

  return (
    <button
      type="button"
      onClick={removeDocument}
      disabled={deleting}
      className={actionButtonClass("danger") + (compact ? " !text-xs" : "")}
    >
      <Trash2 className="h-4 w-4" />
      {deleting ? "Removing..." : "Remove"}
    </button>
  );
}
