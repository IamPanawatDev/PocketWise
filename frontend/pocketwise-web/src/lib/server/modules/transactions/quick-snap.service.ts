import { AppError, ValidationErrorAppError } from "@/lib/server/api-error";
import { serverConfig } from "@/lib/server/config";
import { CategoryService } from "../categories/category.service";
import {
  TransactionResponse,
  TransactionService,
} from "./transaction.service";

export interface ParsedSnapItem {
  description: string;
  amount: number;
  categoryId: number | null;
}

export interface QuickSnapResult {
  createdCount: number;
  totalAmount: number;
  items: TransactionResponse[];
}

const CANDIDATE_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-flash-lite-latest",
  "gemini-3.1-flash-lite",
  "gemini-3.5-flash",
];

/**
 * Parse raw JSON text returned by Gemini into validated expense items.
 * Invalid items (missing description or non-positive amount) are filtered out,
 * and unknown categoryId values fall back to null.
 */
export function parseQuickSnapJson(
  rawText: string,
  validCategoryIds: Set<number>,
): ParsedSnapItem[] {
  let cleaned = rawText.trim();
  if (cleaned.startsWith("```")) {
    cleaned = cleaned
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return [];
  }

  const rawArray = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as { items?: unknown }).items)
      ? (parsed as { items: unknown[] }).items
      : [];

  const results: ParsedSnapItem[] = [];
  for (const entry of rawArray) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;

    const description =
      typeof record.description === "string"
        ? record.description.trim().slice(0, 500)
        : "";
    const amount = Number(record.amount);

    if (!description || !Number.isFinite(amount) || amount <= 0) {
      continue;
    }

    const rawCategoryId =
      record.categoryId === null || record.categoryId === undefined
        ? null
        : Number(record.categoryId);
    const categoryId =
      rawCategoryId !== null &&
      Number.isInteger(rawCategoryId) &&
      validCategoryIds.has(rawCategoryId)
        ? rawCategoryId
        : null;

    results.push({
      description,
      amount: Math.round(amount * 100) / 100,
      categoryId,
    });
  }

  return results;
}

async function callGeminiQuickSnap(
  apiKey: string,
  model: string,
  text: string,
  categoryList: { categoryId: number; categoryName: string }[],
  validCategoryIds: Set<number>,
): Promise<{ items: ParsedSnapItem[] | null; error?: string }> {
  const modelClean = model.startsWith("models/")
    ? model.slice("models/".length)
    : model;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelClean}:generateContent?key=${apiKey}`;

  const categoriesJson = JSON.stringify(categoryList);
  const prompt = `คุณคือผู้ช่วยแยกรายการค่าใช้จ่ายส่วนตัวจากข้อความภาษาพูด
วิเคราะห์ข้อความต่อไปนี้ แล้วแยกเป็นรายการค่าใช้จ่ายแต่ละรายการในรูปแบบ JSON Array เท่านั้น:
[
  {
    "description": "ชื่อรายการสั้นๆ กระชับ",
    "amount": 0.00,
    "categoryId": 123
  }
]

รายการหมวดหมู่ที่มีในระบบ (เลือก categoryId ที่เหมาะสมที่สุด หรือใส่ null หากไม่แน่ใจ):
${categoriesJson}

ข้อกำหนดสำคัญ:
- แยกทุกรายการที่พบในข้อความ (คั่นด้วยจุลภาค, เว้นวรรค, หรือขึ้นบรรทัดใหม่)
- description ต้องเป็นข้อความภาษาไทย/อังกฤษที่สื่อความหมายชัดเจน
- amount ต้องเป็นตัวเลขที่มากกว่า 0 เท่านั้น
- categoryId ต้องเป็นตัวเลข ID จากรายการหมวดหมู่ข้างบนเท่านั้น หรือ null
- ตอบกลับเป็น JSON Array ล้วนๆ ห้ามใส่คำอธิบายอื่น

ข้อความจากผู้ใช้:
"""
${text}
"""`;

  const payload = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: "application/json",
    },
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errorText = await res.text().catch(() => "");
      return {
        items: null,
        error: `Google API HTTP ${res.status} (${errorText.slice(0, 120)})`,
      };
    }

    const json = (await res.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };
    const responseText =
      json?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    if (!responseText) {
      return { items: null, error: "Empty response from Gemini" };
    }

    const items = parseQuickSnapJson(responseText, validCategoryIds);
    return { items };
  } catch (err: unknown) {
    return {
      items: null,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timeout);
  }
}

export class QuickSnapService {
  /**
   * Parse natural-language expense text via Gemini AI and create Cash expense transactions.
   */
  static async parseAndCreate(
    userId: number,
    rawText: unknown,
    rawTransactionDate?: unknown,
  ): Promise<QuickSnapResult> {
    const text = typeof rawText === "string" ? rawText.trim() : "";
    if (!text) {
      throw new ValidationErrorAppError("กรุณากรอกข้อความรายการค่าใช้จ่าย");
    }
    if (text.length > 2000) {
      throw new ValidationErrorAppError(
        "ข้อความต้องมีความยาวไม่เกิน 2,000 ตัวอักษร",
      );
    }

    let targetDate = new Date();
    if (typeof rawTransactionDate === "string" && rawTransactionDate.trim()) {
      const parsedDate = new Date(rawTransactionDate.trim());
      if (Number.isNaN(parsedDate.getTime())) {
        throw new ValidationErrorAppError("วันที่และเวลาที่ระบุไม่ถูกต้อง");
      }
      targetDate = parsedDate;
    }

    const apiKey = serverConfig.ocr.geminiApiKey || process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new AppError(
        "AI_SERVICE_UNAVAILABLE",
        "ระบบ AI สำหรับ Quick Snap ยังไม่ได้ตั้งค่า API Key (GEMINI_API_KEY)",
        503,
      );
    }

    const allCategories = await CategoryService.getAll(userId);
    const expenseCategories = allCategories
      .filter(
        (c) =>
          c.isActive &&
          (c.categoryType === "expense" || c.categoryType === "both"),
      )
      .map((c) => ({
        categoryId: c.categoryId,
        categoryName: c.categoryName,
      }));
    const validCategoryIds = new Set(expenseCategories.map((c) => c.categoryId));

    let parsedItems: ParsedSnapItem[] = [];
    let lastErrorReason: string | undefined;

    for (const model of CANDIDATE_MODELS) {
      const { items, error } = await callGeminiQuickSnap(
        apiKey,
        model,
        text,
        expenseCategories,
        validCategoryIds,
      );
      if (error) {
        lastErrorReason = error;
      }
      if (items && items.length > 0) {
        parsedItems = items;
        break;
      }
    }

    if (parsedItems.length === 0) {
      throw new AppError(
        "AI_EXTRACTION_FAILED",
        `ระบบ AI ไม่สามารถแยกรายการค่าใช้จ่ายจากข้อความนี้ได้${lastErrorReason ? ` (${lastErrorReason})` : " กรุณาลองพิมพ์ใหม่อีกครั้ง เช่น 'กาแฟ 65, ข้าวเที่ยง 80'"}`,
        422,
      );
    }

    const created: TransactionResponse[] = [];
    for (const item of parsedItems) {
      const tx = await TransactionService.create(userId, {
        transactionType: "expense",
        amount: item.amount,
        currencyCode: "THB",
        transactionDate: targetDate,
        description: item.description,
        categoryId: item.categoryId,
        bankAccountId: null,
        creditCardId: null,
        tagIds: [],
      });
      created.push(tx);
    }

    const totalAmount = created.reduce((sum, tx) => sum + tx.amount, 0);
    return {
      createdCount: created.length,
      totalAmount: Math.round(totalAmount * 100) / 100,
      items: created,
    };
  }
}
