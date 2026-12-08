import { createHash } from "node:crypto";
import { and, asc, eq, gte, inArray } from "drizzle-orm";
import {
  db,
  reservationsTable as stays,
  usersTable as users,
  propertiesTable as properties,
  adminActionsTable,
} from "../../../../lib/db/src/index.js";
import type { RepricingPreview } from "../../../../lib/shared/pricing.js";
import { getBookingWindow } from "../../../../lib/shared/booking-window.js";
import { CHALET_SLUG, rateForGroup } from "./chalet-rates.js";
import { diffNights } from "./dates.js";
import { PricingError } from "./pricing.js";

function upcoming(
  database: Pick<typeof db, "select">,
  today: string,
  lock = false,
) {
  const query = database
    .select({ stay: stays, name: users.name, group: users.group })
    .from(stays)
    .innerJoin(users, eq(users.id, stays.userId))
    .innerJoin(properties, eq(properties.id, stays.propertyId))
    .where(
      and(
        eq(properties.slug, CHALET_SLUG),
        gte(stays.startDate, today),
        inArray(stays.status, [
          "draft",
          "pending_payment",
          "pending_approval",
          "confirmed",
        ]),
      ),
    )
    .orderBy(asc(stays.id));
  return lock ? query.for("update", { of: [stays, users] }) : query;
}

function plan(rows: Awaited<ReturnType<typeof upcoming>>, today: string) {
  const changes = rows
    .map(({ stay, name, group }) => {
      const nights = diffNights(stay.startDate, stay.endDate);
      if (!Number.isSafeInteger(nights) || nights <= 0)
        throw new PricingError(
          "Les dates d’un séjour doivent être corrigées avant le recalcul.",
          409,
        );
      const rate = rateForGroup(group);
      const after = {
        nights,
        subtotal: nights * rate.amount,
        discountAmount: 0,
        total: nights * rate.amount,
        seasonBreakdown: [],
      };
      return { stay, name, group, rate, after };
    })
    .filter(
      ({ stay, after }) =>
        stay.nights !== after.nights ||
        stay.subtotal !== after.subtotal ||
        stay.discountAmount !== 0 ||
        stay.total !== after.total ||
        stay.seasonBreakdown.length !== 0,
    );
  const token = createHash("sha256")
    .update(JSON.stringify({ today, rows, changes }))
    .digest("hex");
  const preview: RepricingPreview = {
    today,
    token,
    items: changes.map(({ stay, name, rate, after }) => ({
      id: stay.id,
      name,
      startDate: stay.startDate,
      endDate: stay.endDate,
      nights: after.nights,
      rate,
      before: stay.total,
      after: after.total,
    })),
    totalBefore: changes.reduce((total, row) => total + row.stay.total, 0),
    totalAfter: changes.reduce((total, row) => total + row.after.total, 0),
  };
  return { changes, preview };
}

export async function previewRepricing() {
  const today = getBookingWindow().today;
  return plan(await upcoming(db, today), today).preview;
}

export async function applyRepricing(adminUserId: string, token: string) {
  return db.transaction(async (tx) => {
    const today = getBookingWindow().today;
    const { changes, preview } = plan(await upcoming(tx, today, true), today);
    if (preview.token !== token)
      throw new PricingError(
        "Les réservations ou les statuts ont changé. Actualisez l’aperçu avant d’appliquer les tarifs.",
        409,
      );
    for (const { stay, group, rate, after } of changes) {
      await tx.update(stays).set(after).where(eq(stays.id, stay.id));
      await tx
        .insert(adminActionsTable)
        .values({
          adminUserId,
          actionType: "modify",
          reservationId: stay.id,
          reason: "Application des tarifs actuels aux réservations à venir",
          details: {
            operation: "reprice_upcoming",
            group,
            nightlyRate: rate.amount,
            startDate: stay.startDate,
            endDate: stay.endDate,
            before: {
              nights: stay.nights,
              subtotal: stay.subtotal,
              discountAmount: stay.discountAmount,
              total: stay.total,
              seasonBreakdown: stay.seasonBreakdown,
              updatedAt: stay.updatedAt,
            },
            after,
          },
        });
    }
    return {
      updated: changes.length,
      totalBefore: preview.totalBefore,
      totalAfter: preview.totalAfter,
    };
  });
}
