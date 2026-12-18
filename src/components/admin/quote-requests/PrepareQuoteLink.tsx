import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import Link from "next/link";

export default function PrepareQuoteLink({ requestId, draftId }: { requestId: string; draftId?: string }) {
  return (
    <Link
      href={draftId ? `/admin/quotes/${encodeURIComponent(draftId)}/edit` : `/admin/quotes/new?requestId=${encodeURIComponent(requestId)}`}
      className={actionButtonClass("review")}
    >
      {draftId ? "Resume Draft" : "Prepare Quote"}
    </Link>
  );
}
