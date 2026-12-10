# Quick Expense Snap Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the **Quick Expense Snap** feature so users can enter/paste casual expense text (e.g., `"กาแฟ 65, ข้าวเที่ยง 80, ค่าเดินทาง 45"` or multi-line), have Gemini AI parse items and match existing categories, default payment method to Cash (`bankAccountId: null`, `creditCardId: null`), and save directly to real transactions in one click from both `/transactions` and the global Quick Add BottomSheet.

**Architecture:** A server-side route handler `POST /api/v1/transactions/quick-snap` fetches the user's active expense categories, calls Gemini API using the existing `GEMINI_API_KEY` (`serverConfig.ocr.geminiApiKey`), validates the structured JSON array, and creates each transaction via `TransactionService.create`. On the frontend, a dedicated `QuickExpenseSnapForm` component is mounted inside a `BottomSheet` on `/transactions` and as a mode tab inside `DashboardShell`'s global Quick Add `BottomSheet`.

**Tech Stack:** Next.js 16 (App Router + Gateway Route Handlers), Drizzle ORM, TypeScript, React 19, Zod, React Hook Form, TanStack Query, Tailwind CSS v4 (`--pw-*` tokens), Sonner, Lucide React.

**Spec:** `docs/superpowers/specs/2026-12-11-quick-expense-snap-design.md`

## Global Constraints

- **No new packages:** Do NOT run `npm install` or add any dependencies.
- **UI/UX rules:** Follow `pocketwise-ui-ux` and `DESIGN.md`: `BottomSheet` on mobile `< sm`, mobile button order (`order-1` primary/save, `order-2` cancel), solid filled loading button (`bg-emerald-600 hover:bg-emerald-700 text-white font-bold disabled:opacity-85 disabled:text-white` with `<Loader2 className="size-4 animate-spin text-white" />`), `toast.success` / `toast.error` via `sonner`.
- **Database:** Local Docker DB only during development (`localhost:5432/pocketwise_db`). No schema changes.
- **Stop at Step 5:** Complete through QA verification and report results to the user; do NOT commit/push/deploy unless instructed.

## Review Focus

- Empty, whitespace-only, or overly long (`> 2000` chars) input text → must return `400 VALIDATION_ERROR` and show inline validation error without calling Gemini.
- Missing `GEMINI_API_KEY` → must return `503 AI_SERVICE_UNAVAILABLE` with clear Thai message.
- AI returns invalid JSON, empty array, negative/zero/NaN amounts, or unknown `categoryId` → invalid items are filtered out; if none remain, return `422 AI_EXTRACTION_FAILED` without creating partial/corrupt rows; unknown `categoryId` falls back to `null`.
- Thai numbers/formats (e.g. `"กาแฟ 65 บาท"`, multi-line, comma-separated) → parsed cleanly into separate transactions with `bankAccountId: null`, `creditCardId: null` (Cash).
- Cache invalidation after save → `["transactions"]`, `["budgets"]`, `["reports"]`, `["bank-accounts"]`, `["credit-cards"]` must all refresh immediately.

---

### Task 1: Backend Quick Snap Service & Route

**Files:**
- Create: `frontend/pocketwise-web/src/lib/server/modules/transactions/quick-snap.service.ts`
- Modify: `frontend/pocketwise-web/src/lib/server/modules/transactions/transaction.router.ts`

**Interfaces:**
- Consumes: `serverConfig.ocr.geminiApiKey`, `CategoryService.getAll(userId)`, `TransactionService.create(userId, req)`, `AppError`
- Produces:
  - `QuickSnapService.parseAndCreate(userId: number, text: string): Promise<{ createdCount: number; totalAmount: number; items: TransactionResponse[] }>`
  - `parseQuickSnapJson(rawText: string, validCategoryIds: Set<number>): ParsedSnapItem[]` (pure exported helper for unit testing)
  - Route `POST /api/v1/transactions/quick-snap`

- [ ] **Step 1: Create `quick-snap.service.ts` with pure parser helper and Gemini integration**

Implement `parseQuickSnapJson(rawText, validCategoryIds)` and `QuickSnapService.parseAndCreate(userId, text)`:
- Validate `text.trim()` is non-empty and `<= 2000` chars (throw `ValidationErrorAppError` otherwise).
- Check `apiKey = serverConfig.ocr.geminiApiKey || process.env.GEMINI_API_KEY`; throw `new AppError("AI_SERVICE_UNAVAILABLE", "ระบบ AI สำหรับ Quick Snap ยังไม่ได้ตั้งค่า API Key (GEMINI_API_KEY)", 503)` if missing.
- Fetch active categories via `CategoryService.getAll(userId)`, filter `c.isActive && (c.categoryType === "expense" || c.categoryType === "both")`.
- Call Gemini `generateContent` endpoint with candidate models `["gemini-3.5-flash-lite", "gemini-flash-lite-latest", "gemini-3.1-flash-lite", "gemini-3.5-flash"]` (8s timeout each, `responseMimeType: "application/json"`, `temperature: 0.1`), prompting for JSON array `[{ "description": string, "amount": number, "categoryId": number | null }]`.
- Validate parsed items (`description` non-empty trimmed string capped at 500 chars, finite `amount > 0`, `categoryId` in `validCategoryIds` else `null`). If 0 valid items, throw `new AppError("AI_EXTRACTION_FAILED", "ระบบ AI ไม่สามารถแยกรายการค่าใช้จ่ายจากข้อความนี้ได้ กรุณาลองพิมพ์ใหม่อีกครั้ง เช่น 'กาแฟ 65, ข้าวเที่ยง 80'", 422)`.
- Create each item sequentially via `TransactionService.create(userId, { transactionType: "expense", amount: item.amount, currencyCode: "THB", transactionDate: now, description: item.description, categoryId: item.categoryId, bankAccountId: null, creditCardId: null, tagIds: [] })`.
- Return `{ createdCount: created.length, totalAmount, items: created }`.

- [ ] **Step 2: Register `POST transactions/quick-snap` in `transaction.router.ts`**

Add `gatewayRegistry.register("POST", "transactions/quick-snap", async (ctx) => { ... })` calling `QuickSnapService.parseAndCreate(user.userId, body?.text)` and returning `jsonSuccess(result, 201)`.

- [ ] **Step 3: Verify TypeScript compilation**

Run: `npx tsc --noEmit` in `frontend/pocketwise-web`
Expected: Exit code 0 with no errors.

---

### Task 2: Frontend Types, Schema, Hook & Textarea Primitive

**Files:**
- Modify: `frontend/pocketwise-web/src/types/transaction.types.ts`
- Modify: `frontend/pocketwise-web/src/schemas/transaction.schema.ts`
- Modify: `frontend/pocketwise-web/src/features/transactions/hooks/useTransactions.ts`
- Create: `frontend/pocketwise-web/src/components/ui/textarea.tsx`

**Interfaces:**
- Produces:
  - `QuickSnapRequest`, `QuickSnapResponse` in `src/types/transaction.types.ts`
  - `quickSnapSchema`, `QuickSnapFormValues` in `src/schemas/transaction.schema.ts`
  - `useQuickSnapTransactions()` in `src/features/transactions/hooks/useTransactions.ts`
  - `Textarea` component in `src/components/ui/textarea.tsx`

- [ ] **Step 1: Add `QuickSnapRequest` & `QuickSnapResponse` to `src/types/transaction.types.ts`**
- [ ] **Step 2: Add `quickSnapSchema` & `QuickSnapFormValues` to `src/schemas/transaction.schema.ts`**
- [ ] **Step 3: Add `useQuickSnapTransactions()` to `src/features/transactions/hooks/useTransactions.ts`** (invalidating `transactions`, `budgets`, `reports`, `bank-accounts`, `credit-cards`)
- [ ] **Step 4: Create `src/components/ui/textarea.tsx`** using the same `--pw-*` CSS tokens as `src/components/ui/input.tsx`.

---

### Task 3: `QuickExpenseSnapForm` Component

**Files:**
- Create: `frontend/pocketwise-web/src/features/transactions/components/QuickExpenseSnapForm.tsx`

**Interfaces:**
- Consumes: `useQuickSnapTransactions`, `quickSnapSchema`, `Textarea`, `FormField`, `Button`, `formatCurrency`, `toast`
- Produces: `QuickExpenseSnapForm({ onClose }: { onClose: () => void })`

- [ ] **Step 1: Implement `QuickExpenseSnapForm.tsx`**
  - Uses `useForm<QuickSnapFormValues>({ resolver: zodResolver(quickSnapSchema), defaultValues: { text: "" } })`.
  - Renders `FormField` wrapping `Textarea` (`rows={4}`, placeholder with Thai example `"เช่น กาแฟ 65, ข้าวเที่ยง 80, ค่าเดินทาง 45\nหรือแยกทีละบรรทัด..."`).
  - Shows subtle info strip: `"ช่องทางชำระเงินเริ่มต้น: 💵 เงินสด • AI จะเดาหมวดหมู่และบันทึกลงรายการทันที"`.
  - Shows inline error alert if API returns an error.
  - Action footer with `flex flex-col sm:flex-row sm:justify-end gap-2`:
    - Submit button (`order-1 sm:order-2`, `bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-md disabled:opacity-85 disabled:text-white disabled:bg-emerald-600`): shows `<Loader2 className="size-4 animate-spin text-white" /> กำลังแยกและบันทึก...` when `isPending`, else `<Sparkles className="size-4" /> บันทึกลง Transactions`.
    - Cancel button (`order-2 sm:order-1`, `variant="outline"`): `"ยกเลิก"`.
  - On success: `toast.success(\`บันทึกสำเร็จ ${res.createdCount} รายการ (รวม ${formatCurrency(res.totalAmount, "THB")})\`)` and calls `onClose()`.

---

### Task 4: Integrate into `/transactions` & Global Quick Add (`DashboardShell`)

**Files:**
- Modify: `frontend/pocketwise-web/src/features/transactions/components/TransactionList.tsx`
- Modify: `frontend/pocketwise-web/src/components/shared/DashboardShell.tsx`

- [ ] **Step 1: Integrate into `TransactionList.tsx`**
  - Add state `showQuickSnap` (`boolean`).
  - Add **"Quick Snap (AI)"** button (`Sparkles` icon, `variant="outline"` or accent style) next to **"เพิ่มรายการ"** in Desktop header (`sm+`) and in Mobile action area (`< sm`).
  - Add `<BottomSheet open={showQuickSnap} onOpenChange={setShowQuickSnap} title="Quick Expense Snap (AI)" description="พิมพ์หรือวางข้อความรายจ่าย ให้ AI แยกและบันทึกทันที">` rendering `<QuickExpenseSnapForm onClose={() => setShowQuickSnap(false)} />`.

- [ ] **Step 2: Integrate into `DashboardShell.tsx`**
  - Add state `quickAddMode: "manual" | "snap"` (reset to `"manual"` when `isQuickAddOpen` opens/closes).
  - Inside the Global Quick Add `BottomSheet` (`isQuickAddOpen`), add a segmented 2-tab switcher (`กรอกปกติ` | `Quick Snap (AI)`) at the top, rendering `<TransactionForm />` when `"manual"` and `<QuickExpenseSnapForm />` when `"snap"`.

---

### Task 5: Quality Gates & Tier 2 QA Verification

**Files:**
- Test: `frontend/pocketwise-web` (`npm run lint`, `npm run build`, and Playwright/API verification)

- [ ] **Step 1: Run Smart Scoped Quality Gates**
  - Run `npm run lint` and `npm run build` in `frontend/pocketwise-web`.
  - Expected: Both pass with exit code 0.
- [ ] **Step 2: Verify Runtime & UI**
  - Test `QuickExpenseSnap` UI on Desktop and Mobile viewports (including `BottomSheet`, loading state, error state, and real transaction creation on Local Docker DB if running, or API response verification).
  - Report results to user and stop at Step 5.
