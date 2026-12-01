import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getAccessToken, getRefreshToken } from "@/lib/server/auth";
import { PwaEntryRestore } from "@/features/auth/components/PwaEntryRestore";

async function DashboardEntryResolver() {
  const [access, refresh] = await Promise.all([
    getAccessToken(),
    getRefreshToken(),
  ]);

  if ((access && access.trim()) || (refresh && refresh.trim())) {
    redirect("/transactions");
  }

  return <PwaEntryRestore />;
}

export default function DashboardIndexPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[60dvh] items-center justify-center text-sm text-[var(--pw-ink)]/70">
          กำลังเตรียมข้อมูล...
        </div>
      }
    >
      <DashboardEntryResolver />
    </Suspense>
  );
}
