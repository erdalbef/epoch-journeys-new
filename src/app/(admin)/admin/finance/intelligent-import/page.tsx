import Link from "next/link";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { Role } from "@prisma/client";
import { authOptions } from "@/lib/authOptions";
import { db } from "@/lib/db";
import ImportPreviewClient from "./ImportPreviewClient";

export default async function IntelligentImportPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || session.user.role !== Role.ADMIN) redirect("/admin-login");
  const current = await db.user.findUnique({ where: { id: session.user.id }, select: { role: true, status: true } });
  if (current?.role !== Role.ADMIN || current.status !== "ACTIVE") redirect("/admin-login");
  return <main className="space-y-6">
    <nav className="flex flex-wrap gap-4 text-sm">
      <Link className="text-[#8B0000] underline" href="/admin/epoch-ai">
        Back to Epoch AI
      </Link>
      <Link className="text-[#8B0000] underline" href="/admin/finance">
        Back to Finance
      </Link>
    </nav>
    <header><h1 className="text-3xl font-bold text-[#001F3F]">Epoch AI Finance — Intelligent Import</h1><p className="mt-2 text-sm text-slate-600">Stage 2A: inspect financial evidence locally and optionally recognize a single sample invoice with Epoch AI before any accounting changes.</p></header>
    <ImportPreviewClient />
  </main>;
}
