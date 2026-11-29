import Link from "next/link";

export default function PrepareQuoteLink({ requestId, draftId }: { requestId: string; draftId?: string }) {
  return (
    <Link
      href={draftId ? `/admin/quotes/${encodeURIComponent(draftId)}/edit` : `/admin/quotes/new?requestId=${encodeURIComponent(requestId)}`}
      className="inline-flex w-fit whitespace-nowrap rounded-md bg-[#8B0000] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#6f0000]"
    >
      {draftId ? "Resume Draft" : "Prepare Quote"}
    </Link>
  );
}
