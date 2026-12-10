"use client";

import { useEffect, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { AlertCircle, Calendar, Loader2, Sparkles } from "lucide-react";
import { quickSnapSchema, type QuickSnapFormValues } from "@/schemas/transaction.schema";
import { zodResolver } from "@/lib/zod-resolver";
import { useQuickSnapTransactions } from "@/features/transactions/hooks/useTransactions";
import { ApiError } from "@/lib/api-client";
import { formatDisplayDateTime } from "@/lib/date-utils";
import {
  formatCurrency,
  thailandDateTimeInputToUtcIso,
  toThailandDateTimeInputValue,
} from "@/lib/utils";
import { triggerHaptic } from "@/lib/haptic";
import { Button } from "@/components/ui/button";
import { DateTimeInput } from "@/components/ui/date-input";
import { FormField } from "@/components/ui/form-field";
import { Textarea } from "@/components/ui/textarea";

export interface QuickExpenseSnapFormProps {
  onClose: () => void;
}

export function QuickExpenseSnapForm({ onClose }: QuickExpenseSnapFormProps) {
  const quickSnap = useQuickSnapTransactions();
  const [serverError, setServerError] = useState<string | null>(null);
  const [isCustomDateTime, setIsCustomDateTime] = useState(false);

  const {
    control,
    register,
    handleSubmit,
    reset,
    setValue,
    formState: { errors },
  } = useForm<QuickSnapFormValues>({
    resolver: zodResolver(quickSnapSchema),
    defaultValues: {
      text: "",
      transactionDate: "",
    },
  });

  useEffect(() => {
    setValue("transactionDate", toThailandDateTimeInputValue(new Date()));
  }, [setValue]);

  const transactionDate = useWatch({ control, name: "transactionDate" });

  const onSubmit = async (values: QuickSnapFormValues) => {
    setServerError(null);
    triggerHaptic("light");

    try {
      const result = await quickSnap.mutateAsync({
        text: values.text,
        transactionDate: thailandDateTimeInputToUtcIso(values.transactionDate),
      });
      triggerHaptic("success");
      toast.success(
        `บันทึกรายการสำเร็จ ${result.createdCount} รายการ (รวม ${formatCurrency(result.totalAmount, "THB")})`,
      );
      reset({
        text: "",
        transactionDate: toThailandDateTimeInputValue(new Date()),
      });
      setIsCustomDateTime(false);
      onClose();
    } catch (err: unknown) {
      triggerHaptic("heavy");
      const message =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "ไม่สามารถแยกรายการและบันทึกได้ กรุณาลองใหม่อีกครั้ง";
      setServerError(message);
      toast.error(message);
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      <FormField
        label="พิมพ์หรือวางรายการค่าใช้จ่าย"
        htmlFor="quick-snap-text"
        error={errors.text?.message}
      >
        <Textarea
          id="quick-snap-text"
          rows={4}
          autoFocus
          disabled={quickSnap.isPending}
          placeholder={`เช่น "กาแฟ 65, ข้าวเที่ยง 80, ค่าเดินทาง 45"\nหรือแยกทีละบรรทัด:\nชานมไข่มุก 55\nค่าวิน 25`}
          aria-invalid={Boolean(errors.text)}
          {...register("text", {
            onChange: () => {
              if (serverError) setServerError(null);
            },
          })}
        />
        <p className="mt-1.5 text-[11px] text-[var(--pw-ink)]/55">
          พิมพ์ติดกันคั่นด้วยจุลภาค หรือขึ้นบรรทัดใหม่ได้ทันที
        </p>
      </FormField>

      {!isCustomDateTime ? (
        <div className="flex items-center justify-between rounded-[var(--pw-rounded-sm)] border border-[var(--pw-hairline)] bg-[var(--pw-surface-indigo)]/40 px-3 py-2 text-xs">
          <span className="inline-flex items-center gap-1.5 text-[var(--pw-ink)]/80">
            <Calendar className="size-3.5 text-[var(--pw-primary)] shrink-0" />
            <span>
              วันที่:{" "}
              <strong className="font-medium text-[var(--pw-ink)]">
                {transactionDate ? formatDisplayDateTime(transactionDate) : "เวลาปัจจุบัน"}
              </strong>
            </span>
          </span>
          <button
            type="button"
            disabled={quickSnap.isPending}
            onClick={() => setIsCustomDateTime(true)}
            className="text-[11px] font-semibold text-[var(--pw-link)] hover:underline cursor-pointer disabled:opacity-50"
          >
            เปลี่ยนวันที่
          </button>
        </div>
      ) : (
        <FormField
          label="วันที่และเวลา (สำหรับจดย้อนหลัง)"
          htmlFor="quick-snap-date"
          error={errors.transactionDate?.message}
        >
          <div className="space-y-1.5">
            <Controller
              control={control}
              name="transactionDate"
              render={({ field }) => (
                <DateTimeInput
                  id="quick-snap-date"
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                />
              )}
            />
            <div className="flex justify-end">
              <button
                type="button"
                disabled={quickSnap.isPending}
                onClick={() => {
                  setValue("transactionDate", toThailandDateTimeInputValue(new Date()), {
                    shouldDirty: true,
                  });
                  setIsCustomDateTime(false);
                }}
                className="text-[11px] text-[var(--pw-ink)]/60 hover:text-[var(--pw-link)] cursor-pointer"
              >
                รีเซ็ตเป็นปัจจุบัน &amp; ซ่อน
              </button>
            </div>
          </div>
        </FormField>
      )}

      <div className="flex flex-wrap items-center gap-2 rounded-[var(--pw-rounded-sm)] border border-[var(--pw-hairline)] bg-[var(--pw-surface-indigo)]/60 px-3 py-2 text-xs text-[var(--pw-ink)]/75">
        <span className="inline-flex items-center gap-1 font-medium text-[var(--pw-ink)]">
          💵 บันทึกเป็นเงินสดและจัดหมวดหมู่ให้อัตโนมัติ
        </span>
      </div>

      {serverError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[var(--pw-rounded-sm)] border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-400"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <span>{serverError}</span>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:justify-end gap-2 pt-2">
        <Button
          type="submit"
          disabled={quickSnap.isPending}
          className="order-1 sm:order-2 w-full sm:w-auto bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-md disabled:opacity-85 disabled:text-white disabled:bg-emerald-600 cursor-pointer"
        >
          {quickSnap.isPending ? (
            <>
              <Loader2 className="size-4 animate-spin text-white" />
              กำลังแยกและบันทึก...
            </>
          ) : (
            <>
              <Sparkles className="size-4" />
              บันทึกลง Transactions
            </>
          )}
        </Button>

        <Button
          type="button"
          variant="outline"
          disabled={quickSnap.isPending}
          onClick={onClose}
          className="order-2 sm:order-1 w-full sm:w-auto cursor-pointer"
        >
          ยกเลิก
        </Button>
      </div>
    </form>
  );
}
