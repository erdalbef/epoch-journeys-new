// Read-only Finance Review and Bank ZIP preview routes use this policy. Reuse the
// established CRM origin allowlist and retain explicitly configured HTTPS
// origins from the older finance review, without weakening other routes.
import { isTrustedEpochAiOrigin } from "./epochAiTrustedOrigin";
import { isTrustedEpochAiOrigin as isLegacyConfiguredOrigin } from "@/lib/epoch-ai/trustedOrigin";

export function isTrustedFinanceReviewRequest(request:Request):boolean {
  const origin=request.headers.get("origin");
  if(!origin||request.headers.get("sec-fetch-site")==="cross-site")return false;
  try {if(new URL(origin).origin!==origin)return false;}catch{return false;}
  const development=process.env.NODE_ENV==="development";
  // The only implicit HTTP exceptions are the standard local development origin
  // and its loopback address. Neither is implicitly admitted in production.
  const configured=[process.env.EPOCH_ALLOWED_ORIGINS||"",development?"http://127.0.0.1:3000":""].filter(Boolean).join(",");
  if(isTrustedEpochAiOrigin(origin,development?"development":"production",configured))return true;
  // Preserve explicitly configured legacy HTTPS site origins. Do not allow
  // legacy HTTP configuration to bypass the production HTTPS restriction.
  const isConfiguredLocal=development&&/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin);
  if(!origin.startsWith("https://")&&!isConfiguredLocal)return false;
  return isLegacyConfiguredOrigin(origin,{
    nextAuthUrl:process.env.NEXTAUTH_URL,publicAppUrl:process.env.NEXT_PUBLIC_APP_URL,
    allowedOrigin:process.env.EPOCH_AI_ALLOWED_ORIGIN,
  });
}
