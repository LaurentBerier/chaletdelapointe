export interface NightlyRate {
  category: "proprietaires" | "parents" | "invites";
  label: string;
  amount: number;
}

export interface ChaletRates {
  currency: "CAD";
  ownRate: NightlyRate;
  rates: NightlyRate[];
  canViewAll: boolean;
}
