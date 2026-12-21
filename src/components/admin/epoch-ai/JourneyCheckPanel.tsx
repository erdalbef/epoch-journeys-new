import type { JourneyCheck } from "@/lib/epoch-ai/journeyChecks";

export default function JourneyCheckPanel({check:c}:{check:JourneyCheck}){
  const groups=[["Recent disruption leads",c.disruptions],["Calendar leads · verify exact dates",c.events]] as const;
  return <div className={"space-y-2 rounded-lg p-3 "+(c.status==="hold"?"bg-red-50 text-red-950":"bg-amber-50 text-amber-950")}>
    <strong>{c.status==="hold"?"Security warning · admin assessment required":c.status==="incomplete"?"Checks incomplete":"Manual review required"}</strong>
    <p>{c.place} · Searched {c.checked.slice(0,16).replace("T"," ")} UTC</p>
    {c.advisory?<p><a className="font-semibold underline" href={c.advisory.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
      U.S. State Department · {c.advisory.country} · Level {c.advisory.level} · {c.advisory.action} ↗</a>
      <span className="block">Issued {c.advisory.issued}</span></p>:
      <a className="block underline" href="https://travel.state.gov/en/international-travel/travel-advisories.html" target="_blank" rel="noopener noreferrer">Check U.S. travel advisories ↗</a>}
    {c.local.length>0&&<p>Visit dates · {c.local.join(", ")}</p>}
    {c.reasons.map(m=><p key={m}>{m}</p>)}
    {c.observances.map(m=><p key={m} className="font-semibold">{m}</p>)}
    {groups.map(([label,links])=>links.length>0&&<details key={label}>
      <summary className="cursor-pointer font-semibold">{label} ({links.length})</summary>
      {links.map(s=><p className="my-2" key={s.url}>
        <a className="break-words text-blue-900 underline" href={s.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{s.title} ↗</a>
        <span className="block break-words">{s.excerpt}</span>
      </p>)}
    </details>)}
    <p className="font-semibold">Internal planning only. An administrator must assess the itinerary before operational use.</p>
    <p>Search excerpts can be outdated or refer to another area or date. This is not travel clearance. Verify each stop, border and transfer with current official advice.</p>
    {c.local.length>0&&<p>Check local feast dates, services, ticketing, hotel demand, closures and coach access. Keep an alternative time or site.</p>}
  </div>;
}
