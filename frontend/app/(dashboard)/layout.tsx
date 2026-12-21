import { redirect } from "next/navigation";
import { identity } from "@/auth";
import { localMode } from "@/server/access";
import { syncProfile } from "@/server/profile";
import { AccountProvider } from "@/components/account";

export const dynamic = "force-dynamic";
export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (localMode()) return children;
  const { user, approved } = await identity();
  if (!approved || !user) redirect("/signin");
  const member = await syncProfile(user);
  return <AccountProvider member={member}>{children}</AccountProvider>;
}
