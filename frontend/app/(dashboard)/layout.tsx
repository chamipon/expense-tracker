import { redirect } from "next/navigation";
import { identity } from "@/auth";
import { localMode } from "@/server/access";

export const dynamic = "force-dynamic";
export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (!localMode() && !(await identity()).approved) redirect("/signin");
  return children;
}
