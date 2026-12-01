"use client";

import { useCallback, useEffect, useState } from "react";
import { LoaderCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  clearRestoreGuard,
  getFallbackRefreshToken,
  refreshClientSession,
} from "@/lib/auth-refresh";

export function PwaEntryRestore() {
  const [status, setStatus] = useState<"restoring" | "transient_error">("restoring");
  const [message, setMessage] = useState("กำลังเชื่อมต่อเซสชันของคุณ...");

  const runRestore = useCallback(async () => {
    setStatus("restoring");
    setMessage("กำลังเชื่อมต่อเซสชันของคุณ...");

    const fallback = getFallbackRefreshToken();
    if (!fallback) {
      window.location.replace("/login");
      return;
    }

    const maxRetries = 2;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (attempt > 0) {
        setMessage(`การเชื่อมต่อไม่เสถียร กำลังลองใหม่อีกครั้ง (${attempt}/${maxRetries})...`);
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }

      const result = await refreshClientSession({ forceRefresh: true });
      if (result.status === "ok") {
        clearRestoreGuard();
        window.location.replace("/transactions");
        return;
      }

      if (result.status === "unauthorized") {
        window.location.replace("/login");
        return;
      }
    }

    setStatus("transient_error");
    setMessage("ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ชั่วคราว กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่");
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void runRestore();
    }, 0);
    return () => clearTimeout(timer);
  }, [runRestore]);

  return (
    <div className="flex min-h-[60dvh] flex-col items-center justify-center px-4 text-center">
      <div className="w-full max-w-sm rounded-2xl border border-[var(--pw-hairline)] bg-[var(--pw-surface-indigo)]/80 p-6 backdrop-blur-md">
        <div className="mb-4 flex justify-center">
          <LoaderCircle
            className={`size-8 text-[var(--pw-primary)] ${status === "restoring" ? "animate-spin" : ""}`}
          />
        </div>
        <h1 className="mb-1 text-lg font-bold text-[var(--pw-ink)]">
          {status === "restoring" ? "กำลังเข้าสู่ระบบอัตโนมัติ" : "เชื่อมต่อไม่สำเร็จชั่วคราว"}
        </h1>
        <p className="mb-5 text-sm text-[var(--pw-ink)]/70">{message}</p>

        {status === "transient_error" && (
          <div className="flex flex-col gap-2">
            <Button
              type="button"
              onClick={() => void runRestore()}
              className="w-full min-h-[44px] gap-2 bg-emerald-600 font-bold text-white shadow-md hover:bg-emerald-700 cursor-pointer"
            >
              <RefreshCw className="size-4" />
              <span>ลองเชื่อมต่อใหม่</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => window.location.replace("/login")}
              className="w-full min-h-[44px] cursor-pointer"
            >
              ไปหน้าเข้าสู่ระบบ
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
