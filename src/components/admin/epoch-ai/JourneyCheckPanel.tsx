import { hasDateWarning, peakMessage, type JourneyCheck } from "@/lib/epoch-ai/journeyChecks";

export default function JourneyCheckPanel({check:c}:{check:JourneyCheck}){
  if(!c.local.length)return <p className="text-sm text-slate-600">Enter dates to see special dates and local events.</p>;
  const warning=hasDateWarning(c);
  return <section aria-label={"Special dates for "+c.place} className={"space-y-2 rounded-lg p-3 "+(warning?"bg-amber-50 text-amber-950":"bg-slate-50 text-slate-800")}>
    <strong>{warning?"Special dates · possible peak demand":"Calendar notes"} · {c.place}</strong>
    {c.observances.map(m=><p className="font-semibold" key={m}>{m}</p>)}
    {warning&&<p>{peakMessage}</p>}
    {c.calendar==="unavailable"&&<p>Local event search unavailable. Check local calendars before quoting.</p>}
    {c.calendar==="searched"&&!c.events.length&&<p>No matching local events found. Confirm local calendars before quoting.</p>}
    {c.events.length>0&&<>
      {c.events.filter(e=>e.matches.length>0).map(e=><p key={e.url}>
        <strong>{e.matches.join(", ")}</strong> · {e.title} (verify dates)
      </p>)}
      <details>
        <summary className="cursor-pointer font-semibold">Local event sources ({c.events.length}) · verify dates</summary>
        <p>Checked {c.checked.slice(0,10)} UTC. Month-only results may fall outside the visit.</p>
        {c.events.map(e=><p className="my-2" key={e.url}>
          <strong>{e.matches.join(", ")||"Month only"}</strong>{" · "}
          <a className="break-words text-blue-900 underline" href={e.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{e.title} ↗</a>
          <span className="block break-words">{e.excerpt}</span>
        </p>)}
      </details>
    </>}
  </section>;
}
