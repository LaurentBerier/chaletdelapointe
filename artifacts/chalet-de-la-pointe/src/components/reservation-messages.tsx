import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ChevronRight, Mail, Send } from "lucide-react";
import { Link, useLocation } from "wouter";
import { ownerRequest, useAuth } from "@/context/AuthContext";
import { stayDates } from "../../../../lib/shared/stay-dates";
import {
  mailboxes,
  isChaletMailbox,
  type Mailbox,
} from "../../../../lib/shared/mailboxes";
import { UnreadBadge } from "./unread-messages";

type Topic = {
  id: string;
  mailbox: Mailbox;
  unreadCount?: number;
  email: string;
  name: string;
  startDate: string | null;
  endDate: string | null;
  subject: string | null;
  lastKind?: "guest" | "admin";
  lastActivityAt?: string;
  createdAt?: string;
  lastState?: string;
  lastAuthor?: string;
};
type Message = {
  id: string;
  kind: "guest" | "admin" | "system" | "note";
  author: string;
  body: string;
  at: string;
  state?: string;
};
type Conversation = {
  topic: Topic;
  recipient: string;
  sender: string;
  messages: Message[];
  version: string;
};
const base = "/tableau-de-bord?onglet=messages";
const inboxHref = (byPerson: boolean) =>
  byPerson ? base + "&tri=personne" : base;
export const conversationHref = (id: string, byPerson = false) =>
  inboxHref(byPerson) + "&conversation=" + encodeURIComponent(id);
const dateTime = new Intl.DateTimeFormat("fr-CA", {
  timeZone: "America/Toronto",
  dateStyle: "medium",
  timeStyle: "short",
});
const title = (t: Topic) =>
  t.startDate && t.endDate
    ? stayDates(t.startDate, t.endDate)
    : t.subject || "Demande par courriel";
function status(t: Topic) {
  if (isChaletMailbox(t.email)) return "Courriel du chalet";
  if (t.lastKind === "guest") return "À répondre";
  if (t.lastState === "pending") return "Envoi à vérifier";
  if (t.lastState === "failed") return "Envoi refusé";
  if (t.lastKind === "admin") return "Répondu par " + t.lastAuthor;
  return t.lastActivityAt ? "Historique du séjour" : "Aucun échange";
}
function post<T>(path: string, body: unknown) {
  return ownerRequest<T>(path, { method: "POST", body: JSON.stringify(body) });
}

function MailImport({ onComplete }: { onComplete: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  async function load(files: File[]) {
    setBusy(true);
    let added = 0,
      existing = 0;
    const errors: string[] = [];
    for (const file of files) {
      try {
        if (file.size > 4 * 1024 * 1024)
          throw new Error("Le fichier dépasse 4 Mo.");
        const item = await ownerRequest<{ added: boolean }>(
          "/admin/messages/import",
          {
            method: "POST",
            headers: { "Content-Type": "message/rfc822" },
            body: file,
          },
        );
        if (item.added) added++;
        else existing++;
      } catch (e) {
        errors.push(
          file.name +
            " : " +
            (e instanceof Error ? e.message : "Import impossible."),
        );
      }
    }
    await onComplete();
    setResult(
      [added + " ajouté(s), " + existing + " déjà présent(s).", ...errors].join(
        " ",
      ),
    );
    setBusy(false);
  }
  return (
    <div className="mail-import">
      <label className="text-link">
        Importer des courriels (.eml)
        <input
          type="file"
          aria-label="Importer des courriels (.eml)"
          accept=".eml,message/rfc822"
          multiple
          disabled={busy}
          onChange={(e) => {
            const files = Array.from(e.currentTarget.files || []);
            e.currentTarget.value = "";
            if (files.length) void load(files);
          }}
        />
      </label>
      {(busy || result) && (
        <small role="status">{busy ? "Importation en cours…" : result}</small>
      )}
    </div>
  );
}

type Person = { name: string; emails: Set<string>; topics: Topic[] };
const alphabet = new Intl.Collator("fr-CA", {
  sensitivity: "base",
  numeric: true,
});

function groupByPerson(topics: Topic[]) {
  const namesByEmail = new Map<string, string>();
  for (const topic of topics) {
    const email = topic.email.trim().toLowerCase();
    const name = topic.name.trim().replace(/\s+/g, " ");
    if (
      email &&
      name &&
      name.toLowerCase() !== email &&
      !namesByEmail.has(email)
    ) {
      namesByEmail.set(email, name);
    }
  }
  const people = new Map<string, Person>();
  for (const topic of topics) {
    const email = topic.email.trim().toLowerCase();
    const name = namesByEmail.get(email) || email || topic.name.trim();
    const key = name.normalize("NFC").toLocaleLowerCase("fr-CA") || topic.id;
    let person = people.get(key);
    if (!person) {
      person = { name, emails: new Set(), topics: [] };
      people.set(key, person);
    }
    person.emails.add(email);
    person.topics.push(topic);
  }
  return [...people.values()].sort((a, b) => alphabet.compare(a.name, b.name));
}

function TopicList({
  topics,
  byPerson = false,
  showEmail = false,
}: {
  topics: Topic[];
  byPerson?: boolean;
  showEmail?: boolean;
}) {
  return (
    <ul className="mail-inbox">
      {topics.map((t) => (
        <li key={t.id}>
          <Link
            className={
              "panel mail-row" + (t.unreadCount ? " mail-row-unread" : "")
            }
            href={conversationHref(t.id, byPerson)}
          >
            <span>
              <strong>{byPerson ? title(t) : t.name}</strong>
              {!byPerson && <small>{title(t)}</small>}
              <small>{mailboxes[t.mailbox].label}</small>
              {showEmail && <small>{t.email}</small>}
              {(t.lastActivityAt || t.createdAt) && (
                <small>
                  <time dateTime={t.lastActivityAt || t.createdAt}>
                    {t.lastActivityAt ? "" : "Réservation créée le "}
                    {dateTime.format(
                      new Date((t.lastActivityAt || t.createdAt)!),
                    )}
                  </time>
                </small>
              )}
            </span>
            <UnreadBadge count={t.unreadCount || 0} />
            <span
              className={
                t.lastKind === "guest" ? "badge mail-awaiting" : "badge"
              }
            >
              {status(t)}
            </span>
            <ChevronRight size={16} aria-hidden="true" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function ReservationMessages({
  selected,
  byPerson,
}: {
  selected: string | null;
  byPerson: boolean;
}) {
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const [search, setSearch] = useState("");
  const [mailboxFilter, setMailboxFilter] = useState<Mailbox | "all">("all");
  const rows = useQuery({
    queryKey: ["reservation-inbox", user?.id],
    queryFn: () => ownerRequest<Topic[]>("/admin/messages"),
    refetchInterval: 15000,
  });
  if (selected)
    return (
      <ConversationPanel
        key={selected}
        id={selected}
        stays={rows.data || []}
        byPerson={byPerson}
      />
    );
  const topics = (rows.data || []).filter(
    (t) => mailboxFilter === "all" || t.mailbox === mailboxFilter,
  );
  const query = search.trim().toLocaleLowerCase("fr-CA");
  const matches = (t: Topic) =>
    [
      t.name,
      t.email,
      title(t),
      status(t),
      mailboxes[t.mailbox].label,
      mailboxes[t.mailbox].address,
    ]
      .join(" ")
      .toLocaleLowerCase("fr-CA")
      .includes(query);
  const people = byPerson
    ? groupByPerson(topics)
        .map((person) => ({
          ...person,
          topics: person.name.toLocaleLowerCase("fr-CA").includes(query)
            ? person.topics
            : person.topics.filter(matches),
        }))
        .filter((person) => person.topics.length)
    : [];
  const dated = byPerson ? [] : topics.filter(matches);
  return (
    <section className="mail-panel">
      <h2 className="section-title">Messages</h2>
      <div
        className="mail-mailboxes"
        role="group"
        aria-label="Boîtes de courriel"
      >
        {(["all", "admin", "reservations"] as const).map((box) => (
          <button
            key={box}
            type="button"
            aria-pressed={mailboxFilter === box}
            onClick={() => setMailboxFilter(box)}
          >
            {box === "all" ? "Tous les messages" : mailboxes[box].label}
            <UnreadBadge
              count={(rows.data || [])
                .filter((t) => box === "all" || t.mailbox === box)
                .reduce((sum, t) => sum + (t.unreadCount || 0), 0)}
            />
          </button>
        ))}
      </div>
      <div className="account-form mail-controls">
        <label>
          Rechercher une conversation
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Nom, courriel ou dates"
          />
        </label>
        <label>
          Classer par
          <select
            value={byPerson ? "personne" : "date"}
            onChange={(e) =>
              navigate(inboxHref(e.target.value === "personne"), {
                replace: true,
              })
            }
          >
            <option value="date">Date du dernier échange</option>
            <option value="personne">Personne (A à Z)</option>
          </select>
        </label>
      </div>
      {user?.isAdmin && <MailImport onComplete={rows.refetch} />}
      {rows.isPending && <p role="status">Chargement…</p>}
      {rows.isError && (
        <p role="alert">
          Impossible de charger les conversations.{" "}
          <button className="text-link" onClick={() => rows.refetch()}>
            Réessayer
          </button>
        </p>
      )}
      {rows.isSuccess && !dated.length && !people.length && (
        <p className="panel">
          {search ? "Aucun résultat." : "Aucun message dans cette boîte."}
        </p>
      )}
      {byPerson ? (
        people.map((person) => (
          <section
            key={person.name || person.topics[0].id}
            className="mail-person"
          >
            <header>
              <h3>{person.name}</h3>
              {person.emails.size === 1 && !person.emails.has(person.name) && (
                <small>{person.topics[0].email}</small>
              )}
            </header>
            <TopicList
              topics={person.topics}
              byPerson
              showEmail={person.emails.size > 1}
            />
          </section>
        ))
      ) : (
        <TopicList topics={dated} />
      )}
    </section>
  );
}

function ConversationPanel({
  id,
  stays,
  byPerson,
}: {
  id: string;
  stays: Topic[];
  byPerson: boolean;
}) {
  const { user } = useAuth(),
    cache = useQueryClient(),
    [, navigate] = useLocation();
  const path = "/admin/messages/" + encodeURIComponent(id);
  const detail = useQuery({
    queryKey: ["reservation-thread", user?.id, id],
    queryFn: () => ownerRequest<Conversation>(path),
    refetchInterval: 12000,
  });
  const [draft, setDraft] = useState(""),
    [draftVersion, setDraftVersion] = useState("0");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [stay, setStay] = useState("");
  const refresh = async () => {
    await Promise.all([
      detail.refetch(),
      cache.invalidateQueries({ queryKey: ["reservation-inbox", user?.id] }),
    ]);
  };
  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action impossible.");
    } finally {
      await refresh();
      setBusy(false);
    }
  }
  const data = detail.data;
  const topic = data?.topic;
  const version = data?.version;
  useEffect(() => {
    if (!version || !user?.id) return;
    let acknowledged = false;
    let pending = false;
    let disposed = false;
    const markRead = async () => {
      if (
        disposed ||
        acknowledged ||
        pending ||
        document.visibilityState !== "visible"
      )
        return;
      pending = true;
      try {
        await post(path + "/read", { version });
        acknowledged = true;
        await Promise.all([
          cache.invalidateQueries({ queryKey: ["unread-messages", user.id] }),
          cache.invalidateQueries({ queryKey: ["reservation-inbox", user.id] }),
        ]);
      } catch {
        // Keep the unread alert until acknowledgment succeeds; retry on focus.
      } finally {
        pending = false;
      }
    };
    void markRead();
    document.addEventListener("visibilitychange", markRead);
    window.addEventListener("focus", markRead);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", markRead);
      window.removeEventListener("focus", markRead);
    };
  }, [path, version, user?.id, cache]);
  const stale = !!draft && !!data && draftVersion !== data.version;
  const matching = stays.filter(
    (s) => s.startDate && s.email.toLowerCase() === topic?.email.toLowerCase(),
  );
  const sentCurrent = data?.messages.find(
    (m) => m.id === requestId && m.state === "sent",
  );
  return (
    <section className="mail-panel">
      <Link
        href={inboxHref(byPerson)}
        className="text-link inline-flex items-center gap-2"
      >
        <ArrowLeft size={16} /> Toutes les conversations
      </Link>
      {detail.isPending && <p role="status">Chargement…</p>}
      {detail.isError && (
        <p role="alert">
          {detail.error.message}{" "}
          <button className="text-link" onClick={() => detail.refetch()}>
            Réessayer
          </button>
        </p>
      )}
      {data && topic && (
        <>
          <header>
            <h2 className="section-title">
              {topic.startDate ? topic.name : title(topic)}
            </h2>
            <p>
              {topic.startDate && title(topic) + " · "}
              {topic.email}
            </p>
            <p className="section-note">
              {mailboxes[topic.mailbox].label} · {data.sender}
            </p>
          </header>
          {topic.mailbox === "reservations" &&
            !topic.startDate &&
            matching.length > 0 && (
              <form
                className="account-form mail-link"
                onSubmit={(e) => {
                  e.preventDefault();
                  void act(async () => {
                    await post(path + "/link", { reservationId: stay });
                    navigate(conversationHref(stay, byPerson));
                  });
                }}
              >
                <label>
                  Associer à une réservation
                  <select
                    value={stay}
                    onChange={(e) => setStay(e.target.value)}
                    required
                  >
                    <option value="">Choisir le séjour</option>
                    {matching.map((s) => (
                      <option key={s.id} value={s.id}>
                        {title(s)}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="text-link" disabled={!stay || busy}>
                  Associer
                </button>
              </form>
            )}
          <ol
            className="mail-timeline"
            aria-label="Historique de la conversation"
          >
            {data.messages
              .slice()
              .reverse()
              .map((m) => (
                <li key={m.id} className={"panel mail-entry mail-" + m.kind}>
                  <div className="mail-meta">
                    <strong>
                      {m.kind === "admin"
                        ? (m.state === "sent"
                            ? "Répondu par "
                            : "Rédigé par ") + m.author
                        : m.kind === "system"
                          ? "Courriel automatique"
                          : m.kind === "note"
                            ? "Note de réservation · " + m.author
                            : m.author}
                    </strong>
                    <time dateTime={m.at}>
                      {dateTime.format(new Date(m.at))}
                    </time>
                  </div>
                  <p className="mail-body">{m.body}</p>
                  {m.kind === "admin" &&
                    (m.state === "pending" || m.state === "failed") && (
                      <div className="mail-meta">
                        <span>
                          {m.state === "pending"
                            ? "Envoi à vérifier"
                            : "Envoi refusé"}
                        </span>
                        <button
                          className="text-link"
                          disabled={busy}
                          onClick={() =>
                            void act(async () => {
                              await post(
                                path + "/replies/" + m.id + "/retry",
                                {},
                              );
                              setNotice("Réponse envoyée.");
                              if (m.id === requestId) {
                                setDraft("");
                                setRequestId(crypto.randomUUID());
                              }
                            })
                          }
                        >
                          {m.state === "pending"
                            ? "Vérifier l’envoi"
                            : "Réessayer l’envoi"}
                        </button>
                      </div>
                    )}
                </li>
              ))}
          </ol>
          {!data.messages.length && (
            <p className="section-note">
              <Mail size={16} className="inline" /> Aucun message pour ce
              séjour.
            </p>
          )}
          {!isChaletMailbox(data.recipient) && (
            <form
              className="panel account-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (stale || busy || !draft.trim()) return;
                void act(async () => {
                  await post(path + "/replies", {
                    requestId,
                    version: draftVersion,
                    body: draft,
                  });
                  setDraft("");
                  setRequestId(crypto.randomUUID());
                  setNotice("Réponse envoyée.");
                });
              }}
            >
              <label>
                Répondre à {data.recipient}
                <textarea
                  rows={5}
                  required
                  maxLength={16000}
                  value={draft}
                  disabled={busy}
                  onChange={(e) => {
                    if (!draft) setDraftVersion(data.version);
                    setDraft(e.target.value);
                    setRequestId(crypto.randomUUID());
                    setNotice("");
                  }}
                />
              </label>
              <small>De : Chalet de la Pointe &lt;{data.sender}&gt;</small>
              {stale && !sentCurrent && (
                <p role="status">
                  La conversation a changé.{" "}
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => {
                      setDraftVersion(data.version);
                      setRequestId(crypto.randomUUID());
                      setError("");
                    }}
                  >
                    J’ai relu les derniers messages
                  </button>
                </p>
              )}
              {sentCurrent && <p role="status">Cette réponse a été envoyée.</p>}
              <div>
                <button
                  className="action inline-flex items-center gap-2"
                  disabled={busy || stale || !draft.trim() || !!sentCurrent}
                >
                  <Send size={15} /> Envoyer
                </button>
              </div>
            </form>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
