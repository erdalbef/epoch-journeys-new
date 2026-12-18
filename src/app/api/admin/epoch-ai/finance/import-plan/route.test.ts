import { createHash } from "node:crypto";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { POST } from "./route";
import { scope } from "@/lib/epoch-ai/finance/importPlan";

const m=vi.hoisted(()=>({access:vi.fn(),session:vi.fn(),limit:vi.fn(),period:vi.fn(),supplier:vi.fn(),finance:vi.fn(),
  original:vi.fn(),contract:vi.fn(),accounts:vi.fn(),lines:vi.fn()}));
vi.mock("server-only",()=>({}));
vi.mock("@/lib/security/requireAdminApiAccess",()=>({requireAdminApiAccess:m.access}));
vi.mock("next-auth",()=>({getServerSession:m.session}));
vi.mock("@/lib/authOptions",()=>({authOptions:{}}));
vi.mock("@/lib/rate-limit",()=>({checkRateLimit:m.limit}));
vi.mock("@/lib/epoch-ai/finance/existingFinancialRecords",()=>({findExistingFinancialRecords:m.finance}));
vi.mock("@/lib/db",()=>({db:{accountingPeriod:{findUnique:m.period},supplier:{findMany:m.supplier},financeDocument:{findFirst:m.original},
  supplierContract:{findFirst:m.contract},bankAccount:{findMany:m.accounts},bankStatementLine:{findMany:m.lines}}}));
const bankKey=createHash("sha256").update(JSON.stringify(["actor","account","movement"])).digest("hex");
const line={supplierName:"Example",supplierId:"s1",supplierRecord:"Example",invoiceNumber:"FT-789",currency:"EUR",invoiceTotal:"175.00",
  invoiceDate:"2026-10-31",bankDate:"2026-11-03",bankKey,sha256:"a".repeat(64),bytes:1800,source:"demo.pdf",path:"demo.pdf",documentType:"FINAL_INVOICE"};
const body={intent:"review",company:"Demo",scope,items:[line]};
const origin="https://www.epochjourneys.com";
const post=(value:unknown=body,site=origin)=>POST(new Request(origin+"/api/admin/epoch-ai/finance/import-plan",{
  method:"POST",headers:{origin:site,"content-type":"application/json"},body:JSON.stringify(value)}));
const ready=async()=>{const r=await post();expect(r.status).toBe(200);
  const result=await r.json();expect(result.results[0].eligible).toBe(true);
  return {...body,intent:"approve-plan",confirmed:true,items:[{line,ticket:result.results[0].ticket}]};
};
const f={automaticAction:false,searchedReference:line.invoiceNumber,expenses:[],payables:[],sales:[],documents:[],
  truncated:{expenses:false,payables:false,sales:false,documents:false}};
const supplier={id:"s1",name:"Example",legalName:"Example Ltd",status:"ACTIVE",_count:{contracts:1}};
beforeEach(()=>{
  vi.resetAllMocks();vi.stubEnv("NEXTAUTH_SECRET","fictional-test-value-not-a-real-secret");
  m.access.mockResolvedValue(null);m.session.mockResolvedValue({user:{id:"actor"}});
  m.limit.mockReturnValue({allowed:true});m.period.mockResolvedValue({id:"oct",status:"OPEN"});
  m.supplier.mockResolvedValue([supplier]);m.finance.mockResolvedValue(f);m.original.mockResolvedValue(null);
  m.contract.mockResolvedValue(null);m.accounts.mockResolvedValue([{currency:"EUR",id:"account"}]);
  m.lines.mockResolvedValue([{id:"movement",direction:"OUT",currency:"EUR",amount:175,reference:line.invoiceNumber,
    transactionDate:new Date(line.bankDate),matchStatus:"UNMATCHED",matchedBankTransactionId:null,description:"Example private-text"}]);
});
afterEach(()=>{vi.unstubAllEnvs();vi.useRealTimers()});
describe("review-only server",()=>{
  it("rechecks the invoice month and returns only a non-executable decision",async()=>{
    const req=await ready(),r=await post(req);
    expect(r.status).toBe(200);expect(r.headers.get("Cache-Control")).toBe("private, no-store");
    const data=await r.json();expect(data).toMatchObject({scope,writes:false,items:[line]});
    expect(JSON.stringify(data)).not.toContain("private-text");
    expect(m.period).toHaveBeenCalledTimes(2);
    expect(m.period.mock.calls[0][0].where.year_month).toEqual({year:2026,month:10});
    expect((await (await post(req)).json()).reference).toBe(data.reference);
  });
  it("denies invalid access, session and origin",async()=>{
    m.access.mockResolvedValueOnce(new Response(null,{status:403}));expect((await post()).status).toBe(403);
    m.session.mockResolvedValueOnce(null);expect((await post()).status).toBe(401);
    expect((await post(body,"https://other.invalid")).status).toBe(403);expect(m.period).not.toHaveBeenCalled();
  });
  it("limits requests and rejects oversized input",async()=>{
    m.limit.mockReturnValueOnce({allowed:false,retryAfter:29});
    const r=await post();expect(r.status).toBe(429);expect(r.headers.get("Retry-After")).toBe("29");
    expect((await post({...body,company:"X".repeat(50000)})).status).toBe(413);
  });
  it("holds missing, review and closed periods without creating one",async()=>{
    for(const x of [null,{status:"REVIEW"},{status:"CLOSED"}]){
      m.period.mockResolvedValueOnce(x);expect((await (await post()).json()).results[0].eligible).toBe(false);
    }
    expect(m.lines).not.toHaveBeenCalled();
  });
  it("holds unknown, disputed, inactive and ambiguous suppliers",async()=>{
    for(const x of [[],[supplier,supplier],[{...supplier,status:"INACTIVE"}],[{...supplier,legalName:"Novotel"}]]){
      m.supplier.mockResolvedValueOnce(x);expect((await (await post()).json()).results[0].eligible).toBe(false);
    }
  });
  it("rejects changes to fields and company label",async()=>{
    const req=await ready();
    expect((await post({...req,company:"Different"})).status).toBe(409);
    for(const change of [{path:"other.pdf"},{sha256:"b".repeat(64)},{supplierId:"s2"},{invoiceTotal:"190.00"}])
      expect((await post({...req,items:[{...req.items[0],line:{...line,...change}}]})).status).toBe(409);
  });
  it("requires explicit confirmation and rejects duplicate evidence",async()=>{
    const req=await ready();
    expect((await post({...req,confirmed:false})).status).toBe(400);
    expect((await post({...req,items:[...req.items,...req.items]})).status).toBe(409);
  });
  it("binds reviewer and expires the preview",async()=>{
    vi.useFakeTimers({toFake:["Date"]});const req=await ready();
    m.session.mockResolvedValueOnce({user:{id:"different"}});
    expect((await post(req)).status).toBe(409);
    vi.advanceTimersByTime(300001);expect((await post(req)).status).toBe(409);
  });
  it("detects changed evidence and incomplete coverage",async()=>{
    const req=await ready();
    m.finance.mockResolvedValueOnce({...f,truncated:{...f.truncated,sales:true}});
    expect((await post(req)).status).toBe(409);
    m.finance.mockResolvedValueOnce({...f,expenses:[{}]});expect((await post(req)).status).toBe(409);
    m.original.mockResolvedValueOnce({id:"d"});expect((await post(req)).status).toBe(409);
    m.contract.mockResolvedValueOnce({id:"c"});expect((await post(req)).status).toBe(409);
    m.lines.mockResolvedValueOnce([]);expect((await post(req)).status).toBe(409);
    m.period.mockResolvedValueOnce({status:"CLOSED"});expect((await post(req)).status).toBe(409);
  });
  it("fails closed on missing signing configuration or a read failure",async()=>{
    m.supplier.mockRejectedValueOnce(Error("private"));expect((await post()).status).toBe(503);
    vi.stubEnv("NEXTAUTH_SECRET","");expect((await post()).status).toBe(503);
  });
});
