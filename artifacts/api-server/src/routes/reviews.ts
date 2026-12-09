import { deliverAccessEmails } from "../lib/access-email.js";
import { reviewsStays } from "../../../../lib/shared/reservation-roles.js";
import { mayBook } from "../../../../lib/db/src/booking-access.js";
import { stayDates } from "../../../../lib/shared/stay-dates.js";
import { Router, type IRouter } from "express";
import { and, desc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, reservationsTable as stays, usersTable, adminActionsTable, bookingEmailsTable } from "../../../../lib/db/src/index.js";
import { requireApprover } from "../middlewares/auth.js";
import { deliverBookingEmails } from "../lib/booking-email.js";
import { GetReservationParams } from "../../../../lib/api-zod/src/index.js";

const router: IRouter = Router();
router.get("/me", async (req, res) => {
  if (req.applicant) {
    const { id, name, email, accountStatus, declaredRelation, registrationRequestId, hasPassword } = req.applicant;
    if (accountStatus === "pending" && registrationRequestId) await deliverAccessEmails(registrationRequestId);
    res.json({ id, name, email, accountStatus, declaredRelation, hasPassword, canBook: false, bookingAccess: "none", isOwner: false, canApprove: false, canCancelOthers: false, isReservationAdmin: false, isAdmin: false });
    return;
  }
  if (!req.user) { res.status(401).json({ error: "Connexion requise." }); return; }
  const { id, name, email, isReservationAdmin, isAdmin, group, bookingAccess, hasPassword, canCancelOthers } = req.user!;
  res.json({ id, name, email, group, accountStatus: req.user.accountStatus, declaredRelation: req.user.declaredRelation, canApprove: reviewsStays(req.user), canCancelOthers, isReservationAdmin, isAdmin, bookingAccess, hasPassword, canBook: mayBook(req.user!), isOwner: group === "proprietaire" });
});

router.get("/reviews", requireApprover, async (_req, res) => {
  await deliverBookingEmails();
  const approver = alias(usersTable, "refusal_approver");
  const review = db.select({
    name: approver.name,
    reason: adminActionsTable.reason,
  }).from(adminActionsTable)
    .innerJoin(approver, eq(approver.id, adminActionsTable.adminUserId))
    .where(and(
      eq(adminActionsTable.reservationId, stays.id),
      sql`((${stays.status} = 'rejected' and ${adminActionsTable.details}->>'decision' = 'reject')
        or (${stays.status} = 'confirmed' and ${adminActionsTable.details}->>'decision' = 'approve'))`,
    ))
    .orderBy(desc(adminActionsTable.createdAt), desc(adminActionsTable.id))
    .limit(1).as("review");
  res.json(await db.select({
    id: stays.id, startDate: stays.startDate, endDate: stays.endDate,
    guests: stays.guests, ownerName: usersTable.name, status: stays.status,
    reviewedBy: review.name, reviewNote: review.reason,
  }).from(stays).innerJoin(usersTable, eq(usersTable.id, stays.userId))
    .leftJoinLateral(review, sql`true`)
    .orderBy(desc(stays.createdAt)));
});

router.post("/reviews/:id", requireApprover, async (req, res) => {
  const params = GetReservationParams.safeParse(req.params);
  const decision = req.body?.decision;
  if (!params.success || !["approve", "reject"].includes(decision)) {
    res.status(400).json({ error: "Décision invalide." }); return;
  }
  const approved = decision === "approve";
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  if (!approved && !reason) {
    res.status(400).json({ error: "Indiquez un motif de refus." });
    return;
  }
  if (reason.length > 500) {
    res.status(400).json({ error: "Le texte doit compter 500 caractères maximum." });
    return;
  }
  const status = approved ? "confirmed" : "rejected";
  const updated = await db.transaction(async (tx) => {
    const [stay] = await tx.update(stays).set({ status }).where(and(
      eq(stays.id, params.data.id), eq(stays.status, "pending_approval")
    )).returning();
    if (!stay) return false;
    const [owner] = await tx.select().from(usersTable).where(eq(usersTable.id, stay.userId));
    await tx.insert(adminActionsTable).values({
      adminUserId: req.user!.id, actionType: approved ? "confirm" : "cancel",
      reservationId: stay.id, reason: reason || null, details: { decision, previousStatus: "pending_approval" },
    });
    const subject = "Chalet St-Mathieu · Demande " + (approved ? "approuvée" : "refusée");
    await tx.insert(bookingEmailsTable).values({
      reservationId: stay.id, recipient: owner.email, subject,
      body: "Votre séjour : " + stayDates(stay.startDate, stay.endDate) + "."
        + (reason ? "\n\n" + (approved ? "Note : " : "Motif du refus : ") + reason : ""),
    });
    return true;
  });
  if (!updated) { res.status(409).json({ error: "Cette demande a déjà été traitée ou retirée." }); return; }
  await deliverBookingEmails();
  res.json({ status });
});
export default router;
