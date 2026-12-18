import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { authOptions } from "@/lib/authOptions";
import { db } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { isTrustedEpochAiOrigin } from "@/lib/security/epochAiTrustedOrigin";
import { isRequestWithinLimit } from "@/lib/security/requestBodyLimit";
import { findExistingFinancialRecords } from "@/lib/epoch-ai/finance/existingFinancialRecords";
import { movementHints, span } from "@/lib/epoch-ai/finance/importPaymentHints";
import { type Line, planRequest, independent, scope, lifetime } from "@/lib/epoch-ai/finance/importPlan";

export const runtime="nodejs";
const reply=(data:object,status=200,headers:Record<string,string>={})=>
  NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store",...headers}});
const fail=(status:number)=>reply({error:"Plan review unavailable. No records changed."},status);
const hash=(x:unknown)=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const held=(reason:string)=>({eligible:false as const,reason});

// Read-only decision receipt. Neither a ticket nor a receipt authorizes execution.
async function inspect(d:Line,userId:string){
  if(/novotel/i.test(d.supplierName+" "+d.supplierRecord))return held("Disputed supplier. Review separately.");
  const [year,month]=d.invoiceDate.split("-").map(Number);
  const period=await db.accountingPeriod.findUnique({where:{year_month:{year,month}},select:{id:true,status:true}});
  if(period?.status!=="OPEN")return held("Invoice period unavailable or not open.");
  const suppliers=await db.supplier.findMany({
    where:{OR:[{name:{equals:d.supplierName,mode:"insensitive"}},{legalName:{equals:d.supplierName,mode:"insensitive"}}]},
    select:{id:true,name:true,legalName:true,status:true,_count:{select:{contracts:true}}},take:2
  });
  const supplier=suppliers[0];
  if(suppliers.length!==1||supplier.id!==d.supplierId||supplier.name!==d.supplierRecord||
    supplier.status!=="ACTIVE"||!supplier._count.contracts)return held("Supplier or agreement needs review.");
  if(/novotel/i.test(supplier.legalName??""))return held("Disputed supplier. Review separately.");
  const f=await findExistingFinancialRecords({supplierName:d.supplierName,invoiceNumber:d.invoiceNumber,sha256:d.sha256});
  if(f.automaticAction!==false||f.searchedReference!==d.invoiceNumber||
    [f.expenses,f.documents,f.payables,f.sales].some(x=>x.length)||
    [f.truncated.documents,f.truncated.expenses,f.truncated.payables,f.truncated.sales].some(x=>x!==false))
    return held("Related financial record or incomplete search. Review the original.");
  const original=await db.financeDocument.findFirst({where:{fileSize:d.bytes},select:{id:true}});
  const agreement=await db.supplierContract.findFirst({where:{fileSize:d.bytes},select:{id:true}});
  if(original||agreement)return held("A stored file has the same size. Compare the originals before continuing.");
  const accounts=await db.bankAccount.findMany({where:{isActive:true},select:{id:true,currency:true},take:2});
  if(accounts.length!==1||accounts[0].currency!==d.currency)return held("Account or currency needs review.");
  const t=Date.parse(d.invoiceDate);
  const rows=await db.bankStatementLine.findMany({
    where:{bankStatement:{bankAccountId:accounts[0].id,status:{not:"ARCHIVED"},bankAccount:{isActive:true,currency:d.currency}},
      transactionDate:{gte:new Date(t-span),lte:new Date(t+span)},currency:d.currency,amount:Number(d.invoiceTotal),
      direction:"OUT",matchStatus:"UNMATCHED",matchedBankTransactionId:null},
    select:{id:true,transactionDate:true,amount:true,currency:true,direction:true,reference:true,
      description:true,matchStatus:true,matchedBankTransactionId:true},
    orderBy:[{transactionDate:"desc"},{id:"asc"}],take:151
  });
  const result=movementHints(d,rows),hint=result.hints[0];
  if(result.limited||result.hints.length!==1||hint.date!==d.bankDate||
    hash([userId,accounts[0].id,hint.id])!==d.bankKey)return held("Payment evidence changed or has competing candidates.");
  return {eligible:true as const,version:hash([period,supplier,accounts[0],hint,rows])};
}

export async function POST(request:Request){
  try{
    const denied=await requireAdminApiAccess();
    if(denied){denied.headers.set("Cache-Control","private, no-store");return denied}
    if(!isTrustedEpochAiOrigin(request.headers.get("origin"),process.env.NODE_ENV??"production",process.env.EPOCH_ALLOWED_ORIGINS))return fail(403);
    const session=await getServerSession(authOptions),userId=session?.user?.id;
    if(!userId)return fail(401);
    const limit=checkRateLimit("epoch-import-plan:"+userId,8,600000);
    if(!limit.allowed)return reply({error:"Review limit reached."},429,{"Retry-After":String(limit.retryAfter)});
    if(request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")return fail(415);
    if(!await isRequestWithinLimit(request,49152))return fail(413);
    const parsed=planRequest.safeParse(await request.json().catch(()=>null));
    if(!parsed.success)return fail(400);
    const body=parsed.data;
    const lines=body.intent==="review"?body.items:body.items.map(i=>i.line);
    if(!independent(lines))return fail(409);
    const secret=process.env.NEXTAUTH_SECRET;
    if(!secret||secret.length<32)return fail(503);
    const key=createHmac("sha256",secret).update("epoch/internal-plan/v1").digest();
    const sign=(kind:string,value:unknown)=>createHmac("sha256",key).update(JSON.stringify([scope,kind,userId,body.company,value])).digest("hex");
    const actor=sign("reviewer",userId);
    const results=[];
    const now=Date.now();
    for(const [i,line] of lines.entries()){
      const ticket=body.intent==="approve-plan"?body.items[i].ticket:null;
      if(ticket&&(ticket.issued>now||now-ticket.issued>=lifetime))return fail(409);
      const current=await inspect(line,userId);
      if(!current.eligible){
        if(ticket)return fail(409);
        results.push({...current,sha256:line.sha256});continue;
      }
      const issued=ticket?.issued??now;
      const seal=sign("preview",[line,current.version,issued]);
      if(ticket&&!timingSafeEqual(Buffer.from(ticket.seal,"hex"),Buffer.from(seal,"hex")))return fail(409);
      results.push({eligible:true,sha256:line.sha256,ticket:{issued,seal}});
    }
    if(body.intent==="review")return reply({scope,writes:false,results});
    const approvedAt=Date.now();
    if(body.items.some(i=>approvedAt-i.ticket.issued>=lifetime))return fail(409);
    const receipt={scope,writes:false,actor,approvedAt,company:body.company,items:lines,
      reference:sign("decision",body.items),effect:"Review decision only. No filing, payment, posting or bank match."};
    return reply({...receipt,signature:sign("receipt",receipt)});
  }catch{return fail(503)}
}
