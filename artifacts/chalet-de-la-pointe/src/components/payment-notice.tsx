export function PaymentNotice() {
  return (
    <div className="mt-4 rounded-xl border border-border bg-secondary/20 p-4 text-sm">
      <p className="font-medium text-primary">Paiement</p>
      <p className="mt-1 text-muted-foreground">
        Vous pourrez bientôt payer directement sur le site. Le paiement sera
        exigé après l’approbation de votre réservation par les administrateurs.
      </p>
    </div>
  );
}
