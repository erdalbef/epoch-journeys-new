import TourDirectory, { type DirectoryProps } from "@/components/admin/operations/TourDirectory";
export const dynamic="force-dynamic";
export default async function Directory({searchParams}:DirectoryProps){
  const section="church";
  return TourDirectory({searchParams,section});
}
