// Only read overall guest scores on a matching property page. An individual
// category or a hotel classification is never an overall review.
const subscore = /\b(?:location|position|neighbou?rhood|cleanliness|staff|comfort|facilities|breakfast|service|wifi|wi-fi|value for money|couples|solo travellers?|category|lage|standort|läge|ubicaci[oó]n|emplacement|posizione|lokasyon|konum)\b/i;
const overallLabel = /(?:\b(?:overall(?: guest)? (?:score|rating)|guest (?:review )?(?:rating|score|reviews)|review score|travell?er rating|gästbetyg|gesamtbewertung|puntuación general|note globale|nota geral|beoordelingsscore))\s*(?:is|of|:|–|-)?\s*$/i;
const genericLabel = /\b(?:scored|rated|rating|reviews?|bewertung|puntuación|avis|comentarios|omdömen)\s*[:–-]?\s*$/i;
const grade = /^(?:rated\s*:\s*)?(?:exceptional|excellent|wonderful|superb|fabulous|very good|good|pleasant|review score|fair|poor|disappointing|bad)\b/i;
const count = /^\s*(?:[·|–—,()-]\s*)*(?:based on\s+|from\s+)?([\d, ]+)\s+(?:verified\s+)?(?:guest\s+)?(?:reviews?|ratings?)\b/i;

function value(raw:string, scale:number, suffix:string) {
  const score = Number(raw.replace(",","."));
  if (!Number.isFinite(score) || score<1 || score>scale) return;
  const total = suffix.match(count)?.[1]?.trim();
  return {score, scale, count:total && /^\d{1,7}$|^\d{1,3}(?:[, ]\d{3})+$/.test(total) ? total : undefined};
}

export function overallGuestScore(platform:string, title:string, description:string) {
  const scores: ReturnType<typeof value>[]=[];
  for (const excerpt of [title,...description.split(/\s*(?:…|\.{3,})\s*|\n+/)]) {
    const text = excerpt.replace(/\s+/g," ").trim();
    for (const match of text.matchAll(/(?<![\d.,/])((?:10|\d)(?:[.,]\d{1,2})?)\s*(?:\/|out of|av|sur|von|de)\s*(5|10)\b(?![.,/]\d)/gi)) {
      const before=text.slice(0,match.index).slice(-90);
      const after=text.slice(match.index+match[0].length);
      const labelled=overallLabel.test(before);
      if (subscore.test(before) && (!labelled || /(?:location|staff|comfort|cleanliness|facilities|breakfast|category)\s+(?:guest|review)\b/i.test(before))) continue;
      if (/(?:star classification|stars? hotel|hotel stars?|star rating)\s*[:–-]?\s*$/i.test(before) ||
          /^\s*(?:stars?\b|for\b|location\b|staff\b|cleanliness\b|comfort\b|facilities\b|category\b)/i.test(after)) continue;
      if (!labelled && !genericLabel.test(before) && !count.test(after)) continue;
      scores.push(value(match[1],Number(match[2]),after));
    }
    if (platform !== "Booking.com") continue;
    // The Booking.com summary often omits "/10". Require its complete
    // grade + review count block, or the explicit overall review heading.
    for (const match of text.matchAll(/(?<![\d.,/])((?:10|[1-9])(?:[.,]\d{1,2})?)\s+(?=[A-Za-z])/g)) {
      const before=text.slice(0,match.index).slice(-90);
      const after=text.slice(match.index+match[0].length);
      const label=after.match(grade);
      if (!label) continue;
      if (subscore.test(before) && !overallLabel.test(before) && !/reviews?\s*\)?[.!]?\s*$/i.test(before)) continue;
      const rest=after.slice(label[0].length).trimStart();
      const repeat=rest.match(/^(\d{1,2}(?:[.,]\d{1,2})?)(?=\s|[–,—-])/);
      if (repeat && Number(repeat[1].replace(",","."))!==Number(match[1].replace(",","."))) continue;
      const suffix=rest.slice(repeat?.[0].length??0);
      if (!count.test(suffix) || (!repeat && !/^rated:/i.test(after) && !/^\s*·/.test(suffix) &&
          !/(?:guest reviews(?: see availability)?|review score|scored)\s*[:–-]?\s*$/i.test(before))) continue;
      scores.push(value(match[1],10,suffix));
    }
  }
  const valid=scores.filter(item=>item!==undefined);
  if (valid.some(item=>item.score/item.scale!==valid[0].score/valid[0].scale)) return;
  return valid.find(item=>item.count) ?? valid[0];
}
