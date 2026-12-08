import { createHmac, timingSafeEqual } from "node:crypto";
import express, { type RequestHandler } from "express";
import addressParser from "nodemailer/lib/addressparser/index.js";
import { mailbox, recordGuestMessage, uuid } from "../lib/reservation-mail.js";

function validSignature(
  body: Buffer,
  id: string,
  timestamp: string,
  signatures: string,
  secret: string,
) {
  if (
    !id ||
    !/^\d+$/.test(timestamp) ||
    Math.abs(Date.now() / 1000 - Number(timestamp)) > 300
  )
    return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  if (!key.length) return false;
  const expected = createHmac("sha256", key)
    .update(id + "." + timestamp + ".")
    .update(body)
    .digest();
  return signatures.split(" ").some((signature) => {
    const [version, value] = signature.split(",");
    if (version !== "v1" || !value) return false;
    const supplied = Buffer.from(value, "base64");
    return (
      supplied.length === expected.length && timingSafeEqual(supplied, expected)
    );
  });
}
function address(value: string) {
  const parsed = addressParser(value)[0];
  return parsed && "address" in parsed ? parsed : null;
}
const clean = (text: string) => text.replace(/\u0000/g, "").trim();
const messageId = (value: unknown): string | undefined =>
  typeof value === "string" && /^<[^<>\s]{1,500}>$/.test(value)
    ? value
    : undefined;

export const rawReservationMail = express.raw({
  type: "application/json",
  limit: "256kb",
});
export const receiveReservationMail: RequestHandler = async (req, res) => {
  const secret = process.env.RESERVATION_MAIL_WEBHOOK_SECRET;
  const key = process.env.RESERVATION_MAIL_READ_KEY;
  const forwardTo =
    process.env.RESERVATION_MAIL_INBOUND_ADDRESS?.trim().toLowerCase();
  if (!secret || !key || !forwardTo) {
    res.sendStatus(503);
    return;
  }
  if (
    !Buffer.isBuffer(req.body) ||
    !validSignature(
      req.body,
      req.get("svix-id") || "",
      req.get("svix-timestamp") || "",
      req.get("svix-signature") || "",
      secret,
    )
  ) {
    res.sendStatus(401);
    return;
  }
  let event;
  try {
    event = JSON.parse(req.body.toString("utf8"));
  } catch {
    res.sendStatus(400);
    return;
  }
  if (event?.type !== "email.received") {
    res.sendStatus(204);
    return;
  }
  const data = event.data;
  if (
    typeof data?.email_id !== "string" ||
    !uuid.test(data.email_id) ||
    !Array.isArray(data.to)
  ) {
    res.sendStatus(400);
    return;
  }
  const allowed = data.to.some(
    (v: unknown) =>
      typeof v === "string" &&
      [mailbox, forwardTo].includes(address(v)?.address.toLowerCase() || ""),
  );
  if (!allowed) {
    res.sendStatus(204);
    return;
  }
  const received = await fetch(
    "https://api.resend.com/emails/receiving/" + data.email_id,
    {
      headers: { Authorization: "Bearer " + key },
      signal: AbortSignal.timeout(9000),
    },
  );
  if (!received.ok) {
    res.sendStatus(503);
    return;
  }
  const mail = (await received.json()) as {
    from: string;
    subject: string;
    text?: string;
    html?: string;
    headers?: Record<string, string>;
    attachments?: { filename?: string }[];
    message_id?: string;
    created_at: string;
  };
  const sender = typeof mail.from === "string" ? address(mail.from) : null;
  if (
    !sender?.address ||
    !/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(sender.address) ||
    [mailbox, forwardTo].includes(sender.address.toLowerCase())
  ) {
    res.sendStatus(204);
    return;
  }
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(mail.headers || {}))
    if (typeof v === "string") headers[k.toLowerCase()] = v;
  const refs =
    (
      String(headers["in-reply-to"] || "") +
      " " +
      String(headers.references || "")
    )
      .match(/<[^<>\s]{1,500}>/g)
      ?.slice(-32) || [];
  const plain =
    typeof mail.text === "string" && mail.text.trim()
      ? mail.text
      : String(mail.html || "")
          .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
          .replace(/<br\s*\/?>|<\/p>/gi, "\n")
          .replace(/<[^>]*>/g, "")
          .replace(/&nbsp;/gi, " ")
          .replace(/&lt;/gi, "<")
          .replace(/&gt;/gi, ">")
          .replace(/&quot;/gi, '"')
          .replace(/&#39;/gi, "'")
          .replace(/&amp;/gi, "&");
  const files = Array.isArray(mail.attachments)
    ? mail.attachments
        .map((a: { filename?: string }) => a.filename)
        .filter(Boolean)
    : [];
  const body = [
    clean(plain).slice(0, 100000),
    files.length
      ? "Pièces jointes dans le courriel original : " +
        files.join(", ").slice(0, 1800)
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  const internetId = messageId(mail.message_id) || messageId(data.message_id);
  await recordGuestMessage({
    source: "resend/" + data.email_id,
    name: clean(sender.name || sender.address).slice(0, 200),
    email: sender.address.toLowerCase(),
    subject: clean(String(mail.subject || "Demande de réservation"))
      .replace(/[\r\n]+/g, " ")
      .slice(0, 320),
    body: body || "(Message sans texte)",
    internetId,
    references: refs,
    at: Number.isFinite(Date.parse(mail.created_at))
      ? new Date(mail.created_at)
      : undefined,
  });
  res.sendStatus(204);
};
