import { createHash } from "node:crypto";
import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { authOptions } from "@/lib/authOptions";
import { db } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { isTrustedEpochAiOrigin } from "@/lib/security/epochAiTrustedOrigin";
import { isRequestWithinLimit } from "@/lib/security/requestBodyLimit";
import { paymentInput, movementHints, span } from "@/lib/epoch-ai/finance/importPaymentHints";

export const runtime = "nodejs";
const reply = (data: object, status=200, headers: Record<string,string>={}) =>
  NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store",...headers}});
const failure = (status:number) => reply({error:"Payment evidence unavailable."},status);

export async function POST(request: Request) {
  try {
    const denied = await requireAdminApiAccess();
    if (denied) {
      denied.headers.set("Cache-Control","private, no-store");
      return denied;
    }
    if (!isTrustedEpochAiOrigin(request.headers.get("origin"),process.env.NODE_ENV ?? "production",process.env.EPOCH_ALLOWED_ORIGINS))
      return failure(403);
    const session = await getServerSession(authOptions);
    const userId=session?.user?.id;
    if (!userId) return failure(401);
    const limit = checkRateLimit("epoch-import-hints:"+userId,20,10*60000);
    if (!limit.allowed) return reply({error:"Search limit reached."},429,{"Retry-After":String(limit.retryAfter)});
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return failure(415);
    if (!await isRequestWithinLimit(request,4096)) return failure(413);
    const parsed = paymentInput.safeParse(await request.json().catch(()=>null));
    if (!parsed.success) return failure(400);
    const d=parsed.data;
    const accounts=await db.bankAccount.findMany({where:{isActive:true},select:{id:true,currency:true},take:2});
    const flags={automaticAction:false,entityScopeVerified:false};
    if (accounts.length!==1 || accounts[0].currency!==d.currency)
      return reply({...flags,available:false,limited:true,hints:[]});
    const t=Date.parse(d.invoiceDate);
    const rows=await db.bankStatementLine.findMany({
      where:{
        bankStatement:{bankAccountId:accounts[0].id,status:{not:"ARCHIVED"},bankAccount:{isActive:true,currency:d.currency}},
        transactionDate:{gte:new Date(t-span),lte:new Date(t+span)},
        currency:d.currency,amount:Number(d.invoiceTotal),direction:"OUT",
        matchStatus:"UNMATCHED",matchedBankTransactionId:null
      },
      select:{id:true,transactionDate:true,amount:true,currency:true,direction:true,reference:true,
        description:true,matchStatus:true,matchedBankTransactionId:true},
      orderBy:[{transactionDate:"desc"},{id:"asc"}],take:151
    });
    const result=movementHints(d,rows);
    const hints=result.hints.map(({id,...rest})=>({...rest,
      key:createHash("sha256").update(JSON.stringify([userId,accounts[0].id,id])).digest("hex")
    }));
    return reply({...flags,available:true,limited:result.limited,hints});
  } catch { return failure(503); }
}
