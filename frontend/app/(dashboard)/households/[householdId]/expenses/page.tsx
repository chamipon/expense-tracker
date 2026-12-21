import Tracker from "@/components/tracker";
export default async function Page({
  params,
}: {
  params: Promise<{ householdId: string }>;
}) {
  return <Tracker householdId={(await params).householdId} />;
}
