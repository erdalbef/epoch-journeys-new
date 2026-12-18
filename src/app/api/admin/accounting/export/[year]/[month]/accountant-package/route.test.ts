import { describe,it,expect,vi,beforeEach } from "vitest";
const mock=vi.hoisted(()=>({session:vi.fn(),user:vi.fn(),load:vi.fn(),build:vi.fn()}));
vi.mock("next-auth",()=>({getServerSession:mock.session}));
vi.mock("@/lib/authOptions",()=>({authOptions:{}}));
vi.mock("@/lib/db",()=>({db:{user:{findUnique:mock.user}}}));
vi.mock("@/lib/accounting/loadMonthlyAccountantPack",()=>({loadMonthlyAccountantPack:mock.load}));
vi.mock("@/lib/accounting/monthlyAccountantPack",()=>({buildMonthlyAccountantPack:mock.build}));
vi.mock("@/lib/accounting/readMonthlyPackOriginal",()=>({readMonthlyPackOriginal:vi.fn()}));
import { GET } from "./route";
const req=(headers:HeadersInit={})=>new Request("http://localhost:3000/api/admin/accounting/export/2026/9/accountant-package",{headers});
const ctx=(year="2026",month="9")=>({params:Promise.resolve({year,month})});
beforeEach(()=>{vi.resetAllMocks();mock.session.mockResolvedValue({user:{id:"admin",role:"ADMIN"}});mock.user.mockResolvedValue({role:"ADMIN",status:"ACTIVE"});mock.load.mockResolvedValue({year:2026,month:9});mock.build.mockResolvedValue({buffer:Buffer.from("zip"),filename:"review.zip",missingCount:2});});
describe("monthly accountant download authorization",()=>{
 it("denies anonymous, nonadmin and cross-site requests before data reads",async()=>{
  mock.session.mockResolvedValueOnce(null).mockResolvedValueOnce({user:{id:"a",role:"AGENT"}});
  expect((await GET(req(),ctx())).status).toBe(401);expect((await GET(req(),ctx())).status).toBe(401);
  expect((await GET(req({"sec-fetch-site":"cross-site"}),ctx())).status).toBe(401);expect(mock.user).not.toHaveBeenCalled();expect(mock.load).not.toHaveBeenCalled();
 });
 it("denies inactive administrators",async()=>{mock.user.mockResolvedValue({role:"ADMIN",status:"SUSPENDED"});expect((await GET(req(),ctx())).status).toBe(401);expect(mock.load).not.toHaveBeenCalled();});
 it("validates period syntax and does not create an absent period",async()=>{expect((await GET(req(),ctx("2026","13"))).status).toBe(400);expect(mock.load).not.toHaveBeenCalled();mock.load.mockResolvedValue(null);expect((await GET(req(),ctx())).status).toBe(404);expect(mock.build).not.toHaveBeenCalled();});
 it("returns private no-store review ZIP and missing-file count without status mutation",async()=>{
  const r=await GET(req(),ctx());expect(r.status).toBe(200);expect(r.headers.get("cache-control")).toBe("no-store");expect(r.headers.get("x-accounting-missing-file-count")).toBe("2");expect(r.headers.get("content-type")).toBe("application/zip");expect(mock.load).toHaveBeenCalledWith(2026,9);
 });
 it("does not reveal exception text or storage URLs",async()=>{mock.build.mockRejectedValue(new Error("secret/private/url"));const r=await GET(req(),ctx());expect(r.status).toBe(500);expect(await r.text()).not.toContain("secret/private/url");});
});
