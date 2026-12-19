import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/authOptions";
import { db } from "@/lib/db";
import { loadMonthlyAccountantPack } from "@/lib/accounting/loadMonthlyAccountantPack";
import { buildMonthlyAccountantPack } from "@/lib/accounting/monthlyAccountantPack";
import { readMonthlyPackOriginal } from "@/lib/accounting/readMonthlyPackOriginal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request,{params}:{params:Promise<{year:string;month:string}>}){
  try {
    const session=await getServerSession(authOptions);
    if(!session?.user?.id||session.user.role!=="ADMIN"||request.headers.get("sec-fetch-site")==="cross-site")
      return NextResponse.json({ok:false,error:"Unauthorized."},{status:401});
    const actor=await db.user.findUnique({where:{id:session.user.id},select:{role:true,status:true}});
    if(!actor||actor.role!=="ADMIN"||actor.status!=="ACTIVE")
      return NextResponse.json({ok:false,error:"Unauthorized."},{status:401});
    const p=await params,year=Number(p.year),month=Number(p.month);
    if(!/^\d{4}$/.test(p.year)||!/^\d{1,2}$/.test(p.month)||!Number.isInteger(year)||year<2000||year>2100||month<1||month>12)
      return NextResponse.json({ok:false,error:"Invalid accounting month."},{status:400});
    const choices=new URL(request.url).searchParams.getAll("copy");
    const copy=choices.length?choices[0]:"admin";
    if(choices.length>1||(copy!=="admin"&&copy!=="office"&&copy!=="proofs"))
      return NextResponse.json({ok:false,error:"Choose one monthly report."},{status:400});
    const data=await loadMonthlyAccountantPack(year,month);
    if(!data)return NextResponse.json({ok:false,error:"Accounting period not found."},{status:404});
    if(data.year!==year||data.month!==month)throw Error("Period changed");
    const pack=await buildMonthlyAccountantPack(data,readMonthlyPackOriginal,copy);
    const count="proofCount" in pack?pack.proofCount:0;
    if(copy==="proofs"&&!count)return NextResponse.json({ok:false,error:"No proof originals available. Check the Admin file index."},{status:409,headers:{"Cache-Control":"no-store"}});
    return new Response(new Uint8Array(pack.buffer),{headers:{"Content-Type":"application/zip","Content-Disposition":`attachment; filename="${pack.filename}"`,"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","X-Accounting-Missing-File-Count":String(pack.missingCount),
        "X-Accounting-Proofs":String(count??0),"X-Accounting-Lines":String(data.statementRowCount),
        "X-Accounting-Statements":String(data.officialStatementCount)}});
  } catch {
    return NextResponse.json({ok:false,error:"Unable to prepare the accountant review package. Review the accounting records and original file availability."},{status:500});
  }
}
