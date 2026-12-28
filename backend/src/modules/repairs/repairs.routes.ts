import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { z } from "zod";
import { RepairsService } from "./repairs.service.js";
import { equipmentHistoryService } from "./equipment-history.service.js";
import { InvoicesService } from "../finance/invoices.service.js";
import { innLookupService } from "../integrations/inn-lookup.service.js";
import {
  changePaymentStatusSchema,
  changeStatusSchema,
  createBatchRepairSchema,
  createNoteSchema,
  createPartSchema,
  createPhotoSchema,
  createRepairSchema,
  createRepairServiceCatalogSchema,
  createWorkSchema,
  createWorksBatchSchema,
  renameDictionaryItemSchema,
  repairPaymentStatusSchema,
  repairPrioritySchema,
  repairStatusSchema,
  updatePartSchema,
  updateRepairSchema,
  updateWorkSchema,
} from "./repairs.types.js";
import { authenticatePlugin } from "../../plugins/authenticate.js";
import { NotFoundError } from "../../plugins/errorHandler.js";
import { bulkActionSchema, sortDirSchema } from "../../lib/table-query.js";

const listQuerySchema = z.object({
  deal_id: z.string().uuid().optional(),
  status: z.union([repairStatusSchema, z.literal("active")]).optional(),
  payment_status: repairPaymentStatusSchema.optional(),
  priority: repairPrioritySchema.optional(),
  master_id: z.string().uuid().optional(),
  customer_id: z.string().uuid().optional(),
  search: z.string().max(200).optional(),
  limit: z.coerce.number().int().positive().max(100).default(25),
  offset: z.coerce.number().int().nonnegative().default(0),
  sort: z.string().max(64).optional(),
  order: sortDirSchema.optional(),
  sort_by: z.string().max(64).optional(),
  sort_dir: sortDirSchema.optional(),
});

const clientLookupQuerySchema = z.object({
  phone: z.string().max(100).optional(),
  query: z.string().max(200).optional(),
  company_query: z.string().max(200).optional(),
});

const addDictionaryItemSchema = z.object({
  name: z.string().min(1, "Name is required").max(200),
  brand_id: z.string().uuid().optional(),
  brand_name: z.string().max(200).optional(),
});

const categoryParamSchema = z.object({
  category: z.string().min(1).max(50),
});

const dictionaryItemParamsSchema = z.object({
  category: z.string().min(1).max(50),
  id: z.string().min(1).max(150),
});

const serialQuerySchema = z.object({
  serial: z.string().min(1).max(100),
});

const booleanQueryFlag = z
  .preprocess((v) => (v === undefined ? undefined : v === "true" || v === "1" || v === true), z.boolean())
  .optional();

const equipmentHistoryQuerySchema = z.object({
  search: z.string().max(200).optional(),
  date_from: z.string().max(40).optional(),
  date_to: z.string().max(40).optional(),
  status: z.union([repairStatusSchema, z.literal("all"), z.literal("active"), z.literal("completed")]).optional(),
  payment_status: repairPaymentStatusSchema.optional(),
  equipment_type: z.string().max(100).optional(),
  equipment_brand: z.string().max(100).optional(),
  master_id: z.string().uuid().optional(),
  serial_mode: z.enum(["all", "with_serial", "without_serial"]).optional(),
  only_repeat: booleanQueryFlag,
  only_warranty: booleanQueryFlag,
  only_debt: booleanQueryFlag,
  limit: z.coerce.number().int().positive().max(100).default(25),
  offset: z.coerce.number().int().nonnegative().default(0),
  sort_by: z.string().max(64).optional(),
  sort_dir: sortDirSchema.optional(),
});

const equipmentUnitHistoryQuerySchema = z.object({
  equipment_key: z.string().max(300).optional(),
  serial: z.string().max(100).optional(),
  limit: z.coerce.number().int().positive().max(200).default(50),
  offset: z.coerce.number().int().nonnegative().default(0),
}).refine((data) => Boolean(data.equipment_key?.trim() || data.serial?.trim()), {
  message: "equipment_key or serial is required",
});

const equipmentExportQuerySchema = equipmentHistoryQuerySchema.extend({
  mode: z.enum(["units", "log"]).default("units"),
});

function canViewEquipmentMargin(request: FastifyRequest): boolean {
  return request.permissions.has("finance:read") || request.permissions.has("tenant:admin");
}

const idParamsSchema = z.object({ id: z.string().uuid("id must be a UUID") });

const nestedParamsSchema = z.object({
  id: z.string().uuid("id must be a UUID"),
  itemId: z.string().uuid("itemId must be a UUID"),
});

/**
 * Service Center route group. Mounted at /api/v1/repairs by app.ts.
 *
 * Every route requires authentication, the `service_center` module to be
 * installed for the tenant, and the matching service_center permission.
 */
export default async function repairsRoutes(app: FastifyInstance): Promise<void> {
  await app.register(authenticatePlugin);

  const service = new RepairsService();

  const moduleInstalled = app.requireModule("service_center");
  const canRead = [moduleInstalled, app.requirePermission("service_center:read")];
  const canWrite = [moduleInstalled, app.requirePermission("service_center:write")];

  // -------------------------------------------------------------------------
  // Orders
  // -------------------------------------------------------------------------

  app.get("", { onRequest: canRead }, async (request, reply) => {
    const params = listQuerySchema.parse(request.query);

    const {
      items,
      total,
      inProgressCount,
      readyCount,
      paidAmount,
      paidCount,
      unpaidAmount,
      unpaidCount,
    } = await service.list(request.tenant_id, {
      dealId: params.deal_id,
      status: params.status,
      paymentStatus: params.payment_status,
      priority: params.priority,
      masterId: params.master_id,
      customerId: params.customer_id,
      search: params.search,
      limit: params.limit,
      offset: params.offset,
      sortBy: params.sort_by ?? params.sort,
      sortDir: params.sort_dir ?? params.order,
    });

    return reply.send({
      data: items,
      meta: {
        limit: params.limit,
        offset: params.offset,
        total,
        inProgressCount,
        readyCount,
        paidAmount,
        paidCount,
        unpaidAmount,
        unpaidCount,
      },
    });
  });

  // GET /repairs/client-lookup — reactive phone/name/company lookup with active CRM deals
  app.get("/client-lookup", { onRequest: canRead }, async (request, reply) => {
    const params = clientLookupQuerySchema.parse(request.query);
    const result = await service.clientLookup(request.tenant_id, {
      phone: params.phone,
      query: params.query,
      companyQuery: params.company_query,
    });
    return reply.send({ data: result });
  });

  // GET /repairs/lookup-client — alias for client-lookup with messenger enrichment
  app.get("/lookup-client", { onRequest: canRead }, async (request, reply) => {
    const params = clientLookupQuerySchema.parse(request.query);
    const result = await service.clientLookup(request.tenant_id, {
      phone: params.phone,
      query: params.query,
      companyQuery: params.company_query,
    });
    return reply.send({ data: result });
  });

  // GET /repairs/dictionaries — retrieve service center dictionary lists
  app.get("/dictionaries", { onRequest: canRead }, async (request, reply) => {
    const dictionaries = await service.getDictionaries(request.tenant_id);
    return reply.send({ data: dictionaries });
  });

  // GET /repairs/masters — retrieve active technicians and masters for the tenant
  app.get("/masters", { onRequest: canRead }, async (request, reply) => {
    const masters = await service.listMasters(request.tenant_id);
    return reply.send({ data: masters });
  });

  // GET /repairs/dictionaries/brands — retrieve brands list
  app.get("/dictionaries/brands", { onRequest: canRead }, async (request, reply) => {
    const brands = await service.listBrands(request.tenant_id);
    return reply.send({ data: brands });
  });

  // POST /repairs/dictionaries/brands — create brand
  app.post("/dictionaries/brands", { onRequest: canWrite }, async (request, reply) => {
    const body = z.object({ name: z.string().min(1, "Name is required").max(100) }).parse(request.body);
    const brand = await service.createBrand(request.tenant_id, body.name);
    return reply.status(201).send({ data: brand });
  });

  // GET /repairs/dictionaries/brands/:brandId/models — retrieve models for brand
  app.get("/dictionaries/brands/:brandId/models", { onRequest: canRead }, async (request, reply) => {
    const { brandId } = z.object({ brandId: z.string().uuid("brandId must be a valid UUID") }).parse(request.params);
    const models = await service.listBrandModels(request.tenant_id, brandId);
    return reply.send({ data: models });
  });

  // POST /repairs/dictionaries/brands/:brandId/models — create model for brand
  app.post("/dictionaries/brands/:brandId/models", { onRequest: canWrite }, async (request, reply) => {
    const { brandId } = z.object({ brandId: z.string().uuid("brandId must be a valid UUID") }).parse(request.params);
    const body = z.object({ name: z.string().min(1, "Name is required").max(100) }).parse(request.body);
    const model = await service.createBrandModel(request.tenant_id, brandId, body.name);
    return reply.status(201).send({ data: model });
  });

  // POST /repairs/dictionaries/:category — add new dictionary item
  app.post("/dictionaries/:category", { onRequest: canWrite }, async (request, reply) => {
    const { category } = categoryParamSchema.parse(request.params);
    const body = addDictionaryItemSchema.parse(request.body);
    const item = await service.addDictionaryItem(
      request.tenant_id,
      category,
      body.name,
      body.brand_name,
      body.brand_id,
    );
    return reply.status(201).send({ data: item });
  });

  // PATCH /repairs/dictionaries/:category/:id — rename dictionary item
  app.patch("/dictionaries/:category/:id", { onRequest: canWrite }, async (request, reply) => {
    const { category, id } = dictionaryItemParamsSchema.parse(request.params);
    const body = renameDictionaryItemSchema.parse(request.body);
    const updated = await service.renameDictionaryItem(
      request.tenant_id,
      category,
      id,
      body.name,
    );
    return reply.send({ data: updated });
  });

  // DELETE /repairs/dictionaries/:category/:id — delete dictionary item with safety check
  app.delete("/dictionaries/:category/:id", { onRequest: canWrite }, async (request, reply) => {
    const { category, id } = dictionaryItemParamsSchema.parse(request.params);
    const result = await service.deleteDictionaryItem(
      request.tenant_id,
      category,
      id,
    );
    return reply.send({ data: result });
  });

  // POST /repairs/batch — batch create repairs (multi-equipment intake)
  app.post("/batch", { onRequest: canWrite }, async (request, reply) => {
    const body = createBatchRepairSchema.parse(request.body);
    const orders = await service.createBatch(
      request.tenant_id,
      { id: request.authUser.id, name: request.authUser.name },
      body,
    );
    return reply.status(201).send({ data: orders });
  });

  // GET /repairs/equipment/search-serial — search equipment history by serial
  app.get("/equipment/search-serial", { onRequest: canRead }, async (request, reply) => {
    const { serial } = serialQuerySchema.parse(request.query);
    const result = await service.searchEquipmentBySerial(request.tenant_id, serial);
    return reply.send({ data: result });
  });

  // GET /repairs/equipment/history — alias
  app.get("/equipment/history", { onRequest: canRead }, async (request, reply) => {
    const { serial } = serialQuerySchema.parse(request.query);
    const result = await service.searchEquipmentBySerial(request.tenant_id, serial);
    return reply.send({ data: result });
  });

  // GET /repairs/equipment/registry — aggregated units by S/N or Client+Brand+Model
  app.get("/equipment/registry", { onRequest: canRead }, async (request, reply) => {
    const params = equipmentHistoryQuerySchema.parse(request.query);
    const includeMargin = canViewEquipmentMargin(request);
    const result = await equipmentHistoryService.listEquipmentRegistry(
      request.tenant_id,
      {
        search: params.search,
        dateFrom: params.date_from,
        dateTo: params.date_to,
        status: params.status,
        paymentStatus: params.payment_status,
        equipmentType: params.equipment_type,
        equipmentBrand: params.equipment_brand,
        masterId: params.master_id,
        serialMode: params.serial_mode,
        onlyRepeat: params.only_repeat,
        onlyWarranty: params.only_warranty,
        onlyDebt: params.only_debt,
        limit: params.limit,
        offset: params.offset,
        sortBy: params.sort_by,
        sortDir: params.sort_dir,
      },
      includeMargin,
    );
    return reply.send({ data: result.items, meta: result.meta });
  });

  // GET /repairs/equipment/log — flat repair log with visit numbers & repeat flags
  app.get("/equipment/log", { onRequest: canRead }, async (request, reply) => {
    const params = equipmentHistoryQuerySchema.parse(request.query);
    const includeMargin = canViewEquipmentMargin(request);
    const result = await equipmentHistoryService.listEquipmentHistoryLog(
      request.tenant_id,
      {
        search: params.search,
        dateFrom: params.date_from,
        dateTo: params.date_to,
        status: params.status,
        paymentStatus: params.payment_status,
        equipmentType: params.equipment_type,
        equipmentBrand: params.equipment_brand,
        masterId: params.master_id,
        serialMode: params.serial_mode,
        onlyRepeat: params.only_repeat,
        onlyWarranty: params.only_warranty,
        onlyDebt: params.only_debt,
        limit: params.limit,
        offset: params.offset,
        sortBy: params.sort_by,
        sortDir: params.sort_dir,
      },
      includeMargin,
    );
    return reply.send({ data: result.items, meta: result.meta });
  });

  // GET /repairs/equipment/unit-history — full unit passport & visits by equipment_key or serial
  app.get("/equipment/unit-history", { onRequest: canRead }, async (request, reply) => {
    const params = equipmentUnitHistoryQuerySchema.parse(request.query);
    const includeMargin = canViewEquipmentMargin(request);
    const result = await equipmentHistoryService.getEquipmentUnitHistory(
      request.tenant_id,
      {
        equipmentKey: params.equipment_key,
        serial: params.serial,
        limit: params.limit,
        offset: params.offset,
      },
      includeMargin,
    );
    return reply.send({ data: result });
  });

  // GET /repairs/equipment/export — CSV export for units registry or repair log
  app.get("/equipment/export", { onRequest: canRead }, async (request, reply) => {
    const params = equipmentExportQuerySchema.parse(request.query);
    const includeMargin = canViewEquipmentMargin(request);
    const csv = await equipmentHistoryService.exportEquipmentHistoryCsv(
      request.tenant_id,
      params.mode,
      {
        search: params.search,
        dateFrom: params.date_from,
        dateTo: params.date_to,
        status: params.status,
        paymentStatus: params.payment_status,
        equipmentType: params.equipment_type,
        equipmentBrand: params.equipment_brand,
        masterId: params.master_id,
        serialMode: params.serial_mode,
        onlyRepeat: params.only_repeat,
        onlyWarranty: params.only_warranty,
        onlyDebt: params.only_debt,
        limit: 2000,
        offset: 0,
        sortBy: params.sort_by,
        sortDir: params.sort_dir,
      },
      includeMargin,
    );
    const dateStamp = new Date().toISOString().slice(0, 10);
    return reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header("Content-Disposition", `attachment; filename="equipment-history-${params.mode}-${dateStamp}.csv"`)
      .send(csv);
  });

  // GET /repairs/catalog/services — catalog of repair services
  app.get("/catalog/services", { onRequest: canRead }, async (request, reply) => {
    const services = await service.listServicesCatalog(request.tenant_id);
    return reply.send({ data: services });
  });

  // POST /repairs/catalog/services — add service to catalog
  app.post("/catalog/services", { onRequest: canWrite }, async (request, reply) => {
    const body = createRepairServiceCatalogSchema.parse(request.body);
    const item = await service.addServiceToCatalog(request.tenant_id, body);
    return reply.status(201).send({ data: item });
  });

  // DELETE /repairs/catalog/services/:id — delete service from catalog
  app.delete("/catalog/services/:id", { onRequest: canWrite }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const result = await service.deleteServiceFromCatalog(request.tenant_id, id);
    return reply.send({ data: result });
  });

  // PATCH & PUT /repairs/catalog/services/:id — update service in catalog
  const handleUpdateCatalogService = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = idParamsSchema.parse(request.params);
    const { servicesService } = await import("../services/services.service.js");
    const { updateServiceSchema } = await import("../services/services.types.js");
    const body = updateServiceSchema.parse(request.body);
    const updated = await servicesService.update(request.tenant_id, id, body);
    return reply.send({ data: updated });
  };
  app.patch("/catalog/services/:id", { onRequest: canWrite }, handleUpdateCatalogService);
  app.put("/catalog/services/:id", { onRequest: canWrite }, handleUpdateCatalogService);

  // GET /repairs/lookup-inn — поиск реквизитов организации по ИНН (DaData / ФНС ЕГРЮЛ)
  app.get("/lookup-inn", { onRequest: canRead }, async (request, reply) => {
    const { inn } = z.object({ inn: z.string().min(10).max(12) }).parse(request.query);
    const result = await innLookupService.lookup(inn);
    if (!result) {
      return reply.status(404).send({ error: "Организация по данному ИНН не найдена" });
    }
    return reply.send({ data: result });
  });

  // POST /repairs/batch-status — пакетное изменение статуса (ids или mode="all")
  app.post("/batch-status", { onRequest: canWrite }, async (request, reply) => {
    const body = bulkActionSchema
      .extend({
        status: repairStatusSchema,
        comment: z.string().max(2000).optional(),
      })
      .superRefine((val, ctx) => {
        if (val.mode === "ids" && (!val.ids || val.ids.length === 0)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "At least one ID is required",
            path: ["ids"],
          });
        }
      })
      .parse(request.body);

    const result = await service.batchUpdateStatus(
      request.tenant_id,
      body,
      body.status,
      { id: request.authUser.id, name: request.authUser.name },
      body.comment,
    );
    return reply.send({ data: result });
  });

  // POST /repairs/batch-payment-status — пакетное изменение статуса оплаты
  app.post("/batch-payment-status", { onRequest: canWrite }, async (request, reply) => {
    const body = bulkActionSchema
      .extend({
        payment_status: repairPaymentStatusSchema,
      })
      .superRefine((val, ctx) => {
        if (val.mode === "ids" && (!val.ids || val.ids.length === 0)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "At least one ID is required",
            path: ["ids"],
          });
        }
      })
      .parse(request.body);

    const result = await service.batchUpdatePaymentStatus(request.tenant_id, body, body.payment_status);
    return reply.send({ data: result });
  });

  // POST /repairs/batch-delete — пакетное удаление наряд-заказов
  app.post("/batch-delete", { onRequest: canWrite }, async (request, reply) => {
    const body = bulkActionSchema
      .superRefine((val, ctx) => {
        if (val.mode === "ids" && (!val.ids || val.ids.length === 0)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "At least one ID is required",
            path: ["ids"],
          });
        }
      })
      .parse(request.body);

    const result = await service.batchDelete(request.tenant_id, body);
    return reply.send({ data: result });
  });

  app.get("/:id", { onRequest: canRead }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const order = await service.getDetail(request.tenant_id, id);

    if (order === null) throw new NotFoundError("Repair order not found");

    return reply.send({ data: order });
  });

  app.post("", { onRequest: canWrite }, async (request, reply) => {
    const body = createRepairSchema.parse(request.body);

    const order = await service.create(
      request.tenant_id,
      { id: request.authUser.id, name: request.authUser.name },
      body,
    );

    return reply.status(201).send({ data: order });
  });

  app.patch("/:id", { onRequest: canWrite }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const body = updateRepairSchema.parse(request.body);
    const order = await service.update(request.tenant_id, id, body);

    if (order === null) throw new NotFoundError("Repair order not found");

    return reply.send({ data: order });
  });

  // PATCH /repairs/:id/status — 6-step workflow transition
  app.patch("/:id/status", { onRequest: canWrite }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const body = changeStatusSchema.parse(request.body);

    const order = await service.changeStatus(
      request.tenant_id,
      id,
      { id: request.authUser.id, name: request.authUser.name },
      body,
    );

    if (order === null) throw new NotFoundError("Repair order not found");

    return reply.send({ data: order });
  });

  // PATCH /repairs/:id/payment-status — смена статуса оплаты (unpaid / invoiced / paid)
  app.patch("/:id/payment-status", { onRequest: canWrite }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const body = changePaymentStatusSchema.parse(request.body);

    const order = await service.updatePaymentStatus(request.tenant_id, id, body.payment_status);
    return reply.send({ data: order });
  });

  app.delete("/:id", { onRequest: canWrite }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const deleted = await service.softDelete(request.tenant_id, id);

    if (!deleted) throw new NotFoundError("Repair order not found");

    return reply.status(204).send();
  });

  // -------------------------------------------------------------------------
  // Totals
  // -------------------------------------------------------------------------

  app.get("/:id/totals", { onRequest: canRead }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const order = await service.get(request.tenant_id, id);

    if (order === null) throw new NotFoundError("Repair order not found");

    const totals = await service.totals(request.tenant_id, id);

    return reply.send({ data: totals });
  });

  app.get("/:id/deal-acts", { onRequest: canRead }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const acts = await service.getDealActs(request.tenant_id, id);
    return reply.send({ data: acts });
  });

  app.get("/:id/invoices", { onRequest: canRead }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const invoicesService = new InvoicesService();
    const invoices = await invoicesService.forRepair(request.tenant_id, id);
    return reply.send({ data: invoices });
  });

  // -------------------------------------------------------------------------
  // Works
  // -------------------------------------------------------------------------

  app.get("/:id/works", { onRequest: canRead }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const works = await service.listWorks(request.tenant_id, id);

    return reply.send({ data: works, meta: { total: works.length } });
  });

  app.post("/:id/works", { onRequest: canWrite }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const body = createWorkSchema.parse(request.body);
    const work = await service.addWork(request.tenant_id, id, body);

    return reply.status(201).send({
      data: work,
      meta: { totals: await service.totals(request.tenant_id, id) },
    });
  });

  app.post("/:id/works/batch", { onRequest: canWrite }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const body = createWorksBatchSchema.parse(request.body);
    const result = await service.addWorksBatch(request.tenant_id, id, body.items);

    return reply.status(201).send({
      data: result.items,
      meta: {
        totals: await service.totals(request.tenant_id, id),
        addedCount: result.addedCount,
        mergedCount: result.mergedCount,
      },
    });
  });

  app.patch("/:id/works/:itemId", { onRequest: canWrite }, async (request, reply) => {
    const { id, itemId } = nestedParamsSchema.parse(request.params);
    const body = updateWorkSchema.parse(request.body);
    const work = await service.updateWork(request.tenant_id, id, itemId, body);

    if (work === null) throw new NotFoundError("Work item not found");

    return reply.send({
      data: work,
      meta: { totals: await service.totals(request.tenant_id, id) },
    });
  });

  app.delete("/:id/works/:itemId", { onRequest: canWrite }, async (request, reply) => {
    const { id, itemId } = nestedParamsSchema.parse(request.params);
    const deleted = await service.deleteWork(request.tenant_id, id, itemId);

    if (!deleted) throw new NotFoundError("Work item not found");

    return reply.send({ data: { id: itemId, deleted: true }, meta: { totals: await service.totals(request.tenant_id, id) } });
  });

  // -------------------------------------------------------------------------
  // Parts
  // -------------------------------------------------------------------------

  app.get("/:id/parts", { onRequest: canRead }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const parts = await service.listParts(request.tenant_id, id);

    return reply.send({ data: parts, meta: { total: parts.length } });
  });

  app.post("/:id/parts", { onRequest: canWrite }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const body = createPartSchema.parse(request.body);
    const part = await service.addPart(request.tenant_id, id, body);

    return reply.status(201).send({
      data: part,
      meta: { totals: await service.totals(request.tenant_id, id) },
    });
  });

  app.patch("/:id/parts/:itemId", { onRequest: canWrite }, async (request, reply) => {
    const { id, itemId } = nestedParamsSchema.parse(request.params);
    const body = updatePartSchema.parse(request.body);
    const part = await service.updatePart(request.tenant_id, id, itemId, body);

    if (part === null) throw new NotFoundError("Part not found");

    return reply.send({
      data: part,
      meta: { totals: await service.totals(request.tenant_id, id) },
    });
  });

  app.delete("/:id/parts/:itemId", { onRequest: canWrite }, async (request, reply) => {
    const { id, itemId } = nestedParamsSchema.parse(request.params);
    const deleted = await service.deletePart(request.tenant_id, id, itemId);

    if (!deleted) throw new NotFoundError("Part not found");

    return reply.send({ data: { id: itemId, deleted: true }, meta: { totals: await service.totals(request.tenant_id, id) } });
  });

  // -------------------------------------------------------------------------
  // Notes & photos
  // -------------------------------------------------------------------------

  app.get("/:id/notes", { onRequest: canRead }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const notes = await service.listNotes(request.tenant_id, id);

    return reply.send({ data: notes, meta: { total: notes.length } });
  });

  app.post("/:id/notes", { onRequest: canWrite }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const body = createNoteSchema.parse(request.body);

    const note = await service.addNote(
      request.tenant_id,
      id,
      { id: request.authUser.id, name: request.authUser.name },
      body,
    );

    return reply.status(201).send({ data: note });
  });

  app.delete("/:id/notes/:itemId", { onRequest: canWrite }, async (request, reply) => {
    const { id, itemId } = nestedParamsSchema.parse(request.params);
    const deleted = await service.deleteNote(request.tenant_id, id, itemId);

    if (!deleted) throw new NotFoundError("Note not found");

    return reply.send({ data: { id: itemId, deleted: true } });
  });

  app.get("/:id/photos", { onRequest: canRead }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const photos = await service.listPhotos(request.tenant_id, id);

    return reply.send({ data: photos, meta: { total: photos.length } });
  });

  app.post("/:id/photos", { onRequest: canWrite }, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const body = createPhotoSchema.parse(request.body);
    const photo = await service.addPhoto(request.tenant_id, id, request.authUser.id, body);

    return reply.status(201).send({ data: photo });
  });
}
