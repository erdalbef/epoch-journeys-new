import { afterEach,describe,expect,it,vi } from "vitest";
import { isTrustedFinanceReviewRequest } from "./financeReviewTrustedOrigin";
const prod="https://www.epochjourneys.com";
function request(origin:string|null,site="same-origin"){
  const headers=new Headers({"sec-fetch-site":site});if(origin!==null)headers.set("origin",origin);
  return new Request("http://localhost:3000/api/admin/epoch-ai/finance/period-review",{method:"POST",headers});
}
function env(mode:"production"|"development"){
  vi.stubEnv("NODE_ENV",mode);
  vi.stubEnv("NEXTAUTH_URL",prod);vi.stubEnv("NEXT_PUBLIC_APP_URL",prod);
  vi.stubEnv("EPOCH_AI_ALLOWED_ORIGIN","");vi.stubEnv("EPOCH_ALLOWED_ORIGINS","");
}
afterEach(()=>vi.unstubAllEnvs());
describe("Read-only finance review trusted origin",()=>{
  it("accepts localhost in development despite production authentication configuration",()=>{
    env("development");expect(isTrustedFinanceReviewRequest(request("http://localhost:3000"))).toBe(true);
    expect(isTrustedFinanceReviewRequest(request("http://127.0.0.1:3000"))).toBe(true);
  });
  it("does not accept local HTTP in production, even if configured by legacy or current settings",()=>{
    env("production");vi.stubEnv("NEXTAUTH_URL","http://localhost:3000");vi.stubEnv("EPOCH_ALLOWED_ORIGINS","http://localhost:3000");
    expect(isTrustedFinanceReviewRequest(request("http://localhost:3000"))).toBe(false);
    expect(isTrustedFinanceReviewRequest(request("http://127.0.0.1:3000"))).toBe(false);
  });
  it("keeps the canonical production origin and explicitly configured HTTPS sites",()=>{
    env("production");expect(isTrustedFinanceReviewRequest(request(prod))).toBe(true);
    vi.stubEnv("EPOCH_AI_ALLOWED_ORIGIN","https://legacy.example/");expect(isTrustedFinanceReviewRequest(request("https://legacy.example"))).toBe(true);
    vi.stubEnv("EPOCH_ALLOWED_ORIGINS","https://preview.example");expect(isTrustedFinanceReviewRequest(request("https://preview.example"))).toBe(true);
  });
  it("rejects spoofed, unrelated, path-bearing, missing and cross-site origins",()=>{
    env("development");
    for(const o of [null,"null","https://www.epochjourneys.com.evil.example","http://localhost:3001","http://not-local.example:3000","http://localhost:3000/other","https://evil.example","https://user@www.epochjourneys.com"])expect(isTrustedFinanceReviewRequest(request(o))).toBe(false);
    expect(isTrustedFinanceReviewRequest(request("http://localhost:3000","cross-site"))).toBe(false);
  });
});
