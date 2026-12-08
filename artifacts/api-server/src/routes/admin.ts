import { Router, type IRouter } from "express";
import { and, desc, eq, ne } from "drizzle-orm";
import { db, reservationsTable, usersTable, type Reservation } from "../../../../lib/db/src/index.js";
import {
  AdminListReservationsResponse,
  AdminConfirmReservationParams,
  AdminConfirmReservationBody,
  AdminConfirmReservationResponse,
  AdminCancelReservationParams,
  AdminCancelReservationBody,
  AdminModifyReservationParams,
  AdminModifyReservationBody,
  AdminModifyReservationResponse,
} from "../../../../lib/api-zod/src/index.js";
import { cancelStay } from "../lib/cancel-stay.js";
import { requireAdmin, requireStaff, requireCancellationManager } from "../middlewares/auth.js";
import { logAdminAction } from "../lib/admin-log.js";
import { calculateReservationPrice, validateStay, PricingError } from "../lib/pricing.js";
import { toIsoDate } from "../lib/dates.js";
import { applyRepricing, previewRepricing } from "../lib/reprice-stays.js";

const router: IRouter = Router();

function serialize(r: Reservation) {
  return {
    ...r,
    startDate: toIsoDate(r.startDate),
    endDate: toIsoDate(r.endDate),
  };
}

function isOverlapError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as { code?: unknown; cause?: { code?: unknown }; message?: unknown };
  if (e.code === "23P01") return true;
  if (e.cause && typeof e.cause === "object" && e.cause.code === "23P01") return true;
  if (typeof e.message === "string" && e.message.includes("reservations_no_overlap")) return true;
  return false;
}

router.get("/admin/reservations", requireStaff, async (_req, res): Promise<void> => {
  const rows = await db
    .select({ stay: reservationsTable, ownerName: usersTable.name })
    .from(reservationsTable).innerJoin(usersTable, eq(usersTable.id, reservationsTable.userId))
    .orderBy(desc(reservationsTable.createdAt));
  res.json(AdminListReservationsResponse.parse(rows.map(({ stay, ownerName }) => ({ ...serialize(stay), ownerName }))));
});

router.get("/admin/reservations/repricing", requireAdmin, async (_req, res) => {
  try { res.json(await previewRepricing()); }
  catch (err) {
    if (err instanceof PricingError) { res.status(err.status).json({ error: err.message }); return; }
    throw err;
  }
});

router.post("/admin/reservations/repricing", requireAdmin, async (req, res) => {
  if (typeof req.body?.token !== "string" || !/^[a-f0-9]{64}$/.test(req.body.token)) {
    res.status(400).json({ error: "Consultez l’aperçu avant d’appliquer les tarifs." }); return;
  }
  try { res.json(await applyRepricing(req.user!.id, req.body.token)); }
  catch (err) {
    if (err instanceof PricingError) { res.status(err.status).json({ error: err.message }); return; }
    throw err;
  }
});

router.post("/admin/reservations/:id/confirm", requireAdmin, async (req, res): Promise<void> => {
  const params = AdminConfirmReservationParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const body = AdminConfirmReservationBody.safeParse(req.body ?? {});
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const [existing] = await db
    .select()
    .from(reservationsTable)
    .where(eq(reservationsTable.id, params.data.id))
    .limit(1);
  if (!existing) {
    res.status(404).json({ error: "Reservation not found" });
    return;
  }
  try {
    const [updated] = await db
      .update(reservationsTable)
      .set({ status: "confirmed" })
      .where(and(eq(reservationsTable.id, existing.id), ne(reservationsTable.status, "cancelled")))
      .returning();
    if (!updated) { res.status(409).json({ error: "Ce séjour a déjà été annulé." }); return; }
    await logAdminAction({
      adminUserId: req.user!.id,
      actionType: "confirm",
      reservationId: updated.id,
      reason: body.data.reason ?? null,
      details: { previousStatus: existing.status },
    });
    res.json(AdminConfirmReservationResponse.parse(serialize(updated)));
  } catch (err) {
    if (isOverlapError(err)) {
      res.status(409).json({ error: "Cannot confirm: dates conflict with another reservation" });
      return;
    }
    throw err;
  }
});

// Delegates receive only the information needed to identify a stay, never its
// private notes, pricing or the account directory.
router.get("/cancellations", requireCancellationManager, async (_req, res) => {
  res.json(await db.select({
    id: reservationsTable.id, startDate: reservationsTable.startDate,
    endDate: reservationsTable.endDate, guests: reservationsTable.guests,
    status: reservationsTable.status, ownerName: usersTable.name,
  }).from(reservationsTable).innerJoin(usersTable, eq(usersTable.id, reservationsTable.userId))
    .orderBy(desc(reservationsTable.createdAt)));
});

router.post("/admin/reservations/:id/cancel", requireCancellationManager, async (req, res): Promise<void> => {
  const params = AdminCancelReservationParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const body = AdminCancelReservationBody.safeParse(req.body ?? {});
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  await cancelStay(res, params.data.id, req.user!, body.data.reason);
});

router.patch("/admin/reservations/:id", requireStaff, async (req, res): Promise<void> => {
  const params = AdminModifyReservationParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const body = AdminModifyReservationBody.safeParse(req.body ?? {});
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  if (body.data.status === "cancelled") {
    if (["startDate", "endDate", "guests", "notes"].some(key => req.body[key] != null)) {
      res.status(400).json({ error: "Annulez le séjour séparément des autres modifications." });
      return;
    }
    await cancelStay(res, params.data.id, req.user!, body.data.reason);
    return;
  }
  const [existing] = await db
    .select()
    .from(reservationsTable)
    .where(eq(reservationsTable.id, params.data.id))
    .limit(1);
  if (!existing) {
    res.status(404).json({ error: "Reservation not found" });
    return;
  }

  if (existing.status === "cancelled") {
    res.status(409).json({ error: "Ce séjour a déjà été annulé." });
    return;
  }
  if (!req.user!.isAdmin && body.data.status && body.data.status !== existing.status) {
    res.status(400).json({ error: "Utilisez la décision d’approbation pour changer le statut." });
    return;
  }
  const newStartDate = body.data.startDate ? toIsoDate(body.data.startDate) : toIsoDate(existing.startDate);
  const newEndDate = body.data.endDate ? toIsoDate(body.data.endDate) : toIsoDate(existing.endDate);
  const newGuests = body.data.guests ?? existing.guests;
  const newStatus = body.data.status ?? existing.status;
  const newNotes = body.data.notes !== undefined ? body.data.notes : existing.notes;

  const datesChanged =
    newStartDate !== toIsoDate(existing.startDate) || newEndDate !== toIsoDate(existing.endDate);

  let priced = {
    nights: existing.nights,
    subtotal: existing.subtotal,
    discountAmount: existing.discountAmount,
    total: existing.total,
    seasonBreakdown: existing.seasonBreakdown,
  };

  if (datesChanged || newGuests !== existing.guests) {
    try {
      if (existing.total === 0 && existing.seasonBreakdown.length === 0) {
        priced.nights = await validateStay(existing.propertyId, newStartDate, newEndDate, newGuests);
      } else {
      const [reservationUser] = await db
        .select()
        .from(usersTable)
        .where(eq(usersTable.id, existing.userId))
        .limit(1);
      const result = await calculateReservationPrice({
        propertyId: existing.propertyId,
        startDate: newStartDate,
        endDate: newEndDate,
        guests: newGuests,
        user: reservationUser ?? null,
      });
      priced = {
        nights: result.nights,
        subtotal: result.subtotal,
        discountAmount: result.discountAmount,
        total: result.total,
        seasonBreakdown: result.seasonBreakdown,
      };
      }
    } catch (err) {
      if (err instanceof PricingError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      throw err;
    }
  }

  try {
    const [updated] = await db
      .update(reservationsTable)
      .set({
        startDate: newStartDate,
        endDate: newEndDate,
        guests: newGuests,
        status: newStatus,
        notes: newNotes,
        ...priced,
      })
      .where(and(eq(reservationsTable.id, existing.id), eq(reservationsTable.status, existing.status)))
      .returning();
    if (!updated) { res.status(409).json({ error: "Le statut de ce séjour a changé. Actualisez la liste." }); return; }

    await logAdminAction({
      adminUserId: req.user!.id,
      actionType: "modify",
      reservationId: updated.id,
      reason: body.data.reason ?? null,
      details: {
        before: {
          startDate: toIsoDate(existing.startDate),
          endDate: toIsoDate(existing.endDate),
          guests: existing.guests,
          status: existing.status,
        },
        after: {
          startDate: newStartDate,
          endDate: newEndDate,
          guests: newGuests,
          status: newStatus,
        },
      },
    });
    res.json(AdminModifyReservationResponse.parse(serialize(updated)));
  } catch (err) {
    if (isOverlapError(err)) {
      res.status(409).json({ error: "These dates conflict with another reservation" });
      return;
    }
    throw err;
  }
});

export default router;
