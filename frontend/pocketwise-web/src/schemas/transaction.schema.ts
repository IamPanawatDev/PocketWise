import { z } from "zod";
import { isThailandDateTimeInput } from "@/lib/utils";

export const transactionSchema = z.object({
  transactionType: z.enum(["income", "expense", "transfer"]),
  amount: z.coerce.number({ message: "กรุณาระบุจำนวนเงิน" }).positive("จำนวนเงินต้องมากกว่า 0"),
  currencyCode: z.string().length(3, "รหัสสกุลเงินต้องเป็น 3 ตัวอักษร").default("THB"),
  transactionDate: z.string()
    .min(1, "ต้องระบุวันที่รายการ")
    .refine(
      isThailandDateTimeInput,
      "กรุณาระบุวันที่และเวลาเป็นปี ค.ศ. (หากใช้ปี พ.ศ. กรุณาแปลงเป็น ค.ศ.)",
    ),
  description: z.string().max(500).nullable().optional(),
  categoryId: z.number().nullable().optional(),
  bankAccountId: z.number().nullable().optional(),
  creditCardId: z.number().nullable().optional(),
  tagIds: z.array(z.number()).max(20, "แท็กต้องไม่เกิน 20 รายการ"),
});

export type TransactionFormValues = z.infer<typeof transactionSchema>;

export const quickSnapSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, "กรุณากรอกหรือวางข้อความรายการค่าใช้จ่าย")
    .max(2000, "ข้อความต้องมีความยาวไม่เกิน 2,000 ตัวอักษร"),
  transactionDate: z
    .string()
    .min(1, "ต้องระบุวันที่รายการ")
    .refine(
      isThailandDateTimeInput,
      "กรุณาระบุวันที่และเวลาเป็นปี ค.ศ. (หากใช้ปี พ.ศ. กรุณาแปลงเป็น ค.ศ.)",
    ),
});

export type QuickSnapFormValues = z.infer<typeof quickSnapSchema>;
