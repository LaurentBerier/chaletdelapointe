# Chalet messages

Both chalet administrator roles can open Administration → Messages or open a conversation from a stay. Members and unauthenticated visitors cannot list, read, reply to, or acknowledge these messages. The API derives the sender and the administrator’s name on the server. Reservation conversations use `reservations@chaletdelapointe.com` as both From and Reply-To; administrative conversations use `admin@chaletdelapointe.com`.

The inbox can show all messages or filter by Administration and Réservations. Administrative conversations cannot be attached to a stay, even when their sender or email references match an existing reservation. Duplicate detection and threading are scoped to the receiving mailbox, so a message addressed to both mailboxes is available in each.

Unread badges count incoming messages, independently for each administrator. Opening a conversation in a visible browser tab acknowledges only the version that was displayed. New arrivals remain unread until displayed, and acknowledgments from another device cannot move the read position backwards. Per-thread read receipts survive associating a reservation inquiry with a stay. Existing messages are initially unread because no historical per-user read state existed. Outgoing replies, automated booking notices and reservation notes do not increase the unread count.

## Activate receiving

1. Apply `supabase/migrations/20261207172934_reservation_messages.sql` to the chalet database before deploying the API and website. Both tables are private to the server.
2. In the chalet’s Resend team, choose a receiving address on its provided inbound domain for reservation mail. Set `RESERVATION_MAIL_INBOUND_ADDRESS` to that full address. Keep the existing `RESEND_API_KEY` or Resend `SMTP_URL` for sending.
3. Create a Resend webhook for `email.received` at `https://www.chaletdelapointe.com/api/mail/reservations/incoming`. Store its signing secret in the API’s `RESERVATION_MAIL_WEBHOOK_SECRET` and a server-side key authorized to retrieve received messages in `RESERVATION_MAIL_READ_KEY`.
4. After deploying with those settings, add a copy of mail for the single `reservations` alias to the receiving address in the existing forwarding service. Keep the existing Gmail recipient. If the forwarding service requires a single destination, use an address-specific forwarding filter at the current destination. The root domain can keep its existing MX records.
5. Verify a controlled round trip. Send to the public reservation address, open the inquiry, link it to the matching guest’s test stay, reply in the tab, and reply again from the guest inbox. Check the displayed sender, thread and administrator. Check that an ordinary member cannot access the inbox.

## Activate administrative mail and unread badges

1. Apply `supabase/migrations/20261208043258_admin_mail_and_read_receipts.sql` before deploying this version. It adds the mailbox identifier and a private, RLS-protected read-receipt table; existing mail remains in Réservations.
2. Set `ADMIN_MAIL_INBOUND_ADDRESS=admin@uaveniibel.resend.app` in the chalet production environment. The existing Resend receiving key and signed `email.received` webhook handle both mailboxes.
3. Deploy the API and website together, then add an `admin` forwarder to `admin@uaveniibel.resend.app` in Namecheap. Keep both existing Gmail destinations. Do not replace the domain MX records or the reservation forwarders.
4. Verify Administration mail and unread counts with both administrator roles; check that reading as one administrator does not acknowledge the other’s messages. A controlled incoming email should appear under Administration and increment the relevant badges. Replies must use the admin address.

The tab lists existing reservations, their booking notes and previously sent guest booking notices. New contact-form inquiries are saved after the notification is accepted by Resend. The inbox shows the most recent activity first, with the original timestamp in Montréal time. Super administrators can import older messages addressed to either chalet mailbox from individual .eml files. Reimporting the same email does not add a second copy. Contact forms use the visitor’s reply address. Incoming email with a thread reference is matched to the sender’s conversation in the same mailbox. Unmatched reservation mail stays in its own inquiry until an administrator links it. Attachments are identified by filename and remain available in the forwarded original email.

## Regression checks

Run `node artifacts/api-server/scripts/test-reservation-messages.mjs` from the repository. To include the PostgreSQL and delivery-retry cases, set `CHALET_MAIL_TEST_DATABASE=1` and point `DATABASE_URL` to an empty, disposable loopback PostgreSQL database named `chalet_mail_test`. The script initializes that database with test records and uses a simulated mail provider. The PostgreSQL test user must be able to create roles.
