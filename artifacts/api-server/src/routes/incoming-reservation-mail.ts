import { createHmac, timingSafeEqual } from "node:crypto";
import express, { type RequestHandler } from "express";
import { recordGuestMessage, uuid } from "../lib/reservation-mail.js";

import {
  recipientMailboxes,
  normalizeReceivedMail,
  type ReceivedMail,
} from "../lib/received-mail.js";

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
  const recipients = [data.to, data.cc, data.bcc].flatMap((v) =>
    Array.isArray(v) ? v : [],
  );
  const boxes = recipientMailboxes(recipients, {
    reservations: forwardTo,
    admin: process.env.ADMIN_MAIL_INBOUND_ADDRESS,
  });
  if (!boxes.length) {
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
  const mail = (await received.json()) as ReceivedMail;
  const message = normalizeReceivedMail(
    {
      ...mail,
      message_id: mail.message_id || data.message_id,
    },
    "resend/" + data.email_id,
  );
  if (message)
    for (const mailbox of boxes)
      await recordGuestMessage({ ...message, mailbox });
  res.sendStatus(204);
};
