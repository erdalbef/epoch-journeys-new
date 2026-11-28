import Link from "next/link";

export default function PrepareQuoteLink({ requestId }: { requestId: string }) {
  return (
    <Link
      href={`/admin/quotes/new?requestId=${encodeURIComponent(requestId)}`}
      className="inline-flex w-fit whitespace-nowrap rounded-md bg-[#8B0000] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#6f0000]"
    >
      Prepare Quote
    </Link>
  );
}
