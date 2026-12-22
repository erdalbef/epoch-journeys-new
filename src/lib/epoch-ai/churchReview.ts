import { validStart, visitWindow } from "./journeyChecks";

export const churchTypes=["Unverified","Catholic","Other denomination"] as const;
export type Profile={affiliation:typeof churchTypes[number];source:string;date:string};
const prefix="Epoch church profile · ";
export const emptyProfile:Profile={affiliation:"Unverified",source:"",date:""};

// Optional readable line in existing internal supplier notes. Legacy notes stay intact.
export function churchProfile(notes?:string|null){
  const lines=(notes??"").split(/\r?\n/);
  const first=lines[0];
  const match=first.startsWith(prefix)&&!lines.slice(1).some(l=>l.startsWith(prefix))?
    first.slice(prefix.length).match(/^(Catholic|Other denomination) · (\d{4}-\d{2}-\d{2}) · (.+)$/):null;
  if(!match||!validStart(match[2])||!match[3].trim())return {profile:emptyProfile,notes:notes??""};
  const profile:Profile={affiliation:match[1] as Profile["affiliation"],source:match[3],date:match[2]};
  return {profile,notes:lines.slice(1).join("\n")};
}
export function profileNotes(profile:Profile,notes:string){
  if(profile.affiliation==="Unverified")return notes;
  if(!validStart(profile.date)||profile.date>new Date().toISOString().slice(0,10)||!profile.source.trim()||
    /[\r\n]/.test(profile.source)||notes.split(/\r?\n/).some(l=>l.startsWith(prefix)))
    throw Error("Check the affiliation source, review date and any existing church profile line.");
  return [prefix+[profile.affiliation,profile.date,profile.source.trim()].join(" · "),notes].filter(Boolean).join("\n");
}

export function conflictingChurch(text:string){
  return /\b(?:non[- ]?catholic|not (?:a )?catholic|orthodox|anglican|lutheran|protestant|evangelical church|reformed church|episcopal church)\b/i.test(text);
}
export function massConcern(text:string){
  return text.replace(/\b(St|Sta|Mt|Fr)\./gi,"$1").split(/[.!?\n]+/).some(part=>/\bmass\b/i.test(part)&&conflictingChurch(part)&&
    !/\bno (?:holy )?mass\b|\bwithout mass\b/i.test(part));
}

type Venue={name:string;type:string;status:string;notes?:string|null};
export function checkMass(data:Record<string,unknown>,venue?:Venue|null){
  const str=(k:string)=>typeof data[k]==="string"?String(data[k]).trim():"";
  const status=str("status");
  if(str("supplierId")&&(!venue||venue.type!=="CHURCH_SHRINE"||venue.status!=="ACTIVE"))
    return "Choose an active church or shrine from Church CRM.";
  if(status==="CANCELLED"||status==="DECLINED")return "";
  const profile=churchProfile(venue?.notes).profile;
  if(profile.affiliation==="Other denomination"||conflictingChurch([venue?.name,str("churchName"),str("shrineName")].join(" ")))
    return "Heritage visits only. Choose a Catholic venue for Mass or resolve a conflicting name.";
  if(venue&&venue.name.trim().toLowerCase()!==str("churchName").toLowerCase())
    return "Use the linked church name. Enter the chapel in the separate field.";
  if(str("massDate")&&!validStart(str("massDate")))return "Check the Mass date.";
  if(str("massDate")&&visitWindow([str("massDate")]).observances.some(s=>s.includes("Good Friday")))
    return "Good Friday — record the liturgy separately from Mass.";
  if(status==="PENDING")return "";
  if(status!=="REQUESTED"&&status!=="CONFIRMED")return "Choose a Mass status.";
  if(str("venueKind")==="hotel"){
    if(!/\b(hotel|meeting room|conference room|function room)\b/i.test(str("churchName")))return "Identify the hotel meeting room in the venue name.";
    if(venue||!str("priestApproval")||!str("churchApproval"))
      return "For a hotel exception, unlink the church and record priest and church authority approval references.";
  }else if(str("venueKind")!=="church"||!venue||profile.affiliation!=="Catholic"||profile.date>new Date().toISOString().slice(0,10)||data.affiliationReviewed!==true)
    return "Review the Catholic affiliation source in Church CRM, or save as pending.";
  if(!str("massDate")||!str("language")||(!str("tourId")&&!str("bookingId")))
    return "Link the group or tour and enter the Mass date and language.";
  if(status==="CONFIRMED"&&(!str("confirmationReference")||!/^([01]\d|2[0-3]):[0-5]\d$/.test(str("massTime"))))
    return "Confirmation requires a local time and a separate dated confirmation reference.";
  return "";
}
