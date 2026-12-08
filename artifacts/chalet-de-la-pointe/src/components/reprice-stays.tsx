import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ownerRequest } from "@/context/AuthContext";
import { formatChaletPrice } from "@/hooks/use-chalet-rates";
import { stayDates } from "../../../../lib/shared/stay-dates";
import type { RepricingPreview } from "../../../../lib/shared/pricing";

export function RepriceStays() {
  const cache = useQueryClient();
  const [preview, setPreview] = useState<RepricingPreview>();
  const [notice, setNotice] = useState("");
  const inspect = useMutation({
    mutationFn: () =>
      ownerRequest<RepricingPreview>("/admin/reservations/repricing"),
    onSuccess: (data) => {
      setPreview(data);
      setNotice("");
      apply.reset();
    },
  });
  const apply = useMutation({
    mutationFn: () =>
      ownerRequest<{
        updated: number;
        totalBefore: number;
        totalAfter: number;
      }>("/admin/reservations/repricing", {
        method: "POST",
        body: JSON.stringify({ token: preview!.token }),
      }),
    onSuccess: async (data) => {
      setPreview(undefined);
      setNotice(
        `${data.updated} réservation${data.updated > 1 ? "s" : ""} mise${data.updated > 1 ? "s" : ""} à jour. Total : ${formatChaletPrice(data.totalAfter)}.`,
      );
      await Promise.all([
        cache.invalidateQueries({ queryKey: ["admin-stays"] }),
        cache.invalidateQueries({ queryKey: ["bookings"] }),
      ]);
    },
  });
  const busy = inspect.isPending || apply.isPending;
  return (
    <details className="panel mb-6">
      <summary>Mettre à jour les tarifs des réservations à venir</summary>
      <p className="my-4 text-sm">
        Recalculez les séjours actifs dont l’arrivée est aujourd’hui ou plus
        tard, selon le statut actuel de chaque personne. Les anciens montants
        sont conservés dans l’historique.
      </p>
      <button
        type="button"
        className="secondary-action"
        disabled={busy}
        onClick={() => {
          setPreview(undefined);
          inspect.mutate();
        }}
      >
        {inspect.isPending ? "Calcul en cours…" : "Vérifier les montants"}
      </button>
      {preview && (
        <div className="mt-4">
          {preview.items.length === 0 ? (
            <p>Toutes les réservations à venir sont déjà aux tarifs actuels.</p>
          ) : (
            <>
              <ul className="space-y-3">
                {preview.items.map((item) => (
                  <li key={item.id} className="border-t pt-3 text-sm">
                    <strong>{item.name}</strong> ·{" "}
                    {stayDates(item.startDate, item.endDate)}
                    <p>
                      {item.rate.label} · {item.nights} nuit
                      {item.nights > 1 ? "s" : ""} ×{" "}
                      {formatChaletPrice(item.rate.amount)}
                    </p>
                    <p>
                      Ancien montant : {formatChaletPrice(item.before)} →
                      Nouveau montant :{" "}
                      <strong>{formatChaletPrice(item.after)}</strong>
                    </p>
                  </li>
                ))}
              </ul>
              <p className="my-4 font-semibold">
                {preview.items.length} réservation
                {preview.items.length > 1 ? "s" : ""} · Total :{" "}
                {formatChaletPrice(preview.totalBefore)} →{" "}
                {formatChaletPrice(preview.totalAfter)}
              </p>
              <button
                type="button"
                className="action"
                disabled={busy || apply.isError}
                onClick={() => apply.mutate()}
              >
                {apply.isPending ? "Mise à jour…" : "Appliquer ces montants"}
              </button>
            </>
          )}
        </div>
      )}
      {(inspect.error || apply.error) && (
        <p role="alert" className="mt-3">
          {(inspect.error || apply.error)?.message}
        </p>
      )}
      {notice && (
        <p role="status" className="mt-3">
          {notice}
        </p>
      )}
    </details>
  );
}
