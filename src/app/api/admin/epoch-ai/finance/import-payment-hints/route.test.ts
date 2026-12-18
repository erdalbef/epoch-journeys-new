import { beforeEach, describe, it, expect, vi } from "vitest";
import { POST } from "./route";

const mock=vi.hoisted(()=>({
  access:vi.fn(),session:vi.fn(),accounts:vi.fn(),rows:vi.fn(),limit:vi.fn()
}));
vi.mock("server-only",()=>({}));
vi.mock("@/lib/security/requireAdminApiAccess",()=>({requireAdminApiAccess:mock.access}));
vi.mock("@/lib/authOptions",()=>({authOptions:{}}));
vi.mock("next-auth",()=>({getServerSession:mock.session}));
vi.mock("@/lib/rate-limit",()=>({checkRateLimit:mock.limit}));
vi.mock("@/lib/db",()=>({db:{bankAccount:{findMany:mock.accounts},bankStatementLine:{findMany:mock.rows}}}));

const data={supplierName:"Example",invoiceNumber:"INV-888",invoiceDate:"2026-10-10",invoiceTotal:"100.00",currency:"EUR",documentType:"FINAL_INVOICE"};
const req=(body:unknown=data,origin="https://www.epochjourneys.com")=>new Request("https://www.epochjourneys.com/api/admin/epoch-ai/finance/import-payment-hints",{
  method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(body)
});
beforeEach(()=>{
  vi.clearAllMocks();
  mock.access.mockResolvedValue(null);
  mock.session.mockResolvedValue({user:{id:"dummy"}});
  mock.accounts.mockResolvedValue([{id:"bank",currency:"EUR"}]);
  mock.rows.mockResolvedValue([]);
  mock.limit.mockReturnValue({allowed:true});
});
describe("payment hints read-only route",()=>{
  it("enforces current admin, trusted origin and session before any bank lookup",async()=>{
    mock.access.mockResolvedValueOnce(new Response(null,{status:403}));
    expect((await POST(req())).status).toBe(403);
    expect((await POST(req(data,"https://other.invalid"))).status).toBe(403);
    mock.session.mockResolvedValueOnce(null);
    expect((await POST(req())).status).toBe(401);
    expect(mock.accounts).not.toHaveBeenCalled();
  });
  it("honors rate limits and disables caching",async()=>{
    mock.limit.mockReturnValueOnce({allowed:false,retryAfter:22});
    const r=await POST(req());
    expect([r.status,r.headers.get("Retry-After"),r.headers.get("Cache-Control")]).toEqual([429,"22","private, no-store"]);
    expect(mock.accounts).not.toHaveBeenCalled();
  });
  it("rejects extra fields, unsupported types and oversized requests",async()=>{
    expect((await POST(req({...data,companyId:"other"}))).status).toBe(400);
    expect((await POST(req({...data,documentType:"DEPOSIT_INVOICE"}))).status).toBe(400);
    expect((await POST(req({...data,supplierName:"x".repeat(5000)}))).status).toBe(413);
    expect(mock.accounts).not.toHaveBeenCalled();
  });
  it("skips ambiguous or wrong-currency accounts",async()=>{
    for(const a of [[],[{currency:"USD"}],[{currency:"EUR"},{currency:"EUR"}]]){
      mock.accounts.mockResolvedValueOnce(a);
      expect(await (await POST(req())).json()).toMatchObject({available:false,limited:true,hints:[]});
    }
    expect(mock.rows).not.toHaveBeenCalled();
  });
  it("limits the query and excludes raw identifiers and descriptions from replies",async()=>{
    mock.rows.mockResolvedValueOnce([{id:"private-id",reference:"INV-888",direction:"OUT",currency:"EUR",
      description:"private-text",amount:100,transactionDate:new Date("2026-11-02"),matchedBankTransactionId:null,matchStatus:"UNMATCHED"}]);
    const result=await (await POST(req())).json();
    expect(mock.rows).toHaveBeenCalledWith(expect.objectContaining({take:151,where:expect.objectContaining({
      currency:"EUR",amount:100,matchStatus:"UNMATCHED",matchedBankTransactionId:null,direction:"OUT",
      bankStatement:expect.objectContaining({status:{not:"ARCHIVED"},bankAccountId:"bank"})
    })}));
    expect(result).toMatchObject({entityScopeVerified:false,automaticAction:false,hints:[{date:"2026-11-02"}]});
    expect(JSON.stringify(result)).not.toMatch(/private-id|private-text|INV-888/);
  });
  it("withholds internal errors and never claims an empty successful search",async()=>{
    mock.rows.mockRejectedValueOnce(new Error("private-text"));
    const r=await POST(req());expect(r.status).toBe(503);expect(await r.text()).not.toContain("private-text");
  });
});
