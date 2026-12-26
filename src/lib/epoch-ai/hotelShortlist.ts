import type {HotelBrief} from "./hotelExecutiveBrief";

type Option = {
  name: string;
  inCrm: boolean;
  manual: boolean;
  capacity?: {totalRooms:number};
  brief?: HotelBrief;
  conflict: boolean;
};

export function rankShortlist<T extends Option>(choices:T[],rooms:number) {
  const minRooms=Math.max(80,rooms);
  const score=(item:T)=>item.brief?.ratingOutOfFive ?? 0;
  const inventory=(item:T)=>item.capacity?.totalRooms ?? 0;
  const qualifies=(item:T)=>!item.conflict && score(item)>=4 && score(item)<=5 &&
    Boolean(item.brief?.ratingSourceUrl) && inventory(item)>=minRooms;
  const qualified=choices.filter(qualifies).sort((a,b)=>score(b)-score(a) ||
    Number(b.inCrm)-Number(a.inCrm) || inventory(b)-inventory(a) || a.name.localeCompare(b.name));
  const leads=choices.filter(item=>!qualifies(item)).sort((a,b)=>Number(b.manual)-Number(a.manual) ||
    Number(inventory(b)>=minRooms)-Number(inventory(a)>=minRooms) ||
    score(b)-score(a) || inventory(b)-inventory(a) || a.name.localeCompare(b.name));
  return {top:qualified.slice(0,4), extra:qualified.slice(4), leads, qualifies};
}
