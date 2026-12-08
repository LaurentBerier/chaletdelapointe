import { useQuery } from "@tanstack/react-query";
import { ownerRequest, useAuth } from "@/context/AuthContext";
import type { ChaletRates } from "../../../../lib/shared/pricing";

export function useChaletRates(propertyId?: string) {
  const { user, isLoading } = useAuth();
  return useQuery({
    queryKey: [
      "chalet-rates",
      propertyId,
      user?.id,
      user?.group,
      user?.accountStatus,
      user?.isAdmin,
      user?.isReservationAdmin,
    ],
    enabled: !!propertyId && !isLoading && user?.accountStatus === "approved",
    queryFn: () => ownerRequest<ChaletRates>(`/properties/${propertyId}/rates`),
  });
}

export const formatChaletPrice = (amount: number) =>
  new Intl.NumberFormat("fr-CA", {
    style: "currency",
    currency: "CAD",
    maximumFractionDigits: 0,
  }).format(amount);
