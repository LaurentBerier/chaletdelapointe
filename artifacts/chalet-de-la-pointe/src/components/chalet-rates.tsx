import { Link } from "wouter";
import { useAuth } from "@/context/AuthContext";
import { formatChaletPrice, useChaletRates } from "@/hooks/use-chalet-rates";

export function ChaletRates({ propertyId }: { propertyId?: string }) {
  const { user, isLoading } = useAuth();
  const pricing = useChaletRates(propertyId);
  return (
    <section
      aria-label="Tarifs du chalet"
      className="my-5 border-y border-border py-4"
    >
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
          <h3 className="font-serif text-xl text-primary mb-3">
            {pricing.data.canViewAll
              ? "Tarifs par nuit"
              : "Votre tarif par nuit"}
          </h3>
          <dl className="space-y-2 text-sm">
            {pricing.data.rates.map((rate) => (
              <div
                key={rate.category}
                className="flex items-baseline justify-between gap-3"
              >
                <dt>{rate.label}</dt>
                <dd className="font-semibold text-primary whitespace-nowrap">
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
    </section>
  );
}
