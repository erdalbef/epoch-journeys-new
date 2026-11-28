import { redirect } from "next/navigation";

export default async function QuoteRequestDetailPage({ params }: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  redirect(`/admin/custom-requests/${encodeURIComponent(id)}`);
}
