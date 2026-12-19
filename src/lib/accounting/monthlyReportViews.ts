import type { MonthlyPackData, PackCell, PackTable } from "./monthlyAccountantPack";

type Columns = [string, string, string[]];
const movementColumns: Columns[] = [
  ["Bank movements","Bank movements",["Account","Statement date","Transaction date","Value date","Description","Bank reference","Debit","Credit","Currency","Line balance"]],
  ["Bank totals","By bank account",["Account","Currency","Imported lines","Debit","Credit","Net movement"]],
  ["Statement records","Bank evidence",["Account","Statement date","Currency","Opening balance","Closing balance","Movement count"]],
];
const incomeColumns: Columns[] = [
  ["Bank credits for review","Bank credits",["Transaction date","Account","Bank reference","Description","Currency","Credit"]],
  ["Issued sales records","Invoices and credit notes",["Document date","Document number","Customer","Type","Status","Currency","Subtotal","Tax","Total amount","Paid amount","Balance","Due date"]],
  ["Customer payments","Customer payments",["Payment date","Reference","Method","Status","Currency","Amount"]],
];
const expenseColumns: Columns[] = [
  ["Bank debits for review","Bank debits",["Transaction date","Account","Bank reference","Description","Currency","Debit"]],
  ["Supplier documents","Supplier documents",["Invoice date","Reference","Supplier","Type","Approval status","Payment status","Currency","Approved amount","Credit amount","Paid amount","Balance","Due date"]],
  ["Supplier payments","Supplier payments",["Payment date","Reference","Supplier","Supplier invoice reference","Document type","Method","Currency","Amount"]],
  ["Expense records","Expense records",["Expense date","Invoice date","Reference","Supplier or vendor","Direction","Category","Approval status","Payment status","Payment source","Payment method","Paid date","Payment reference","Currency","Amount","Gross","Net","Tax","Original currency","Original amount","Base currency","Base amount","Reimbursed amount"]],
  ["Cash records","Cash records",["Date","Direction","Counterparty","Reference","Currency","Amount"]],
];

function input(tables:PackTable[],name:string) {
  const matches=tables.filter(t=>t.name===name);
  if(matches.length!==1) throw Error("Monthly table missing or ambiguous.");
  const t=matches[0];
  if(new Set(t.headers).size!==t.headers.length||t.rows.some(r=>r.length!==t.headers.length))
    throw Error("Unexpected monthly columns.");
  return t;
}
function column(t:PackTable,name:string){
  const i=t.headers.indexOf(name);
  if(i<0) throw Error("Missing monthly column.");
  return i;
}

// Construct new worksheets. Never copy internal notes, free-form record titles or review fields.
function project(tables:PackTable[],schema:Columns[]):PackTable[]{
  return schema.map(([source,name,keys])=>{
    const t=input(tables,source);
    const headers=t.headers.includes("Proof codes")?[...keys,"Proof codes"]:[...keys];
    const indexes=headers.map(k=>column(t,k));
    return {name,headers,note:"",rows:t.rows.map(row=>indexes.map(i=>row[i]))};
  });
}

export function officeViews(d:MonthlyPackData) {
  const movements=project(d.movements,movementColumns);
  const income=project(d.income,incomeColumns);
  const expenses=project(d.expenses,expenseColumns);
  // Reconcile each side to the exact bank observations, preserving duplicate references.
  const lines=movements[0].rows;
  const credits:PackCell[][]=[],debits:PackCell[][]=[];
  for(const r of lines){
    if((r[6]==null)===(r[7]==null)) throw Error("Ambiguous bank direction.");
    const amount=r[6]??r[7];
    if(typeof amount!=="number"||!Number.isFinite(amount)||amount<0) throw Error("Invalid bank amount.");
    const common=[r[2],r[0],r[5],r[4],r[8],amount];
    if(movements[0].headers.includes("Proof codes"))common.push(r[10]);
    (r[6]==null?credits:debits).push(common);
  }
  if(d.statementRowCount!==lines.length||JSON.stringify(credits)!==JSON.stringify(income[0].rows)||
    JSON.stringify(debits)!==JSON.stringify(expenses[0].rows))throw Error("Bank coverage mismatch.");
  return {movements,income,expenses};
}

// Link only by existing record IDs within this snapshot. Never use a filename, date or amount match.
export function linkProofs(tables:PackTable[],links:Map<string,Set<string>>):PackTable[]{
  return tables.map(t=>{
    const keys=t.evidenceKeys;
    if(!keys)return t;
    if(keys.length!==t.rows.length)throw Error("Proof references incomplete.");
    return {...t,headers:[...t.headers,"Proof codes"],rows:t.rows.map((r,i)=>[...r,[...(links.get(keys[i])??[])].join(", ")])};
  });
}

type Rollup=[string,string,string,string,string,string];
const summaries:Rollup[]=[
  ["Issued sales records","Customer","Type","Status","Total amount","Sales documents"],
  ["Supplier documents","Supplier","Type","Approval status","Approved amount","Supplier documents"],
  ["Expense records","Supplier or vendor","Direction","Approval status","Amount","Expense records"],
  ["Customer payments","Group","Method","Status","Amount","Customer payments"],
  ["Supplier payments","Supplier","Document type","Approval status","Amount","Supplier payments"],
];

export function adminViews(d:MonthlyPackData):PackTable[]{
  const summary:PackTable={name:"By counterparty",headers:["Register","Counterparty","CRM reference","Type","Record or document status","Currency","Records","Recorded amount"],rows:[],
    note:"Separate registers can overlap. CRM references indicate the supplier or booking partner. Names alone are display groups. Blank totals indicate an incomplete amount."};
  const items:PackTable={name:"Item detail",headers:["Register","Date","Counterparty","CRM reference","Reference","Type","Record or document status","Currency","Recorded amount","Proof codes"],rows:[],
    note:"A blank proof field means no included original was linked directly. Check the proof index for additional evidence."};
  const groups=new Map<string,{values:PackCell[];count:number;cents:number;unknown:boolean}>();
  for(const [source,party,type,status,amount,register] of summaries){
    const t=input([...d.income,...d.expenses],source);
    const idx=[party,type,status,amount,"Currency",source==="Issued sales records"?"Document number":"Reference"].map(k=>column(t,k));
    for(const [i,r] of t.rows.entries()){
      const [who,kind,state,value,currency,ref]=idx.map(j=>r[j]);
      const crm=t.crmKeys?.[i]??"";
      const fields=[register,who||"Unspecified",crm,kind,state,currency];
      const key=JSON.stringify([register,crm?["crm",crm]:["name",who],kind,state,currency]);
      const g=groups.get(key)??{values:fields,count:0,cents:0,unknown:false};
      if(g.values[1]!==fields[1])g.values[1]="Multiple names · see Item detail";
      g.count++;
      if(value==null)g.unknown=true;
      else{
        const cents=Math.round(Number(value)*100);
        if(!Number.isSafeInteger(cents)||!Number.isSafeInteger(cents+g.cents)||Math.abs(Number(value)*100-cents)>0.00001)g.unknown=true;
        else g.cents+=cents;
      }
      groups.set(key,g);
      items.rows.push([register,r[0],who,crm,ref,kind,state,currency,value,r[t.headers.indexOf("Proof codes")]??""]);
    }
  }
  for(const g of groups.values())summary.rows.push([...g.values,g.count,g.unknown?null:g.cents/100]);
  return [summary,items];
}
