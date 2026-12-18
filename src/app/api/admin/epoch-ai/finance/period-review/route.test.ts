import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
const mocks=vi.hoisted(()=>({admin:vi.fn(),session:vi.fn(),account:vi.fn(),accounts:vi.fn(),statement:vi.fn(),review:vi.fn()}));
vi.mock("server-only",()=>({}));
vi.mock("next-auth",()=>({getServerSession:mocks.session}));
vi.mock("@/lib/authOptions",()=>({authOptions:{}}));
vi.mock("@/lib/security/requireAdminApiAccess",()=>({requireAdminApiAccess:mocks.admin}));
vi.mock("@/lib/accounting/reviewSavedDocuments",()=>({reviewSavedDocuments:mocks.review}));
vi.mock("@/lib/db",()=>({db:{bankAccount:{findUnique:mocks.account,findMany:mocks.accounts},bankStatement:{findFirst:mocks.statement}}}));
import { POST,GET } from "./route";
const local="http://localhost:3000",prod="https://www.epochjourneys.com";
const input={accountId:"account",year:2026,month:11,scope:"year-to-date"};
function call(body:unknown=input,origin=local,site="same-origin"){
  return POST(new Request(local+"/api/admin/epoch-ai/finance/period-review",{method:"POST",headers:{origin,"sec-fetch-site":site,"content-type":"application/json"},body:JSON.stringify(body)}));
}
beforeEach(()=>{
  vi.resetAllMocks();vi.stubEnv("NODE_ENV","development");vi.stubEnv("NEXTAUTH_URL",prod);
  vi.stubEnv("NEXT_PUBLIC_APP_URL",prod);vi.stubEnv("EPOCH_ALLOWED_ORIGINS","");vi.stubEnv("EPOCH_AI_ALLOWED_ORIGIN","");
  mocks.admin.mockResolvedValue(null);mocks.session.mockResolvedValue({user:{id:"admin"}});
  mocks.account.mockResolvedValue({id:"account",name:"EPOCH",currency:"EUR"});
  mocks.accounts.mockResolvedValue([{id:"account",name:"EPOCH",currency:"EUR"}]);
  mocks.review.mockResolvedValue({rows:[],statementCount:0,limited:false,coverage:{gaps:[]}});
  mocks.statement.mockResolvedValue(null);
});
afterEach(()=>vi.unstubAllEnvs());
describe("Bank evidence and year-end review read-only API",()=>{
  it("allows authorized local year-to-date review while production auth URL remains set",async()=>{
    const r=await call();expect(r.status).toBe(200);expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.review).toHaveBeenCalledTimes(11);
    expect(mocks.review).toHaveBeenCalledWith(2026,11,"admin",true,{bankAccountId:"account",inspectOriginals:false});
    const json=await r.json();expect(json.summary.months).toHaveLength(11);
  });
  it("returns the month review with original inspection disabled",async()=>{
    const r=await call({...input,scope:"month"});expect(r.status).toBe(200);
    expect(mocks.review).toHaveBeenCalledTimes(1);
    expect(await r.json()).toMatchObject({rows:[],summary:{months:[{month:11}]}});
  });
  it("rejects non-admin requests before account/statement reads",async()=>{
    mocks.admin.mockResolvedValue(Response.json({}, {status:403}));
    expect((await call()).status).toBe(403);expect((await GET()).status).toBe(403);
    expect(mocks.account).not.toHaveBeenCalled();expect(mocks.review).not.toHaveBeenCalled();expect(mocks.accounts).not.toHaveBeenCalled();
  });
  it("rejects cross-site, spoofed and untrusted origins before account reads",async()=>{
    for(const [origin,site] of [[local,"cross-site"],["https://evil.example","same-origin"],["https://www.epochjourneys.com.evil.example","same-origin"]])expect((await call(input,origin,site)).status).toBe(403);
    expect(mocks.account).not.toHaveBeenCalled();
  });
  it("rejects local HTTP in production, permits canonical HTTPS",async()=>{
    vi.stubEnv("NODE_ENV","production");expect((await call()).status).toBe(403);
    expect(mocks.account).not.toHaveBeenCalled();
    expect((await call({...input,scope:"month"},prod)).status).toBe(200);
  });
  it("rejects oversized, unknown or invalid fields before account lookup",async()=>{
    expect((await call({...input,junk:"x".repeat(9000)})).status).toBe(413);
    expect((await call({...input,month:13})).status).toBe(400);
    expect((await call({...input,unexpected:true})).status).toBe(400);
    expect(mocks.account).not.toHaveBeenCalled();
  });
  it("requires session identity and known account",async()=>{
    mocks.session.mockResolvedValueOnce(null);expect((await call()).status).toBe(401);
    mocks.account.mockResolvedValueOnce(null);expect((await call()).status).toBe(404);
    expect(mocks.review).not.toHaveBeenCalled();
  });
});
