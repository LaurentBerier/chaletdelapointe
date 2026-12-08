import type { User } from "../../../../lib/db/src/index.js";
import type {
  ChaletRates,
  NightlyRate,
} from "../../../../lib/shared/pricing.js";
import { managesStays } from "../../../../lib/shared/reservation-roles.js";

export const CHALET_SLUG = "chalet-saint-mathieu";

// Rates agreed at the owners' meeting on November 26, 2026. Keep amounts
// server-side: ordinary members receive only the rate assigned to their group.
const rates: NightlyRate[] = [
  { category: "proprietaires", label: "Propriétaires", amount: 60 },
  {
    category: "parents",
    label: "Famille et anciens propriétaires",
    amount: 65,
  },
  { category: "invites", label: "Invités", amount: 100 },
];

export function rateForGroup(group: User["group"]): NightlyRate {
  if (group === "proprietaire") return rates[0];
  if (group === "famille" || group === "ancien_proprietaire") return rates[1];
  return rates[2];
}

export function visibleRates(user: User): ChaletRates {
  const ownRate = rateForGroup(user.group);
  const canViewAll = managesStays(user);
  return {
    currency: "CAD",
    ownRate,
    rates: canViewAll ? rates : [ownRate],
    canViewAll,
  };
}
