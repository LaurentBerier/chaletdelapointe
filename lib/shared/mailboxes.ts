export const mailboxes = {
  reservations: {
    address: "reservations@chaletdelapointe.com",
    label: "Réservations",
  },
  admin: { address: "admin@chaletdelapointe.com", label: "Administration" },
} as const;

export type Mailbox = keyof typeof mailboxes;

export function isChaletMailbox(address: string) {
  return Object.values(mailboxes).some(
    (box) => box.address === address.toLowerCase(),
  );
}
