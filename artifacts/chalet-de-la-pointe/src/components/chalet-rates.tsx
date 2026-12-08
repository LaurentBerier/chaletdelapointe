import { Link } from "wouter";
import { useAuth } from "@/context/AuthContext";
import { formatChaletPrice, useChaletRates } from "@/hooks/use-chalet-rates";
import { PaymentNotice } from "@/components/payment-notice";

export function ChaletRates({ propertyId }: { propertyId?: string }) {
  const { user, isLoading } = useAuth();
  const pricing = useChaletRates(propertyId);
  return (
    <section
      id="tarifs"
      aria-label="Tarifs du chalet"
      className="mb-10 scroll-mt-28"
    >
      <h2 className="font-serif text-2xl text-primary mb-6">
        {pricing.data && !pricing.data.canViewAll
          ? "Votre tarif par nuit"
          : "Tarifs par nuit"}
      </h2>
      {isLoading ? (
        <p role="status">Chargement du tarif…</p>
      ) : !user ? (
        <p className="text-sm text-muted-foreground">
          <Link href="/connexion" className="underline text-primary">
            Connectez-vous
          </Link>{" "}
          pour consulter votre tarif.
        </p>
      ) : user.accountStatus !== "approved" ? (
        <p className="text-sm text-muted-foreground">
          Votre tarif sera disponible après l’approbation de votre compte.
        </p>
      ) : pricing.isError ? (
        <p role="alert" className="text-sm">
          Tarif momentanément indisponible.{" "}
          <button className="underline" onClick={() => pricing.refetch()}>
            Réessayer
          </button>
        </p>
      ) : !pricing.data ? (
        <p role="status">Chargement du tarif…</p>
      ) : (
        <>
          <dl
            className={`grid gap-4 ${pricing.data.canViewAll ? "sm:grid-cols-3" : "sm:max-w-sm"}`}
          >
            {pricing.data.rates.map((rate) => (
              <div
                key={rate.category}
                className="rounded-xl border border-border bg-secondary/20 p-5"
              >
                <dt className="text-sm text-muted-foreground min-h-10">
                  {rate.label}
                </dt>
                <dd className="mt-2 font-serif text-3xl text-primary whitespace-nowrap">
                  {formatChaletPrice(rate.amount)}
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">
            Dollars canadiens, par nuit pour le chalet.
          </p>
          {pricing.data.canViewAll && (
            <p className="mt-2 text-sm">
              Votre tarif : {formatChaletPrice(pricing.data.ownRate.amount)} par
              nuit.
            </p>
          )}
        </>
      )}
      <PaymentNotice />
    </section>
  );
}
