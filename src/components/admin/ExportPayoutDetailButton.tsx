"use client";

import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
type Props = {
  payoutId: string;
};

export function ExportPayoutDetailButton({ payoutId }: Props) {
  return (
    <a
      href={`/api/admin/payouts/${payoutId}/export`}
      className={actionButtonClass("review")}
    >
      Export Payout CSV
    </a>
  );
}