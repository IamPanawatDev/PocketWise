# Quick Expense Snap — Design Specification

**Date:** 2026-12-11  
**Status:** Pending Approval  
**Scope:** Full-Stack (Next.js Server Route Handler + React UI)

---

## 1. Intent & Why

Users often jot down multiple small daily expenses in natural Thai/English text (e.g., `"กาแฟ 65, ข้าวเที่ยง 80, ค่าเดินทาง 45"` or multi-line notes). Entering each item one by one through the full transaction form creates unnecessary friction. **Quick Expense Snap** lets users paste or type casual text, have Gemini AI split the items, extract descriptions and amounts, match them to the user's existing categories, default payment method to **เงินสด** (`bankAccountId: null`, `creditCardId: null`), and immediately save them as real transactions in one click.

---

## 2. Goals, Non-Goals & Anti-Goals

- **Goals:**
  - Single-step flow: type/paste text → click **"บันทึกลง Transactions"** → AI parses + server saves all items immediately.
  - Reuse existing `GEMINI_API_KEY` (`serverConfig.ocr.geminiApiKey`) on the server side only (never expose keys to client).
  - Match each item to an existing active `expense` (or `both`) category owned/visible to the user via `CategoryService.getAll(userId)`.
  - Default every snapped transaction to: `transactionType: "expense"`, `currencyCode: "THB"`, `bankAccountId: null`, `creditCardId: null` (Cash / เงินสด), `transactionDate: new Date().toISOString()`, `tagIds: []`.
  - Accessible from **both**:
    1. A dedicated **"Quick Snap (AI)"** button & `BottomSheet` modal on `/transactions` (`TransactionList.tsx`).
    2. A mode tab (`กรอกปกติ` | `Quick Snap (AI)`) inside the global **"บันทึกรายการด่วน"** `BottomSheet` (`DashboardShell.tsx`) so mobile users can reach it from the bottom nav **"จดด่วน"** button anywhere in the app.
  - Adhere to `pocketwise-ui-ux` and `DESIGN.md` (`BottomSheet` on mobile `< sm`, solid filled loading button with `<Loader2 />`, Sonner `toast.success` / `toast.error`, no new npm packages).

- **Non-Goals:**
  - No intermediate review/edit step before saving (per user request: avoids duplicate entry). Users can edit individual saved transactions in `/transactions` afterward if needed.
  - No support for income, transfers, custom dates, or credit card/bank account selection in Quick Snap text (defaults strictly to expense + cash + current date/time).
  - No database schema changes.

- **Anti-Goals:**
  - Saving partial/corrupted items with invalid amounts (`<= 0` or `NaN`).
  - Bloating `TransactionForm.tsx` with AI textarea state.

---

## 3. Approaches Considered

1. **Approach 1 (Dedicated `/transactions` button + `BottomSheet`):** Clean separation, zero clutter on `TransactionForm`, but requires navigating to `/transactions` first.
2. **Approach 2 (Tab inside global "บันทึกรายการด่วน" in `DashboardShell`):** Accessible from any page via mobile **"จดด่วน"** FAB, slightly adds a 2-tab switcher to the quick-add sheet.
3. **Selected Approach (Both 1 + 2):** Build a standalone `QuickExpenseSnapForm` component and mount it in both places — as a dedicated **"Quick Snap (AI)"** button + `BottomSheet` on `/transactions`, and as a **"Quick Snap (AI)"** tab alongside `TransactionForm` inside `DashboardShell`'s global quick-add `BottomSheet`.

---

## 4. Architecture & Data Contract

### Backend (`src/lib/server/modules/transactions/`)
- **New Endpoint:** `POST /api/v1/transactions/quick-snap` (registered in `transaction.router.ts` via `gatewayRegistry.register("POST", "transactions/quick-snap", ...)`).
- **Request Body:**
  ```ts
  { text: string } // non-empty, max 2000 chars
  ```
- **Server Flow (`quick-snap.service.ts` or method in `TransactionService`):**
  1. Validate `text` is non-empty string.
  2. Check `serverConfig.ocr.geminiApiKey || process.env.GEMINI_API_KEY`; throw `AppError("AI_SERVICE_UNAVAILABLE", ..., 503)` if missing.
  3. Fetch user's active categories (`CategoryService.getAll(user.userId)`), filtering to `isActive` and `categoryType === "expense" || categoryType === "both"`.
  4. Send prompt + category list (`categoryId`, `categoryName`) to Gemini API (`generativelanguage.googleapis.com/v1beta/models/...:generateContent`, using the same candidate model fallback pattern as `GeminiOcrService`) requesting strict JSON array:
     `[{ "description": string, "amount": number, "categoryId": number | null }]`
  5. Validate parsed items: ensure array is non-empty, each `description` is trimmed non-empty, `amount` is finite `> 0`, and `categoryId` (if non-null) exists in the user's fetched category list (otherwise fallback to `null`).
  6. For each valid item, call `TransactionService.create(user.userId, { transactionType: "expense", amount, currencyCode: "THB", transactionDate: new Date(), description, categoryId, bankAccountId: null, creditCardId: null, tagIds: [] })`.
  7. Return `201 Created` with:
     ```ts
     {
       createdCount: number;
       totalAmount: number;
       items: TransactionResponse[];
     }
     ```
- **Error Handling:**
  - Empty/invalid input → `400 VALIDATION_ERROR`
  - Missing `GEMINI_API_KEY` → `503 AI_SERVICE_UNAVAILABLE`
  - AI cannot parse any valid expense item → `422 AI_EXTRACTION_FAILED` with clear Thai message

### Frontend (`src/features/transactions/` & `src/components/shared/`)
- **Types (`src/types/transaction.types.ts`):** `QuickSnapRequest`, `QuickSnapResponse`.
- **Schema (`src/schemas/transaction.schema.ts`):** `quickSnapSchema` (Zod validation for `text`).
- **Hook (`src/features/transactions/hooks/useTransactions.ts`):** `useQuickSnapTransactions()` calling `POST /api/v1/transactions/quick-snap` and invalidating `["transactions"]`, `["budgets"]`, `["reports"]`, `["bank-accounts"]`, `["credit-cards"]` on success.
- **Component (`src/features/transactions/components/QuickExpenseSnapForm.tsx`):**
  - Clean `Textarea` (or styled `<textarea>` matching `DESIGN.md` tokens) with placeholder example (`เช่น "กาแฟ 65, ข้าวเที่ยง 80, ค่าเดินทาง 45" หรือแยกบรรทัด`).
  - Helper hint badge: ช่องทางชำระเงินเริ่มต้น **💵 เงินสด** • เดาหมวดหมู่อัตโนมัติด้วย AI.
  - Inline validation / API error banner.
  - Bottom action buttons following `pocketwise-ui-ux` mobile order:
    - Primary solid filled button (`order-1`, `bg-emerald-600 hover:bg-emerald-700 text-white font-bold disabled:opacity-85 disabled:text-white`): **"บันทึกลง Transactions"** / Loading state `<Loader2 className="size-4 animate-spin text-white" /> กำลังแยกและบันทึก...`
    - Cancel button (`order-2`, `variant="outline"`): **"ยกเลิก"**
  - On success: `toast.success(...)` showing count & total amount (e.g. `บันทึกสำเร็จ 3 รายการ (รวม 190 บาท)`), then close modal/sheet.
- **Integration Points:**
  1. `TransactionList.tsx`: Add **"Quick Snap (AI)"** button (`Sparkles` icon) in Desktop header & Mobile action area, opening a `BottomSheet` with `QuickExpenseSnapForm`.
  2. `DashboardShell.tsx`: Add a compact 2-tab segmented control (`กรอกปกติ` | `Quick Snap (AI)`) at the top of the Global Quick Add `BottomSheet` (`isQuickAddOpen`), rendering either `TransactionForm` or `QuickExpenseSnapForm`.

---

## 5. Verification Plan

- Typecheck & build: `npm run lint` and `npm run build` (Smart Scoped Quality Gate for Next.js).
- Tier 2 QA: Verify `POST /api/v1/transactions/quick-snap` endpoint behavior, UI rendering on Desktop & Mobile viewports, loading/error states, and real transaction creation on Local Docker DB.
