export type Stop = {
  to:string; drive:number|null; delay:number|null; stay:number|null;
  activity:"Stop"|"Lunch"|"Visit"|"Mass"|"Comfort"; rest:boolean; fixed:string;
};
export function clock(t:number){
  return [Math.floor(t/60)%24,t%60].map(n=>String(n).padStart(2,"0")).join(":")+
    (t>=1440?" +"+Math.floor(t/1440)+"d":"");
}
function parse(s:string){
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s)?Number(s.slice(0,2))*60+Number(s.slice(-2)):null;
}
export function planCoachDay(start:string,stops:Stop[],kind="touring"){
  const warnings:string[]=[], timeline:{arrival:string;leave:string;pauses:string[];wait:number}[]=[];
  const initial=parse(start);
  if(initial===null||!stops.length)return {warnings:["Enter a departure time and the operating stops."],timeline};
  if(initial<480||initial>540)warnings.push("Outside 08:00–09:00. Check flights, shrine times and the reason for this departure.");
  let t=initial, since=0, driving=0, lunches=0, masses=0, breaks=0;
  for(const [i,s] of stops.entries()){
    const {drive,delay,stay}=s;
    const fixed=parse(s.fixed);
    if(drive===null||delay===null||stay===null||[drive,delay,stay].some(n=>!Number.isInteger(n)||n<0||n>1440)||(s.fixed&&fixed===null)){
      warnings.push(`Stop ${i+1} · Enter all minutes and any fixed time. Use 0 only when none applies. Later times are unknown.`);
      return {warnings,timeline};
    }
    let remaining=drive;
    const pauses:string[]=[];
    while(since+remaining>120){
      const segment=120-since;
      t+=segment;
      remaining-=segment;
      since=0;
      pauses.push(clock(t));
      breaks++;
      t+=30;
    }
    since+=remaining;
    driving+=drive;
    t+=remaining+delay;
    const arrival=clock(t);
    if(i===stops.length-1&&t>1140&&kind!=="departure")
      warnings.push("Last arrival after 19:00. Check dinner and rest, move a visit or revise departure.");
    const wait=fixed===null?0:Math.max(0,fixed-t);
    if(fixed!==null&&fixed<t)warnings.push(`${s.to} · Late by ${t-fixed} min for ${s.fixed}. Move the preceding activity or rebook.`);
    t+=wait+stay;
    if(s.activity==="Lunch"){
      lunches++;
      if(stay<90)warnings.push(`${s.to} · Lunch needs at least 90 minutes including service and toilets.`);
    }
    if(s.activity==="Mass")masses++;
    if(s.activity!=="Stop"&&stay===0)warnings.push(`${s.to} · Allow time for ${s.activity}.`);
    if(s.rest&&stay>=30)since=0;
    if((s.rest||s.activity==="Comfort")&&stay<30)warnings.push(`${s.to} · Short stop. Allow about 30 minutes for comfort.`);
    timeline.push({arrival,leave:clock(t),pauses,wait});
  }
  if(kind==="touring"||kind==="transfer"){
    if(!lunches)warnings.push("Add a lunch stop of at least 90 minutes.");
    if(!masses)warnings.push("Include time for Mass, or verify the day’s exception.");
  }
  if(masses>1||lunches>1)warnings.push("Check repeated Mass or lunch entries.");
  if(breaks)warnings.push("Provisional breaks inserted. Verify the actual locations and facilities before use.");
  if(driving>300)warnings.push("Over five hours of driving. Review sightseeing and allow recovery time.");
  if(t-initial>660)warnings.push("Over 11 hours. Redesign the day before committing.");
  else if(t-initial>540)warnings.push("Over nine hours. Consider shortening the program.");
  return {warnings,timeline,driving,breaks,elapsed:t-initial};
}
