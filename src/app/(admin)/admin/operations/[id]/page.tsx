import { notFound } from "next/navigation";
import { readDashboard } from "@/lib/operations/read";
import TourDashboard from "@/components/admin/operations/TourDashboard";

export const dynamic="force-dynamic";
type Props={params:Promise<{id:string}>;searchParams:Promise<{scope?:string;view?:string}>};
export default async function TourOperations({params,searchParams}:Props){
  const {id}=await params;
  const {scope="tour",view="overview"}=await searchParams;
  if(typeof scope!=="string"||typeof view!=="string"||scope.length>160)notFound();
  const data=await readDashboard(id,scope,view);
  return <TourDashboard data={data} view={view}/>;
}
