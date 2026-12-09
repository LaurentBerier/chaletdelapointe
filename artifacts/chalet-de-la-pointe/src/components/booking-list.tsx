import { useState } from "react";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "./ui/alert-dialog";
import { Textarea } from "./ui/textarea";
import { cancelsOthersStays } from "../../../../lib/shared/reservation-roles";
import { IllustratedNote } from "./field-heading";
import { formatChaletPrice } from "@/hooks/use-chalet-rates";
import { AdminCancelStay, CancelOwnStay } from "./cancel-stay";
import { CalendarDays } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { stayDates } from "../../../../lib/shared/stay-dates";
import { Link } from "wouter";
import {
  listMyReservations,
  type ReservationStatus,
  type Reservation,
} from "@workspace/api-client-react";
import { ownerRequest, useAuth } from "@/context/AuthContext";

type Stay = Pick<
  Reservation,
  "id" | "startDate" | "endDate" | "guests" | "status"
> & {
  ownerName?: string;
  total?: number;
  refusalBy?: string | null;
  refusalReason?: string | null;
};
const labels: Record<ReservationStatus, string> = {
  draft: "Brouillon",
  pending_payment: "En attente de paiement",
  pending_approval: "En attente",
  confirmed: "Approuvée",
  cancelled: "Annulée",
  rejected: "Refusée",
  expired: "Expirée",
};

export function BookingList({ review = false }: { review?: boolean }) {
  const { user } = useAuth();
  const cache = useQueryClient();
  const key = ["bookings", user?.id, review];
  const rows = useQuery<Stay[]>({
    queryKey: key,
    refetchInterval: 30000,
    queryFn: () => (review ? ownerRequest("/reviews") : listMyReservations()),
  });
  const [refusingId, setRefusingId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const decide = useMutation({
    mutationFn: ({ id, decision, reason }: {
      id: string;
      decision: "approve" | "reject";
      reason?: string;
    }) =>
      ownerRequest("/reviews/" + id, {
        method: "POST",
        body: JSON.stringify({ decision, reason }),
      }),
    onSuccess: () => setRefusingId(null),
    onSettled: async () => {
      await cache.invalidateQueries({ queryKey: ["bookings"] });
      await cache.invalidateQueries({ queryKey: ["availability"] });
      await cache.invalidateQueries({ queryKey: ["admin-stays"] });
    },
  });
  return (
    <section>
      <div className="panel-heading stays-heading">
        <h2 className="section-title">
          {review ? "Demandes à examiner" : "Mes réservations"}
        </h2>
        <Link href="/calendrier" className="calendar-link">
          <CalendarDays size={16} /> Voir le calendrier
        </Link>
      </div>
      {rows.isLoading && <p>Chargement…</p>}
      {rows.isError && (
        <p role="alert">
          Impossible de charger les demandes.{" "}
          <button className="underline" onClick={() => rows.refetch()}>
            Réessayer
          </button>
        </p>
      )}
      {decide.isError && !refusingId && <p role="alert">{decide.error.message}</p>}
      {rows.data?.length === 0 && (
        <IllustratedNote kind="canoe">
          <h3>
            {review
              ? "Aucune demande pour le moment."
              : "Aucun séjour réservé."}
          </h3>
          {!review && user?.canBook && (
            <Link href="/calendrier" className="text-link">
              Choisir mes dates
            </Link>
          )}
        </IllustratedNote>
      )}
      <ul className="space-y-3">
        {rows.data?.map((s) => (
          <li key={s.id} className="panel stay-card">
            <div className="stay-line">
              <h3 className="font-serif text-xl">
                {stayDates(s.startDate, s.endDate)}
              </h3>
              <span className={"badge status-" + s.status}>
                {labels[s.status]}
              </span>
            </div>
            <p className="text-sm my-2">
              {s.ownerName && s.ownerName + " · "}
              {s.guests} voyageur{s.guests > 1 && "s"}
            </p>
            {!review && s.total !== undefined && s.total > 0 && <p className="text-sm my-2 font-medium">Montant du séjour : {formatChaletPrice(s.total)}</p>}
            {review && s.status === "pending_approval" && (
              <div className="flex gap-3">
                <button
                  disabled={decide.isPending}
                  onClick={() =>
                    decide.mutate({ id: s.id, decision: "approve" })
                  }
                  className="rounded bg-primary text-white px-4 py-2"
                >
                  Approuver
                </button>
                <AlertDialog
                  open={refusingId === s.id}
                  onOpenChange={(open) => {
                    if (decide.isPending) return;
                    decide.reset();
                    setReason("");
                    setRefusingId(open ? s.id : null);
                  }}
                >
                  <AlertDialogTrigger asChild>
                    <button type="button" disabled={decide.isPending} className="rounded border px-4 py-2">
                      Refuser
                    </button>
                  </AlertDialogTrigger>
                  <AlertDialogContent className="w-[calc(100%-2rem)] rounded-xl">
                    <AlertDialogHeader>
                      <AlertDialogTitle>Refuser cette demande ?</AlertDialogTitle>
                      <AlertDialogDescription>
                        {s.ownerName && s.ownerName + " · "}
                        {stayDates(s.startDate, s.endDate)}. Le motif sera envoyé par courriel.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <div className="space-y-2">
                      <label htmlFor={`refusal-reason-${s.id}`} className="text-sm font-medium">
                        Motif du refus (obligatoire)
                      </label>
                      <Textarea
                        id={`refusal-reason-${s.id}`}
                        value={reason}
                        onChange={(event) => setReason(event.target.value)}
                        maxLength={500}
                        disabled={decide.isPending}
                        required
                      />
                    </div>
                    {decide.isError && <p role="alert">{decide.error.message}</p>}
                    <AlertDialogFooter>
                      <AlertDialogCancel disabled={decide.isPending}>Retour</AlertDialogCancel>
                      <AlertDialogAction
                        className="bg-[#8b3932] text-white hover:bg-[#742f29]"
                        disabled={decide.isPending || !reason.trim()}
                        onClick={(event) => {
                          event.preventDefault();
                          decide.mutate({ id: s.id, decision: "reject", reason: reason.trim() });
                        }}
                      >
                        {decide.isPending ? "Refus en cours…" : "Confirmer le refus"}
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            )}
            {review && s.status === "rejected" && s.refusalBy && (
              <div className="space-y-1 text-sm">
                <p><strong>Refusée par</strong> {s.refusalBy}</p>
                {s.refusalReason && <p className="whitespace-pre-wrap">{s.refusalReason}</p>}
              </div>
            )}
            {!review && <CancelOwnStay stay={s} />}
            {review && cancelsOthersStays(user) &&
              <AdminCancelStay stay={s} name={s.ownerName} />}
          </li>
        ))}
      </ul>
    </section>
  );
}
