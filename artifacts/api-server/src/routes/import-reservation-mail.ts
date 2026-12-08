import { createHash } from "node:crypto";
import express, { Router } from "express";
import PostalMime, { type Address } from "postal-mime";
import { requireAdmin } from "../middlewares/auth.js";
import { recordGuestMessage } from "../lib/reservation-mail.js";
import {
  recipientMailboxes,
  normalizeReceivedMail,
} from "../lib/received-mail.js";

const router = Router();
const list = (values: Address[] = []): string[] =>
  values.flatMap((a) =>
    a.group ? a.group.map((m) => m.address) : [a.address],
  );

router.post(
  "/admin/messages/import",
  requireAdmin,
  express.raw({ type: "message/rfc822", limit: "4mb" }),
  async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) {
      res.status(400).json({ error: "Choisissez un courriel au format .eml." });
      return;
    }
    let email;
    try {
      email = await PostalMime.parse(req.body);
    } catch {
      res
        .status(400)
        .json({ error: "Le fichier ne contient pas un courriel lisible." });
      return;
    }
    const envelope = email.headers.filter((h) =>
      [
        "x-original-to",
        "envelope-to",
        "x-envelope-to",
        "delivered-to",
        "x-forwarded-to",
      ].includes(h.key),
    );
    const boxes = recipientMailboxes([
      ...list(email.to),
      ...list(email.cc),
      ...list(email.bcc),
      ...envelope.map((h) => h.value),
    ]);
    if (!boxes.length) {
      res.status(400).json({
        error:
          "Ce courriel n’est pas adressé à une boîte du chalet (réservations ou administration).",
      });
      return;
    }
    const headers = Object.fromEntries(
      email.headers.map((h) => [h.key, h.value]),
    );
    const source =
      "archive/" + createHash("sha256").update(req.body).digest("hex");
    const message = normalizeReceivedMail(
      {
        from: headers.from,
        reply_to: list(email.replyTo),
        subject: email.subject,
        text: email.text,
        html: email.html,
        headers,
        attachments: email.attachments,
        message_id: email.messageId,
        created_at: email.date,
      },
      source,
    );
    if (!message?.at) {
      res.status(400).json({
        error: "Impossible de lire la date ou l’expéditeur de ce courriel.",
      });
      return;
    }
    let added = false;
    for (const mailbox of boxes)
      added = (await recordGuestMessage({ ...message, mailbox })) || added;
    res.json({ added });
  },
);
export default router;
