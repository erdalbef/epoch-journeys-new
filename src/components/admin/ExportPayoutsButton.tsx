"use client";

import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
export function ExportPayoutsButton() {
  function handleExport() {
    window.location.href = "/api/admin/payouts/export";
  }

  return (
    <button
      type="button"
      onClick={handleExport}
      className={actionButtonClass("review")}
    >
      Export CSV
    </button>
  );
}