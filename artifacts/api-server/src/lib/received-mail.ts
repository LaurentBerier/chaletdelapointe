import { decodeWords } from "postal-mime";
import addressParser from "nodemailer/lib/addressparser/index.js";
import { mailbox, type GuestMessage } from "./reservation-mail.js";
import { mailboxes, type Mailbox } from "../../../../lib/shared/mailboxes.js";

export interface ReceivedMail {
  from?: string;
  reply_to?: string | string[];
  subject?: string;
  text?: string;
  html?: string;
  headers?: Record<string, string>;
  attachments?: { filename?: string | null }[];
  message_id?: string;
  created_at?: string;
}

export const validMessageId = (value: unknown): string | undefined =>
  typeof value === "string" && /^<[^<>\s]{1,500}>$/.test(value.trim())
    ? value.trim()
    : undefined;

function addresses(input: string) {
  return addressParser(input, { flatten: true }).filter(
    (v): v is { name: string; address: string } =>
      "address" in v &&
      /^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(v.address),
  );
}

export function isReservationRecipient(
  values: unknown[],
  destination?: string,
) {
  return values.some(
    (v) =>
      typeof v === "string" &&
      addresses(v).some((a) =>
        [mailbox, destination].includes(a.address.toLowerCase()),
      ),
  );
}

export function recipientMailboxes(
  values: unknown[],
  destinations: Partial<Record<Mailbox, string>> = {},
): Mailbox[] {
  const recipients = values.flatMap((v) =>
    typeof v === "string"
      ? addresses(v).map((a) => a.address.toLowerCase())
      : [],
  );
  return (Object.keys(mailboxes) as Mailbox[]).filter((box) =>
    [mailboxes[box].address, destinations[box]?.trim().toLowerCase()].some(
      (address) => address && recipients.includes(address),
    ),
  );
}

function clean(text: string) {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\u0000/g, "")
    .trim();
}

export function normalizeReceivedMail(
  mail: ReceivedMail,
  source: string,
): GuestMessage | null {
  const sender = addresses(mail.from || "")[0];
  if (!sender) return null;
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(mail.headers || {}))
    if (typeof v === "string") headers[k.toLowerCase()] = v;
  const subject = clean(mail.subject || "Demande de réservation")
    .replace(/[\r\n]+/g, " ")
    .slice(0, 320);
  const fallback = () =>
    String(mail.html || "")
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?>|<\/p>/gi, "\n")
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;/gi, " ")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/gi, "&");
  const text = clean(mail.text?.trim() || fallback());
  const filenames = (mail.attachments || [])
    .map((a) => a.filename)
    .filter(Boolean);
  const attachmentNote = filenames.length
    ? "Pièces jointes dans le courriel original : " +
      clean(filenames.join(", ")).slice(0, 1800)
    : "";
  const reply = addresses(
    [mail.reply_to || headers["reply-to"] || ""].flat().join(", "),
  )[0];
  // Contact forms are sent by our own mailbox on behalf of the named visitor.
  const fields =
    sender.address.toLowerCase() === mailbox &&
    /^Chalet de la Pointe · Message de /i.test(subject)
      ? text.match(
          /^Nom : ([^\n]+)\nCourriel : ([^\n]+)\nDates souhaitées : ([^\n]+)\n\s*\n([\s\S]*)$/,
        )
      : null;
  const form =
    fields &&
    reply &&
    reply.address.toLowerCase() === fields[2].trim().toLowerCase()
      ? fields
      : null;
  const email = (form ? reply!.address : sender.address).toLowerCase();
  const body = form
    ? [
        form[3] === "Non précisées" ? "" : "Dates souhaitées : " + form[3],
        form[4],
      ]
        .filter(Boolean)
        .join("\n\n")
    : text;
  const contactId = headers["x-chalet-contact"];
  const refs =
    [headers["in-reply-to"], headers.references]
      .join(" ")
      .match(/<[^<>\s]{1,500}>/g) || [];
  const date = mail.created_at && new Date(mail.created_at);
  return {
    source:
      form && /^[a-f\d-]{36}\/[a-f\d]{64}$/i.test(contactId || "")
        ? "contact/" + contactId
        : source,
    email,
    name: clean(
      form ? form[1] : decodeWords(sender.name || sender.address),
    ).slice(0, 200),
    subject,
    body:
      [body.slice(0, 100000), attachmentNote].filter(Boolean).join("\n\n") ||
      "(Message sans texte)",
    internetId: validMessageId(mail.message_id || headers["message-id"]),
    references: form ? [] : refs.slice(-32),
    at: date && Number.isFinite(date.getTime()) ? date : undefined,
    legacyContact: Boolean(form && !contactId),
  };
}
