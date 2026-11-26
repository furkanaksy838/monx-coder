import { useEffect, useRef, useState } from "react";
import { Icon } from "@ui5/webcomponents-react/Icon";
import type { DeveloperServices, MonxNotification } from "./contracts";

const POLL_MS = 60000;

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "az önce";
  if (s < 3600) return `${Math.floor(s / 60)} dk önce`;
  if (s < 86400) return `${Math.floor(s / 3600)} sa önce`;
  return `${Math.floor(s / 86400)} gün önce`;
}

/**
 * The developer's bell (26 Nov 2026: "Coder'da bildirim zili yok"): the same notifications as the Fiori bell
 * (/v1/notifications): a request taken, accepted, sent back for changes, an agent's message. A request opens
 * Otonom ajanlar > Şablonlar; an agent's run opens Otonom ajanlar.
 */
export function NotificationBell({ services, onOpen }: {
  services: DeveloperServices;
  /** link.type of the clicked notification: "handoff", "code_run", "run", "approval" … */
  onOpen?: (link: MonxNotification["link"]) => void;
}) {
  const [items, setItems] = useState<MonxNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const box = useRef<HTMLDivElement>(null);

  const load = async () => {
    if (!services.notifications) return;
    try {
      const answer = await services.notifications();
      setItems(answer.notifications);
      setUnread(answer.unread);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [services]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  if (!services.notifications) return null;

  const read = async (n: MonxNotification) => {
    if (!n.readAt && services.markNotificationRead) {
      await services.markNotificationRead(n.id).catch(() => undefined);
      setItems((current) => current.map((x) => (x.id === n.id ? { ...x, readAt: new Date().toISOString() } : x)));
      setUnread((u) => Math.max(0, u - 1));
    }
    if (n.link) {
      setOpen(false);
      onOpen?.(n.link);
    }
  };

  return (
    <div className="bell" ref={box}>
      <button
        className={`activity-item ${open ? "active" : ""}`}
        aria-label={unread ? `Bildirimler, ${unread} okunmamış` : "Bildirimler"}
        title={unread ? `Bildirimler (${unread} okunmamış)` : "Bildirimler"}
        aria-expanded={open}
        onClick={() => {
          setOpen((o) => !o);
          if (!open) void load();
        }}
      >
        <Icon name="bell" />
        {unread > 0 && <span className="bell-badge">{unread > 99 ? "99+" : unread}</span>}
      </button>
      {open && (
        <div className="bell-panel" role="dialog" aria-label="Bildirimler">
          <div className="bell-head">
            <strong>Bildirimler</strong>
            {unread > 0 && services.markNotificationRead && (
              <button
                className="link-button"
                onClick={async () => {
                  await services.markNotificationRead!(null).catch(() => undefined);
                  setItems((current) => current.map((x) => ({ ...x, readAt: x.readAt || new Date().toISOString() })));
                  setUnread(0);
                }}
              >
                Tümünü okundu say
              </button>
            )}
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
          {!error && items.length === 0 && <p className="muted bell-empty">Bildirim yok.</p>}
          <ul className="bell-list">
            {items.map((n) => (
              <li key={n.id}>
                <button className={`bell-item ${n.readAt ? "" : "unread"}`} onClick={() => void read(n)}>
                  <span className="bell-title">{n.title}</span>
                  {n.body && <span className="bell-body">{n.body}</span>}
                  <span className="bell-time">{ago(n.createdAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
