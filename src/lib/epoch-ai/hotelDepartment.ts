// One contact page may cover several independently operated departments.
// Use the nearest preceding department heading within the same excerpt.
const unrelated = /\b(?:restaurants?|restaurang\w*|dining|table bookings?|bars?|cocktails?|spa|wellness|salon|fitness|brasserie|cafe|cadierbaren|verandan|matbaren|breakfast|concierge|recruitment|careers?|press office|media relations)\b/i;
const lodging = /\b(?:group(?:s| sales| bookings?| reservations?)?|sales|accommodation|room reservations?|hotel bookings?|reception|front desk|general enquiries|hotel reception|hotellrumsbokning|gruppbokning)\b/i;
const unwantedLocal = /^(?:(?:spa|bar|restaurant|dining|wellness|table|fitness|press|jobs|verandan|cadierbaren|matbaren)(?:reservations?|bookings?|sales)?\d*|(?:reservations?|bookings?)(?:spa|bar|restaurant|dining))$/i;

export function accommodationContact(email: string, text: string, title = "") {
  const [local, domain] = email.toLowerCase().split("@");
  if (!local || !domain || domain === "mdghs.com" || domain.endsWith(".mdghs.com")) return false;
  if (local.split(/[._+-]/).some(token => unwantedLocal.test(token))) return false;
  const index = text.toLowerCase().indexOf(email.toLowerCase());
  const prefix = index < 0 ? "" : text.slice(Math.max(0, index-135), index)
    .split(/…|[\w.+-]+@[\w.-]+/).at(-1) ?? "";
  const last = (pattern: RegExp) => [...prefix.matchAll(new RegExp(pattern.source,"gi"))].at(-1)?.index ?? -1;
  const bad = last(unrelated);
  if (bad >= 0) {
    const good = last(lodging);
    return good > bad && (/\b(?:room reservations?|accommodation|hotel bookings?|front desk)\b/i.test(prefix.slice(good)) ||
      /[|;\n]/.test(prefix.slice(bad,good)));
  }
  if (unrelated.test(title) && !lodging.test(prefix)) return false;
  return true;
}

export function hasOtherDepartment(text: string) {
  return unrelated.test(text);
}
