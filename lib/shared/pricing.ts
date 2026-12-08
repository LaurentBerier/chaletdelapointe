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

export interface RepricingPreview {
  today: string;
  token: string;
  items: {
    id: string;
    name: string;
    startDate: string;
    endDate: string;
    nights: number;
    rate: NightlyRate;
    before: number;
    after: number;
  }[];
  totalBefore: number;
  totalAfter: number;
}
