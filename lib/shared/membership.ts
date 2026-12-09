export const relationships = {
  proprietaire: "Propriétaire",
  ancien_proprietaire: "Ancien propriétaire",
  ami_famille: "Ami de la famille",
  location: "Aucun lien familial — je souhaite louer le chalet",
} as const;
export type Relationship = keyof typeof relationships;
export type AccountStatus = "pending" | "approved" | "denied";
export const isRelationship = (value: unknown): value is Relationship =>
  typeof value === "string" && Object.hasOwn(relationships, value);
export function relationshipLabel(value: unknown) {
  return isRelationship(value) ? relationships[value] : "Non précisé";
}

const registrationGroups = {
  proprietaire: "proprietaire",
  ancien_proprietaire: "ancien_proprietaire",
  ami_famille: "ami",
  location: "public",
} as const satisfies Record<Relationship, string>;

export function suggestedRegistrationGroup(relation: unknown) {
  return isRelationship(relation) ? registrationGroups[relation] : "public";
}
