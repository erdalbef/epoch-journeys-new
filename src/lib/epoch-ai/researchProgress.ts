import type { JourneyCheck } from "./journeyChecks";
import type { PublicFindings, Study } from "./destinationResearch";
import type { ItineraryDraft, ItineraryReview } from "./itineraryReview";

export const researchMedia = "application/x-ndjson";
export type Proposal = {check:JourneyCheck; study:Study; draft:ItineraryDraft; review:ItineraryReview};
type Result = Partial<Proposal> & {error?:string; evidence?:PublicFindings};
type Progress = {kind:"check"; check:JourneyCheck} | {kind:"sources"; evidence:PublicFindings};
type Frame = Progress | {kind:"result"; status:number; result:Result};

// Send completed checks before starting work that can fail independently.
// Once the stream starts, the final record carries the actual proposal status.
export function streamResearch(
  signal:AbortSignal, check:JourneyCheck,
  generate:(signal:AbortSignal, publish:(sources:PublicFindings)=>void)=>Promise<Response>,
) {
  const stop = new AbortController();
  const combined = AbortSignal.any([signal, stop.signal]);
  const encoder = new TextEncoder();
  return new Response(new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (record:Frame) => {
        if (!combined.aborted) controller.enqueue(encoder.encode(JSON.stringify(record)+"\n"));
      };
      let stage = "sources";
      try {
        if (combined.aborted) return;
        send({kind:"check", check});
        const reply = await generate(combined, evidence => {
          send({kind:"sources", evidence});
          stage = "proposal";
        });
        const result = await reply.json() as Result;
        if (!reply.ok) console.warn("EPOCH_RESEARCH_FAILED", stage, reply.status);
        send({kind:"result", status:reply.status, result});
      } catch {
        if (!combined.aborted) {
          console.error("EPOCH_RESEARCH_INTERRUPTED", stage);
          send({kind:"result", status:500, result:{error:stage==="sources"
            ?"Source research stopped before an AI proposal was requested."
            :"The proposal could not be completed. A provider charge may apply."}});
        }
      } finally {
        if (!stop.signal.aborted) controller.close();
      }
    },
    cancel() { stop.abort(); },
  }), {headers:{"Content-Type":researchMedia+"; charset=utf-8","Cache-Control":"private, no-store, no-transform",
    "X-Content-Type-Options":"nosniff","X-Accel-Buffering":"no"}});
}

export async function readResearch(response:Response, progress:(item:Progress)=>void) {
  const media = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  // Validation errors and previous server versions still use a single JSON response.
  if (media==="application/json") {
    return {ok:response.ok, result:await response.json() as Result};
  }
  if (media!==researchMedia || !response.ok || !response.body) throw Error("RESEARCH_RESPONSE");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8",{fatal:true});
  let buffer = "", total = 0;
  try {
    for (;;) {
      const {value,done} = await reader.read();
      if (done) throw Error("RESEARCH_TRUNCATED");
      total += value.byteLength;
      if (total > 2_000_000) throw Error("RESEARCH_SIZE");
      buffer += decoder.decode(value,{stream:true});
      let end:number;
      while ((end=buffer.indexOf("\n")) !== -1) {
        const frame = JSON.parse(buffer.slice(0,end)) as Frame;
        buffer = buffer.slice(end+1);
        if (frame.kind==="result" && frame.result) {
          return {ok:frame.status===200 && !frame.result.error, result:frame.result};
        }
        if ((frame.kind==="check" && frame.check) || (frame.kind==="sources" && frame.evidence)) {
          progress(frame);
        } else throw Error("RESEARCH_FRAME");
      }
    }
  } finally {
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}
