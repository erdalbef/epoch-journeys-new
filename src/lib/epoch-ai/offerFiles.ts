export const MB=1024*1024;
export const maxSource=20*MB, maxBatch=50*MB, maxDocuments=10;
export const extensions=".pdf,.docx,.xlsx,.eml,.zip";
export function checkOfferFiles(files:readonly {name:string;size:number}[]){
  if(files.length>maxDocuments) return "Choose up to 10 documents for one supplier.";
  let total=0;
  const names=new Set<string>();
  for(const f of files){
    const n=f.name.normalize("NFC").toLowerCase();
    if(!n || n.length>160 || /[\\/:*?"<>|\p{Cc}\p{Cf}]/u.test(n) || /^[. ]|^(?:con|aux|nul|prn|com\d|lpt\d)\./i.test(n)
      || !/\.(pdf|docx|xlsx|eml|zip)$/.test(n)) return "Use a short, distinct filename ending in PDF, DOCX, XLSX, EML or ZIP.";
    if(names.has(n))return "Two documents have the same name. Rename one or remove the duplicate.";
    names.add(n);
    if(!Number.isSafeInteger(f.size)||f.size<=0||f.size>maxSource)return "Each file must be between 1 byte and 20 MB.";
    total+=f.size;
  }
  return total>maxBatch?"Choose up to 50 MB in total.":"";
}
