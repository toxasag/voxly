import { describe, it, expect, vi, beforeEach } from "vitest";
import { DealsService } from "../modules/crm/deals/deals.service.js";

const mockQuery = vi.fn();
const mockQueryOne = vi.fn();
const mockTxQuery = vi.fn();
const mockTxQueryOne = vi.fn();
const mockTxQueryOneOrThrow = vi.fn();

vi.mock("../db/client.js", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  queryOne: (...args: unknown[]) => mockQueryOne(...args),
  runWithPlatformScope: (fn: () => Promise<unknown>) => fn(),
  withTenant: (_tenantId: string, fn: (tx: unknown) => Promise<unknown>) =>
    fn({
      query: (...args: unknown[]) => mockTxQuery(...args),
      queryOne: (...args: unknown[]) => mockTxQueryOne(...args),
      queryOneOrThrow: (...args: unknown[]) => mockTxQueryOneOrThrow(...args),
    }),
}));

vi.mock("../plugins/errorHandler.js", () => ({
  NotFoundError: class extends Error {},
  ValidationError: class extends Error {},
  UnprocessableEntityError: class extends Error {},
  AppError: class extends Error {},
}));

vi.mock("../modules/crm/leads/lead-notification.queue.js", () => ({
  leadNotificationQueue: {
    checkAndTriggerNotification: vi.fn(),
  },
}));

vi.mock("../modules/notifications/notification.queue.js", () => ({
  notificationQueue: {},
}));

vi.mock("../modules/analytics/conversion-dispatcher.service.js", () => ({
  conversionDispatcher: {},
}));

vi.mock("../modules/crm/contacts/contact-activity.service.js", () => ({
  ContactActivityService: class {},
}));

vi.mock("../modules/translation/message-translation.service.js", () => ({
  messageTranslationService: {},
}));

vi.mock("../modules/crm/chat/chat-events.js", () => ({
  chatEventBus: {},
}));

vi.mock("../modules/warehouse/warehouse.service.js", () => ({
  warehouseService: {
    consumeDealItemsInTx: vi.fn().mockResolvedValue([]),
  },
}));

describe("DealsService.syncDealCompletionFromRepairs", () => {
  let service: DealsService;
  const tenantId = "11111111-1111-1111-1111-111111111111";
  const dealId = "22222222-2222-2222-2222-222222222222";
  const pipelineId = "33333333-3333-3333-3333-333333333333";
  const initialStageId = "44444444-4444-4444-4444-444444444444";
  const wonStageId = "55555555-5555-5555-5555-555555555555";
  const userId = "66666666-6666-6666-6666-666666666666";

  beforeEach(() => {
    vi.clearAllMocks();
    service = new DealsService();
  });

  it("does not transition if deal has 2 repair orders and only 1 is completed and paid", async () => {
    mockTxQueryOne.mockResolvedValueOnce({
      active_orders: "2",
      completed_paid_orders: "1",
    });

    const moveStageSpy = vi.spyOn(service, "moveStage");

    await service.syncDealCompletionFromRepairs(tenantId, dealId, userId);

    expect(moveStageSpy).not.toHaveBeenCalled();
  });

  it("does not transition if deal has no repair orders", async () => {
    mockTxQueryOne.mockResolvedValueOnce({
      active_orders: "0",
      completed_paid_orders: "0",
    });

    const moveStageSpy = vi.spyOn(service, "moveStage");

    await service.syncDealCompletionFromRepairs(tenantId, dealId, userId);

    expect(moveStageSpy).not.toHaveBeenCalled();
  });

  it("does not transition if deal is already won", async () => {
    mockTxQueryOne.mockResolvedValueOnce({
      active_orders: "2",
      completed_paid_orders: "2",
    });

    mockTxQueryOne.mockResolvedValueOnce({
      id: dealId,
      pipeline_id: pipelineId,
      stage_id: wonStageId,
      created_by: userId,
      owner_id: userId,
      is_won: true,
    });

    const moveStageSpy = vi.spyOn(service, "moveStage");

    await service.syncDealCompletionFromRepairs(tenantId, dealId, userId);

    expect(moveStageSpy).not.toHaveBeenCalled();
  });

  it("automatically moves deal to won stage when ALL repair orders are issued and paid", async () => {
    mockTxQueryOne.mockResolvedValueOnce({
      active_orders: "2",
      completed_paid_orders: "2",
    });

    mockTxQueryOne.mockResolvedValueOnce({
      id: dealId,
      pipeline_id: pipelineId,
      stage_id: initialStageId,
      created_by: userId,
      owner_id: userId,
      is_won: false,
    });

    mockTxQueryOne.mockResolvedValueOnce({
      id: wonStageId,
    });

    const moveStageSpy = vi.spyOn(service, "moveStage").mockResolvedValueOnce(null);

    await service.syncDealCompletionFromRepairs(tenantId, dealId, userId);

    expect(moveStageSpy).toHaveBeenCalledWith(tenantId, dealId, wonStageId, userId);
  });
});
