"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api-client";
import type {
  BulkDeleteTransactionsRequest,
  CreateTransactionRequest,
  QuickSnapRequest,
  QuickSnapResponse,
  TransactionFilter,
  TransactionPagedResult,
  TransactionResponse,
  UpdateTransactionRequest,
} from "@/types/transaction.types";

function buildQuery(
  filter: TransactionFilter,
  sortBy: "transactionDate" | "amount",
  sortDesc: boolean,
): string {
  const params = new URLSearchParams();
  if (filter.categoryId !== undefined) params.set("categoryId", String(filter.categoryId));
  if (filter.tagId !== undefined) params.set("tagId", String(filter.tagId));
  if (filter.bankAccountId !== undefined) params.set("bankAccountId", String(filter.bankAccountId));
  if (filter.creditCardId !== undefined) params.set("creditCardId", String(filter.creditCardId));
  if (filter.sourceType) params.set("sourceType", filter.sourceType);
  if (filter.type) params.set("type", filter.type);
  if (filter.fromDate) params.set("fromDate", filter.fromDate);
  if (filter.toDate) params.set("toDate", filter.toDate);
  if (filter.q) params.set("q", filter.q);
  params.set("sortBy", sortBy);
  params.set("sortDesc", String(sortDesc));
  const qs = params.toString();
  return `/api/v1/transactions${qs ? `?${qs}` : ""}`;
}

export function useTransactions(
  filter: TransactionFilter,
  page = 1,
  sortBy: "transactionDate" | "amount" = "transactionDate",
  sortDesc = true,
) {
  const query = buildQuery(filter, sortBy, sortDesc);
  return useQuery({
    queryKey: ["transactions", filter, page, sortBy, sortDesc],
    queryFn: () =>
      apiClient.get<TransactionPagedResult>(`${query}&page=${page}&pageSize=20`),
  });
}

export function useCreateTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateTransactionRequest) =>
      apiClient.post<TransactionResponse>("/api/v1/transactions", body),
    onSuccess: () => Promise.all([
      qc.invalidateQueries({ queryKey: ["transactions"], refetchType: "all" }),
      qc.invalidateQueries({ queryKey: ["budgets"], refetchType: "all" }),
      qc.invalidateQueries({ queryKey: ["reports"], refetchType: "all" }),
      qc.invalidateQueries({ queryKey: ["bank-accounts"] }),
      qc.invalidateQueries({ queryKey: ["credit-cards"] }),
    ]),
  });
}

export function useUpdateTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: UpdateTransactionRequest }) =>
      apiClient.put<TransactionResponse>(`/api/v1/transactions/${id}`, body),
    onSuccess: () => Promise.all([
      qc.invalidateQueries({ queryKey: ["transactions"], refetchType: "all" }),
      qc.invalidateQueries({ queryKey: ["budgets"], refetchType: "all" }),
      qc.invalidateQueries({ queryKey: ["reports"], refetchType: "all" }),
      qc.invalidateQueries({ queryKey: ["bank-accounts"] }),
      qc.invalidateQueries({ queryKey: ["credit-cards"] }),
    ]),
  });
}

export function useDeleteTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) =>
      apiClient.delete<unknown>(`/api/v1/transactions/${id}`),
    onSuccess: () => Promise.all([
      qc.invalidateQueries({ queryKey: ["transactions"], refetchType: "all" }),
      qc.invalidateQueries({ queryKey: ["budgets"], refetchType: "all" }),
      qc.invalidateQueries({ queryKey: ["reports"], refetchType: "all" }),
      qc.invalidateQueries({ queryKey: ["bank-accounts"] }),
      qc.invalidateQueries({ queryKey: ["credit-cards"] }),
    ]),
  });
}

export function useBulkDeleteTransactions() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: BulkDeleteTransactionsRequest) =>
      apiClient.post<number>("/api/v1/transactions/bulk-delete", body),
    onSuccess: () => Promise.all([
      qc.invalidateQueries({ queryKey: ["transactions"], refetchType: "all" }),
      qc.invalidateQueries({ queryKey: ["budgets"], refetchType: "all" }),
      qc.invalidateQueries({ queryKey: ["reports"], refetchType: "all" }),
      qc.invalidateQueries({ queryKey: ["bank-accounts"] }),
      qc.invalidateQueries({ queryKey: ["credit-cards"] }),
    ]),
  });
}

export function useQuickSnapTransactions() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: QuickSnapRequest) =>
      apiClient.post<QuickSnapResponse>("/api/v1/transactions/quick-snap", body),
    onSuccess: () => Promise.all([
      qc.invalidateQueries({ queryKey: ["transactions"], refetchType: "all" }),
      qc.invalidateQueries({ queryKey: ["budgets"], refetchType: "all" }),
      qc.invalidateQueries({ queryKey: ["reports"], refetchType: "all" }),
      qc.invalidateQueries({ queryKey: ["bank-accounts"] }),
      qc.invalidateQueries({ queryKey: ["credit-cards"] }),
    ]),
  });
}
