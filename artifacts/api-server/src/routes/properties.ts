import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, propertiesTable } from "../../../../lib/db/src/index.js";
import { ListPropertiesResponse, GetPropertyParams, GetPropertyResponse } from "../../../../lib/api-zod/src/index.js";
import { requireAccount } from "../middlewares/auth.js";
import { CHALET_SLUG, visibleRates } from "../lib/chalet-rates.js";

const router: IRouter = Router();

router.get("/properties/:id/rates", requireAccount, async (req, res) => {
  const params = GetPropertyParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Chalet invalide." });
    return;
  }
  const [property] = await db.select().from(propertiesTable)
    .where(eq(propertiesTable.id, params.data.id)).limit(1);
  if (!property?.isActive || property.slug !== CHALET_SLUG) {
    res.status(404).json({ error: "Tarifs indisponibles pour ce chalet." });
    return;
  }
  res.json(visibleRates(req.user!));
});

router.get("/properties", async (_req, res): Promise<void> => {
  const rows = await db.select().from(propertiesTable).where(eq(propertiesTable.isActive, true));
  res.json(ListPropertiesResponse.parse(rows));
});

router.get("/properties/:id", async (req, res): Promise<void> => {
  const params = GetPropertyParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const [row] = await db
    .select()
    .from(propertiesTable)
    .where(eq(propertiesTable.id, params.data.id))
    .limit(1);
  if (!row) {
    res.status(404).json({ error: "Property not found" });
    return;
  }
  res.json(GetPropertyResponse.parse(row));
});

export default router;
