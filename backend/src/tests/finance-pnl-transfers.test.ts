import { beforeEach, describe, expect, it, vi } from "vitest";
import { FinanceService } from "../modules/finance/finance.service.js";

const mockTxQuery = vi.fn();
const mockTxQueryOne = vi.fn();

vi.mock("../db/client.js", () => ({
  query: vi.fn(),
  queryOne: vi.fn(),
  queryOneOrThrow: vi.fn(),
  runWithPlatformScope: (fn: () => Promise<unknown>) => fn(),
  withTenant: (_tenantId: string, fn: (tx: unknown) => Promise<unknown>) =>
    fn({
      query: (...args: unknown[]) => mockTxQuery(...args),
      queryOne: (...args: unknown[]) => mockTxQueryOne(...args),
      queryOneOrThrow: vi.fn(),
    }),
}));

describe("FinanceService.pnl: исключение внутренних переводов и начальных остатков", () => {
  const tenantId = "b9ea05c5-a1af-4ecd-86a6-ad75db68fe58";

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("фильтрует Internal transfer и Начальный остаток (category_id IS NULL) в SQL-запросах P&L и monthly", async () => {
    const finance = new FinanceService();

    mockTxQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("GROUP BY t.direction")) {
        return [
          {
            direction: "income",
            category_name: "Продажа запчастей",
            amount: "70750",
            is_capitalized_cost: false,
          },
          {
            direction: "income",
            category_name: "Оплата выполненных работ",
            amount: "44900",
            is_capitalized_cost: false,
          },
          {
            direction: "expense",
            category_name: "Аренда",
            amount: "17000",
            is_capitalized_cost: false,
          },
        ];
      }
      if (sql.includes("date_trunc('month'")) {
        return [
          {
            month_key: "2026-12",
            income: "115650",
            expenses: "17000",
            capitalized_costs: "0",
            tx_count: "20",
          },
        ];
      }
      return [];
    });

    mockTxQueryOne.mockResolvedValue({
      parts_cogs: "0",
      write_offs_count: "0",
      parts_revenue: "0",
      deal_products_revenue: "0",
      works_revenue: "0",
      stock_valuation: "0",
    });

    const res = await finance.pnl(tenantId, "2026-12-01T00:00:00.000Z", "2026-12-31T23:59:59.999Z", "Europe/Moscow");

    expect(res.income).toBe(115650);
    expect(res.expenses).toBe(17000);
    expect(res.netProfit).toBe(98650);
    expect(res.monthly).toHaveLength(1);
    expect(res.monthly?.[0]?.income).toBe(115650);

    const sqlCalls = mockTxQuery.mock.calls.map((c) => String(c[0]));
    const categorySql = sqlCalls.find((s) => s.includes("GROUP BY t.direction"));
    const monthlySql = sqlCalls.find((s) => s.includes("date_trunc('month'"));

    expect(categorySql).toContain("NOT IN ('Internal transfer', 'Начальный остаток')");
    expect(monthlySql).toContain("NOT IN ('Internal transfer', 'Начальный остаток')");
  });
});
