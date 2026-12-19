// Browser-only financial import preparation. No network or database writes.
const MiB = 1024 * 1024;
export const LIMITS = { files: 500, selectedBytes: 128 * MiB, archiveBytes: 100 * MiB, entryBytes: 20 * MiB, expandedBytes: 256 * MiB };
const extensions = new Set(["pdf", "jpg", "jpeg", "png", "webp", "doc", "docx", "xls", "xlsx", "txt", "csv"]);
export type PreviewRow = { source: string; path: string; bytes: number; proofCode: string; kind: string; sha256: string; status: "ready" | "duplicate" | "unsupported" | "empty"; duplicateOf?: string };
export type InputFile = Blob & { name: string };
export type Preview = { rows: PreviewRow[]; errors: string[] };
const u16 = (v: DataView, p: number) => v.getUint16(p, true);
const u32 = (v: DataView, p: number) => v.getUint32(p, true);
function ensure(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
function safePath(name: string) {
  ensure(name.length > 0 && name.length <= 512 && !/[\x00-\x1f\x7f\\:]/.test(name) && !name.startsWith("/") && !name.split("/").some(p => p === ".." || p === "."), "Unsafe archive path.");
  return name;
}
const crcTable = Uint32Array.from({length:256}, (_, i) => { let c = i; for(let j=0;j<8;j++) c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0); return c >>> 0; });
function crc32(bytes: Uint8Array) { let c = 0xffffffff; for(const b of bytes) c = (c >>> 8) ^ crcTable[(c ^ b) & 255]; return (c ^ 0xffffffff) >>> 0; }
type Entry = { name: string; size: number; compressed: number; start: number; method: number; crc: number; directory: boolean };
// Ordinary single-disk ZIP only; reject encryption, ZIP64 and unsupported codecs.
function readDirectory(buffer: ArrayBuffer): Entry[] {
  const v = new DataView(buffer), bytes = new Uint8Array(buffer); const n = v.byteLength;
  let end = -1;
  for(let p=n-22;p>=Math.max(0,n-65557);p--) if(u32(v,p)===0x06054b50 && p+22+u16(v,p+20)===n) { end=p; break; }
  ensure(end>=0,"Invalid ZIP end record.");
  const count=u16(v,end+10), length=u32(v,end+12), offset=u32(v,end+16);
  ensure(u16(v,end+4)===0 && u16(v,end+6)===0 && u16(v,end+8)===count && count<=LIMITS.files && offset+length===end,"Unsupported or oversized ZIP directory (ZIP64/multi-disk not supported).");
  let p=offset, total=0; const result:Entry[]=[]; const names=new Set<string>();
  for(let i=0;i<count;i++) {
    ensure(p+46<=end && u32(v,p)===0x02014b50,"Invalid ZIP central directory.");
    const flags=u16(v,p+8), method=u16(v,p+10), crc=u32(v,p+16), compressed=u32(v,p+20), size=u32(v,p+24), nameLen=u16(v,p+28), extra=u16(v,p+30), comment=u16(v,p+32), local=u32(v,p+42);
    const next=p+46+nameLen+extra+comment;
    ensure(next<=end && u16(v,p+34)===0 && (flags & 0x2041)===0 && [0,8].includes(method),"Encrypted, multi-disk or unsupported ZIP entry.");
    const raw=bytes.subarray(p+46,p+46+nameLen);
    const name=safePath(new TextDecoder("utf-8",{fatal:true}).decode(raw));
    ensure(!names.has(name),"Duplicate archive path; rename the entries before importing."); names.add(name);
    const unixType=(u32(v,p+38)>>>16)&0xf000;
    ensure(unixType===0 || unixType===0x8000 || unixType===0x4000,"Archive contains a non-regular file.");
    ensure(size<=LIMITS.entryBytes && compressed<=LIMITS.archiveBytes,"ZIP entry exceeds the 20 MiB expanded limit."); total+=size;
    ensure(total<=LIMITS.expandedBytes,"ZIP expansion limit exceeded.");
    ensure(local+30<=offset && u32(v,local)===0x04034b50 && u16(v,local+6)===flags && u16(v,local+8)===method,"Invalid ZIP local header.");
    const ln=u16(v,local+26), lx=u16(v,local+28), start=local+30+ln+lx;
    ensure(ln===nameLen && start+compressed<=offset && raw.every((b,j)=>b===bytes[local+30+j]),"ZIP local filename or length mismatch.");
    const directory=name.endsWith("/");
    ensure(!directory || size===0,"Invalid directory entry.");
    result.push({name,size,compressed,start,method,crc,directory}); p=next;
  }
  ensure(p===end,"Unexpected ZIP central-directory data.");
  return result;
}
async function unpack(buffer:ArrayBuffer, entry:Entry):Promise<Uint8Array<ArrayBuffer>> {
  const compressed=buffer.slice(entry.start,entry.start+entry.compressed);
  let out:Uint8Array<ArrayBuffer>;
  if(entry.method===0){ensure(entry.size===entry.compressed,"Invalid stored ZIP entry.");out=new Uint8Array(compressed);}
  else {
    out=new Uint8Array(entry.size); let pos=0;
    const reader=new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    try { while(true){const {done,value}=await reader.read();if(done)break;ensure(pos+value.length<=entry.size,"ZIP expanded beyond declared size.");out.set(value,pos);pos+=value.length;}ensure(pos===entry.size,"ZIP expanded size mismatch."); }
    catch(e){await reader.cancel().catch(()=>{});throw e;} finally {reader.releaseLock();}
  }
  ensure(crc32(out)===entry.crc,"ZIP CRC mismatch.");return out;
}
function hint(name:string) {
  const base=name.split("/").pop()!;const ext=base.split(".").pop()!.toLowerCase();
  const proofCode=base.match(/^([DPW]\d{1,6})(?=[ _.-])/i)?.[1].toUpperCase()??"";
  const kind=/\.(xlsx|xls|csv)$/i.test(base)?"Spreadsheet / register":/\.(jpg|jpeg|png|webp)$/i.test(base)?"Photograph / scan":ext==="pdf"?"PDF document":ext==="txt"?"Text / instructions":"Other document";
  return {ext,proofCode,kind};
}
export async function buildImportPreview(files:InputFile[], onProgress:(message:string)=>void=()=>{}, options:{includePackageMetadata?:boolean;onLocalPdf?:(hash:string,data:Uint8Array<ArrayBuffer>)=>Promise<void>}={}):Promise<Preview> {
  ensure(files.length>0 && files.length<=LIMITS.files,"Select 1 to 500 input files.");
  ensure(files.reduce((s,f)=>s+f.size,0)<=LIMITS.selectedBytes,"Selected files exceed 128 MiB.");
  ensure(globalThis.crypto?.subtle,"A secure browser context is required for SHA-256.");
  const rows:PreviewRow[]=[], errors:string[]=[]; const hashes=new Map<string,PreviewRow[]>(); let expanded=0, examined=0;
  async function add(source:string,path:string, size:number, load:()=>Promise<Uint8Array<ArrayBuffer>>){
    const {ext,proofCode,kind}=hint(path);
    const metadata=options.includePackageMetadata===true && ext==="json" && /(?:^|\/)\w[^/]*manifest\.json$/i.test(path) && size<=64*1024;
    const row:PreviewRow={source,path,bytes:size,proofCode,kind:metadata?"Package manifest":kind,sha256:"",status:"ready"};
    if(!extensions.has(ext) && !metadata) row.status="unsupported";
    else if(!size) row.status="empty";
    else {
      const data=await load();const digest=await crypto.subtle.digest("SHA-256",data);
      row.sha256=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
      if (ext==="pdf" && size<=4*MiB && options.onLocalPdf) await options.onLocalPdf(row.sha256,data.slice());
      const group=hashes.get(row.sha256);
      if(group){group.push(row);} else hashes.set(row.sha256,[row]);
    }
    rows.push(row);
  }
  for(const file of files){
    onProgress(`Inspecting ${file.name} (${rows.length} documents)`);
    try {
      safePath(file.name);ensure(file.size>0,"Empty input file.");
      if(/\.zip$/i.test(file.name)){
        ensure(file.size<=LIMITS.archiveBytes,"ZIP exceeds 100 MiB.");const buf=await file.arrayBuffer();const entries=readDirectory(buf).filter(e=>!e.directory);
        const size=entries.reduce((s,e)=>s+e.size,0);
        ensure(examined+entries.length<=LIMITS.files && expanded+size<=LIMITS.expandedBytes,"Batch file or expanded-byte limit exceeded.");examined+=entries.length;expanded+=size;
        for(const e of entries){onProgress(`Inspecting ${file.name}: ${e.name}`);try{await add(file.name,e.name,e.size,()=>unpack(buf,e));}catch(err){errors.push(`${file.name} :: ${e.name}: ${err instanceof Error?err.message:"Unable to inspect entry."}`);}}
      } else {
        ensure(file.size<=LIMITS.entryBytes && examined+1<=LIMITS.files && expanded+file.size<=LIMITS.expandedBytes,"File or batch size limit exceeded."); examined++;expanded+=file.size;
        await add(file.name,file.name,file.size,async()=>new Uint8Array(await file.arrayBuffer()));
      }
    }catch(err){errors.push(`${file.name}: ${err instanceof Error?err.message:"Unable to inspect file."}`);}
  }
  // Keep every document and proof reference in the preview.
  // Prefer a coded file, then a filename without a copy marker.
  const preference = (row: PreviewRow) =>
    (row.proofCode ? 2 : 0) +
    (/(?:^|[\s_.-])copy(?:[\s_.-]|$)/i.test(
      row.path.split("/").pop() ?? row.path
    ) ? 0 : 1);

  for (const group of hashes.values()) {
    if (group.length < 2) continue;

    const primary = group.reduce((best, row) =>
      preference(row) > preference(best) ? row : best
    );

    const reference = `${primary.source} :: ${primary.path}`;

    for (const row of group) {
      if (row !== primary) {
        row.status = "duplicate";
        row.duplicateOf = reference;
      }
    }
  }

  return {rows,errors};
}

// Reuse the same bounded ZIP directory and CRC checks when a user explicitly
// selects one inspected entry for a bank movement preview. No disk extraction.
export async function extractImportArchiveFile(file: InputFile, entryPath: string, expectedSha256: string, maxBytes: number): Promise<File> {
  ensure(/\.zip$/i.test(file.name) && file.size > 0 && file.size <= LIMITS.archiveBytes, "Select a supported ZIP archive.");
  safePath(file.name);
  ensure(Number.isSafeInteger(maxBytes) && maxBytes > 0 && maxBytes <= LIMITS.entryBytes, "Invalid extraction limit.");
  ensure(/^[a-f0-9]{64}$/.test(expectedSha256), "A reviewed entry fingerprint is required.");
  ensure(globalThis.crypto?.subtle, "A secure browser context is required for SHA-256.");
  const buffer = await file.arrayBuffer();
  const entry = readDirectory(buffer).find(e => !e.directory && e.name === entryPath);
  ensure(entry && entry.size > 0 && entry.size <= maxBytes, "Selected archive entry is missing, empty or too large.");
  const bytes = await unpack(buffer, entry);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const actual = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
  ensure(actual === expectedSha256, "Archive entry has changed. Inspect the ZIP again.");
  const name = entry.name.split("/").pop()!;
  return new File([bytes], name, { type: "application/octet-stream" });
}
