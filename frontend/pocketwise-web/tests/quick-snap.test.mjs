import assert from "node:assert/strict";
import { gatewayRegistry } from "../src/lib/server/gateway-registry";
import { registerTransactionRoutes } from "../src/lib/server/modules/transactions/transaction.router";
import {
  parseQuickSnapJson,
  QuickSnapService,
} from "../src/lib/server/modules/transactions/quick-snap.service";

async function runTests() {
  // 1. Route registration check
  registerTransactionRoutes();
  assert.ok(
    gatewayRegistry.match("POST", ["transactions", "quick-snap"]),
    "POST transactions/quick-snap should be registered",
  );

  // 2. parseQuickSnapJson: valid JSON array + category validation
  const validCategories = new Set([1, 2, 5]);
  const parsed = parseQuickSnapJson(
    JSON.stringify([
      { description: "กาแฟ", amount: 65, categoryId: 1 },
      { description: "ข้าวเที่ยง", amount: 80.5, categoryId: 999 }, // unknown categoryId -> null
      { description: "ค่าเดินทาง", amount: 45, categoryId: null },
      { description: "รายการผิดปกติ", amount: -10, categoryId: 2 }, // filtered out
      { description: "   ", amount: 50, categoryId: 2 }, // filtered out
      { description: "ศูนย์บาท", amount: 0, categoryId: 2 }, // filtered out
    ]),
    validCategories,
  );

  assert.equal(parsed.length, 3);
  assert.deepEqual(parsed[0], { description: "กาแฟ", amount: 65, categoryId: 1 });
  assert.deepEqual(parsed[1], { description: "ข้าวเที่ยง", amount: 80.5, categoryId: null });
  assert.deepEqual(parsed[2], { description: "ค่าเดินทาง", amount: 45, categoryId: null });

  // 3. parseQuickSnapJson: markdown code fence + invalid JSON
  const fenced = parseQuickSnapJson(
    "```json\n[{\"description\": \"ชานม\", \"amount\": 55, \"categoryId\": 5}]\n```",
    validCategories,
  );
  assert.equal(fenced.length, 1);
  assert.deepEqual(fenced[0], { description: "ชานม", amount: 55, categoryId: 5 });
  assert.deepEqual(parseQuickSnapJson("not json", validCategories), []);

  // 4. QuickSnapService.parseAndCreate input validation
  await assert.rejects(
    () => QuickSnapService.parseAndCreate(1, "   "),
    (err) => err?.code === "VALIDATION_ERROR" && err?.statusCode === 422,
  );
  await assert.rejects(
    () => QuickSnapService.parseAndCreate(1, "a".repeat(2001)),
    (err) => err?.code === "VALIDATION_ERROR" && err?.statusCode === 422,
  );
  await assert.rejects(
    () => QuickSnapService.parseAndCreate(1, "กาแฟ 65", "not-a-valid-date"),
    (err) => err?.code === "VALIDATION_ERROR" && err?.statusCode === 422,
  );

  console.log("✅ quick-snap.test.mjs passed!");
}

runTests().catch((err) => {
  console.error("❌ quick-snap.test.mjs failed:", err);
  process.exit(1);
});
