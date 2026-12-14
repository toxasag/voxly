import { describe, it, expect, vi, beforeEach } from "vitest";
import { ContactsService } from "../modules/crm/contacts/contacts.service.js";
import type { ContactRow } from "../modules/crm/contacts/contacts.types.js";

const mockQuery = vi.fn();
const mockQueryOne = vi.fn();
const mockTxQuery = vi.fn();
const mockTxQueryOne = vi.fn();
const mockTxQueryOneOrThrow = vi.fn();

vi.mock("../db/client.js", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  queryOne: (...args: unknown[]) => mockQueryOne(...args),
  transaction: async (
    fn: (tx: {
      query: typeof mockTxQuery;
      queryOne: typeof mockTxQueryOne;
      queryOneOrThrow: typeof mockTxQueryOneOrThrow;
    }) => Promise<unknown>,
  ) =>
    fn({
      query: mockTxQuery,
      queryOne: mockTxQueryOne,
      queryOneOrThrow: mockTxQueryOneOrThrow,
    }),
  withTenant: async (
    _tenantId: string,
    fn: (tx: {
      query: typeof mockTxQuery;
      queryOne: typeof mockTxQueryOne;
      queryOneOrThrow: typeof mockTxQueryOneOrThrow;
    }) => Promise<unknown>,
  ) =>
    fn({
      query: mockTxQuery,
      queryOne: mockTxQueryOne,
      queryOneOrThrow: mockTxQueryOneOrThrow,
    }),
  runWithTenantContext: async (_tenantId: string, fn: () => Promise<unknown>) => fn(),
  runWithPlatformScope: async (fn: () => Promise<unknown>) => fn(),
}));

describe("ContactsService preflight preview & safe delete strategies", () => {
  let service: ContactsService;
  const tenantId = "b9ea05c5-a1af-4ecd-86a6-ad75db68fe58";

  beforeEach(() => {
    vi.clearAllMocks();
    service = new ContactsService();
  });

  it("getRelationsPreview aggregates counts, conflicts, and protected finance flag", async () => {
    const c1 = "11111111-1111-1111-1111-111111111111";
    const c2 = "22222222-2222-2222-2222-222222222222";

    const row1: ContactRow = {
      id: c1,
      tenant_id: tenantId,
      first_name: "Евгений",
      last_name: "",
      middle_name: "",
      phone: "+79850996780",
      phone_country_code: "RU",
      phone_calling_code: "+7",
      additional_phones: [],
      email: "a@test.ru",
      telegram_username: null,
      telegram_chat_id: null,
      whatsapp: null,
      socials: [{ kind: "max", value: "+79850996780" }],
      job_title: "",
      company_name: "",
      company_id: null,
      channel: "max",
      linkedin_link: "",
      city: "",
      address: "",
      custom_fields: {},
      notes: "",
      created_by: null,
      created_at: new Date(),
      updated_at: new Date(),
      deals_count: "1",
      tasks_count: "0",
    };

    const row2: ContactRow = {
      ...row1,
      id: c2,
      first_name: "Евгений",
      last_name: "Иванов",
      phone: "+79368886820",
      email: "b@test.ru",
      channel: "phone",
    };

    mockTxQuery
      .mockResolvedValueOnce([{ id: c1 }, { id: c2 }]) // valid IDs
      .mockResolvedValueOnce([row1, row2]) // contact cards
      .mockResolvedValueOnce([{ id: "deal-1", title: "Ремонт", budget: 5000, currency: "RUB" }]) // dealSamples
      .mockResolvedValueOnce([
        {
          id: "rep-1",
          ticket_number: "№0061",
          equipment_type: "Пистолет",
          equipment_brand: "Toua",
          equipment_model: "GSN50",
          status: "intake",
        },
      ]) // repairSamples
      .mockResolvedValueOnce([{ contact_id: c1, cnt: "1" }]) // perDeals
      .mockResolvedValueOnce([{ contact_id: c2, cnt: "1" }]) // perRepairs
      .mockResolvedValueOnce([]) // perTasks
      .mockResolvedValueOnce([]) // perNotes
      .mockResolvedValueOnce([{ contact_id: c1, cnt: "3" }]) // perActivities
      .mockResolvedValueOnce([{ contact_id: c1, cnt: "4" }]) // perMessages
      .mockResolvedValueOnce([{ contact_id: c2, cnt: "1" }]) // perInvoices
      .mockResolvedValueOnce([]); // perTransactions

    mockTxQueryOne
      .mockResolvedValueOnce({ total: "1" }) // deals
      .mockResolvedValueOnce({ total: "1" }) // repairOrders
      .mockResolvedValueOnce({ total: "0" }) // tasks
      .mockResolvedValueOnce({ total: "0" }) // notes
      .mockResolvedValueOnce({ total: "3" }) // activities
      .mockResolvedValueOnce({ total: "4" }) // messages
      .mockResolvedValueOnce({ total: "1", paid_total: "1" }) // invoices + paidInvoices
      .mockResolvedValueOnce({ total: "0" }) // transactions
      .mockResolvedValueOnce({ total: "0" }); // conversions

    const preview = await service.getRelationsPreview(tenantId, { ids: [c1, c2] });

    expect(preview.totalContacts).toBe(2);
    expect(preview.counts.deals).toBe(1);
    expect(preview.counts.repairOrders).toBe(1);
    expect(preview.counts.paidInvoices).toBe(1);
    expect(preview.hasRelations).toBe(true);
    expect(preview.hasProtectedFinance).toBe(true);
    expect(preview.conflicts.hasFieldConflicts).toBe(true);
    expect(preview.conflicts.phones).toEqual(["+79850996780", "+79368886820"]);
    expect(preview.perContactCounts[c1]?.activities).toBe(3);
    expect(preview.perContactCounts[c2]?.repairOrders).toBe(1);
  });

  it("deleteContactsWithStrategy('transfer') moves all links to target before soft-delete", async () => {
    const sourceId = "11111111-1111-1111-1111-111111111111";
    const targetId = "22222222-2222-2222-2222-222222222222";

    mockTxQuery.mockResolvedValueOnce([{ id: sourceId }]); // existingRows
    mockTxQueryOne.mockResolvedValueOnce({
      id: targetId,
      first_name: "Евгений",
      last_name: "Петров",
      middle_name: "",
    });
    mockTxQuery
      .mockResolvedValueOnce([{ id: "d1" }]) // deals
      .mockResolvedValueOnce([{ id: "r1" }]) // repairs
      .mockResolvedValueOnce([{ id: "t1" }]) // tasks
      .mockResolvedValueOnce([{ id: "n1" }]) // notes
      .mockResolvedValueOnce([{ id: "a1" }, { id: "a2" }]) // activities
      .mockResolvedValueOnce([]) // yandex_chat_conversions
      .mockResolvedValueOnce([]) // soft delete contact
      .mockResolvedValueOnce([]); // audit log

    const summary = await service.deleteContactsWithStrategy(tenantId, [sourceId], {
      strategy: "transfer",
      targetContactId: targetId,
      actorId: "admin-1",
    });

    expect(summary.strategy).toBe("transfer");
    expect(summary.transferredToContactId).toBe(targetId);
    expect(summary.dealsTransferred).toBe(1);
    expect(summary.repairsTransferred).toBe(1);
    expect(summary.tasksTransferred).toBe(1);
    expect(summary.notesTransferred).toBe(1);
    expect(summary.activitiesTransferred).toBe(2);

    const repairCall = mockTxQuery.mock.calls.find((c) => String(c[0]).includes("UPDATE repair_orders"));
    expect(repairCall?.[1]).toEqual([targetId, tenantId, [sourceId], "Петров Евгений"]);
  });

  it("deleteContactsWithStrategy('cascade') preserves paid deals/repairs and cleans dangling activities", async () => {
    const sourceId = "11111111-1111-1111-1111-111111111111";

    mockTxQuery
      .mockResolvedValueOnce([{ id: sourceId }]) // existingRows
      .mockResolvedValueOnce([
        { id: "rep-paid", deal_id: "deal-paid", is_protected: true },
        { id: "rep-free", deal_id: null, is_protected: false },
      ]) // repairRows
      .mockResolvedValueOnce([
        { id: "deal-paid", is_protected: true },
        { id: "deal-free", is_protected: false },
      ]) // dealRows
      .mockResolvedValueOnce([{ id: "deal-paid" }]) // unlink protected deals
      .mockResolvedValueOnce([{ id: "deal-free" }]) // delete free deals
      .mockResolvedValueOnce([{ id: "msg-1" }, { id: "msg-2" }]) // delete deal_messages for free deals
      .mockResolvedValueOnce([{ id: "rep-paid" }]) // unlink protected repairs
      .mockResolvedValueOnce([{ id: "rep-free" }]) // delete free repairs
      .mockResolvedValueOnce([]) // hide draft invoices for deleted deals/repairs
      .mockResolvedValueOnce([{ id: "task-1" }]) // tasks deleted
      .mockResolvedValueOnce([]) // notes deleted
      .mockResolvedValueOnce([{ id: "act-1" }, { id: "act-2" }, { id: "act-3" }]) // contact_activities deleted
      .mockResolvedValueOnce([]) // yandex_chat_conversions unlink
      .mockResolvedValueOnce([]) // contacts soft delete
      .mockResolvedValueOnce([]); // audit log

    const summary = await service.deleteContactsWithStrategy(tenantId, [sourceId], {
      strategy: "cascade",
    });

    expect(summary.protectedFinancePreserved).toBe(true);
    expect(summary.dealsUnlinked).toBe(1);
    expect(summary.dealsDeleted).toBe(1);
    expect(summary.repairsUnlinked).toBe(1);
    expect(summary.repairsDeleted).toBe(1);
    expect(summary.messagesDeleted).toBe(2);
    expect(summary.activitiesCleaned).toBe(3);
  });
});
