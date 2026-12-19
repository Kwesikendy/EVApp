import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  LifeBuoy,
  Mail,
  MapPin,
  MessageCircle,
  MessageSquare,
  Phone,
  RefreshCw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { LEGAL_CONTACT_EMAIL, LEGAL_ENTITY_NAME, LEGAL_STATION_HQ } from '../legalData';

export interface SupportMessage {
  id: string;
  sender: 'driver' | 'admin';
  senderName: string;
  body: string;
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  driverPhone: string;
  driverName: string;
  driverEmail?: string;
  category: string;
  subject: string;
  status: 'open' | 'answered' | 'resolved';
  messages: SupportMessage[];
  hasUnreadAdminReply: boolean;
  hasUnreadDriverReply: boolean;
  createdAt: string;
  updatedAt: string;
}

interface SupportViewProps {
  driverPhone: string;
  driverName: string;
  driverEmail?: string;
  onUnreadCountChange?: (count: number) => void;
}

const SUPPORT_EMAIL = 'support@wilpowerevhub.com';
const SUPPORT_PHONE_LOCAL = '054 644 6521';
const SUPPORT_PHONE_INTL = '+233546446521';
const SUPPORT_WHATSAPP_URL =
  'https://wa.me/233546446521?text=Hello%20Wilpower%20Support%2C%20I%20need%20help%20with%20my%20EV%20charging%20account.';
const CATEGORIES = [
  'Charging Issue',
  'Wallet & Payment',
  'Account & App',
  'Station Hardware',
  'General Inquiry',
] as const;

function formatTimestamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const SupportView: React.FC<SupportViewProps> = ({
  driverPhone,
  driverName,
  driverEmail,
  onUnreadCountChange,
}) => {
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // New ticket form state
  const [category, setCategory] = useState<string>(CATEGORIES[0]);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  // Selected ticket & follow-up reply
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [followUpText, setFollowUpText] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);

  async function fetchTickets() {
    if (!driverPhone) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`/api/support/tickets?phoneNumber=${encodeURIComponent(driverPhone)}`);
      if (res.ok) {
        const data = await res.json();
        const list: SupportTicket[] = Array.isArray(data?.tickets) ? data.tickets : [];
        setTickets(list);
        onUnreadCountChange?.(list.filter((t) => t.hasUnreadAdminReply).length);
      }
    } catch {
      // ignore transient network errors
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void fetchTickets();
    const timer = window.setInterval(() => {
      void fetchTickets();
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [driverPhone]);

  async function copyValue(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      // fallback ignored
    }
  }

  async function handleSubmitTicket(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    const trimmedSubject = subject.trim();
    const trimmedMessage = message.trim();
    if (trimmedSubject.length < 3) {
      setFormError('Please enter a short subject (at least 3 characters).');
      return;
    }
    if (trimmedMessage.length < 5) {
      setFormError('Please describe your issue so our support team can help.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/support/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phoneNumber: driverPhone,
          driverName,
          driverEmail,
          category,
          subject: trimmedSubject,
          message: trimmedMessage,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ticket) {
        setFormError(data?.error || 'Could not send your support ticket. Please try again.');
        return;
      }
      const created: SupportTicket = data.ticket;
      setTickets((prev) => [created, ...prev]);
      setSelectedTicketId(created.id);
      setSubject('');
      setMessage('');
      setFormSuccess(`Ticket ${created.id} submitted. Our support team will reply right here.`);
    } catch {
      setFormError('Network error sending ticket. You can also email support@wilpowerevhub.com.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSelectTicket(ticket: SupportTicket) {
    setSelectedTicketId((prev) => (prev === ticket.id ? null : ticket.id));
    setFollowUpText('');
    if (ticket.hasUnreadAdminReply) {
      try {
        const res = await fetch(`/api/support/tickets/${encodeURIComponent(ticket.id)}/read`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phoneNumber: driverPhone }),
        });
        if (res.ok) {
          setTickets((prev) => {
            const next = prev.map((t) => (t.id === ticket.id ? { ...t, hasUnreadAdminReply: false } : t));
            onUnreadCountChange?.(next.filter((t) => t.hasUnreadAdminReply).length);
            return next;
          });
        }
      } catch {
        // ignore
      }
    }
  }

  async function handleSendFollowUp(ticketId: string) {
    const clean = followUpText.trim();
    if (!clean || replyBusy) return;
    setReplyBusy(true);
    try {
      const res = await fetch(`/api/support/tickets/${encodeURIComponent(ticketId)}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phoneNumber: driverPhone,
          driverName,
          message: clean,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.ticket) {
        setTickets((prev) => prev.map((t) => (t.id === ticketId ? data.ticket : t)));
        setFollowUpText('');
      }
    } finally {
      setReplyBusy(false);
    }
  }

  return (
    <section className="wp-page">
      <div className="wp-page-header">
        <div>
          <span className="wp-kicker">WILPOWER DRIVER CARE · {LEGAL_ENTITY_NAME}</span>
          <h1>Help & Support.</h1>
          <p>
            Reach our operations team directly by email or submit a support ticket and receive replies right inside the app.
          </p>
        </div>
        <div className="wp-page-header-side">
          <button type="button" className="wp-outline-button" onClick={() => fetchTickets()}>
            <RefreshCw size={15} />
            <span>Refresh tickets</span>
          </button>
        </div>
      </div>

      {/* Contact Us Cards */}
      <div className="wp-support-contact-grid">
        <div className="wp-support-contact-card is-highlight">
          <div className="wp-support-contact-icon">
            <Phone size={18} />
          </div>
          <div className="wp-support-contact-body">
            <span className="wp-kicker">WHATSAPP & CALL HOTLINE</span>
            <a href={`tel:${SUPPORT_PHONE_INTL}`} className="wp-support-link">
              {SUPPORT_PHONE_LOCAL}
            </a>
            <small>Direct driver helpline for urgent charging or payment assistance.</small>
            <div className="wp-support-hotline-actions">
              <a
                href={SUPPORT_WHATSAPP_URL}
                target="_blank"
                rel="noreferrer"
                className="wp-support-action-chip is-whatsapp"
              >
                <MessageCircle size={13} />
                <span>WhatsApp</span>
              </a>
              <a href={`tel:${SUPPORT_PHONE_INTL}`} className="wp-support-action-chip">
                <Phone size={13} />
                <span>Call Now</span>
              </a>
              <button
                type="button"
                className="wp-support-copy-btn"
                onClick={() => copyValue('phone', SUPPORT_PHONE_LOCAL.replace(/\s+/g, ''))}
                title="Copy helpline number"
              >
                {copiedKey === 'phone' ? <Check size={13} /> : <Copy size={13} />}
                <span>{copiedKey === 'phone' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </div>
        </div>

        <div className="wp-support-contact-card">
          <div className="wp-support-contact-icon">
            <Mail size={18} />
          </div>
          <div className="wp-support-contact-body">
            <span className="wp-kicker">DIRECT SUPPORT EMAIL</span>
            <a href={`mailto:${SUPPORT_EMAIL}?subject=Wilpower%20EV%20Support%20Request`} className="wp-support-link">
              {SUPPORT_EMAIL}
            </a>
            <small>Charging sessions, wallet top-ups, and driver account help.</small>
          </div>
          <button
            type="button"
            className="wp-support-copy-btn"
            onClick={() => copyValue('support', SUPPORT_EMAIL)}
            title="Copy support email"
          >
            {copiedKey === 'support' ? <Check size={14} /> : <Copy size={14} />}
            <span>{copiedKey === 'support' ? 'Copied' : 'Copy'}</span>
          </button>
        </div>

        <div className="wp-support-contact-card">
          <div className="wp-support-contact-icon">
            <ShieldCheck size={18} />
          </div>
          <div className="wp-support-contact-body">
            <span className="wp-kicker">CORPORATE & LEGAL DESK</span>
            <a href={`mailto:${LEGAL_CONTACT_EMAIL}?subject=ChargeLink%20GH%20Inquiry`} className="wp-support-link">
              {LEGAL_CONTACT_EMAIL}
            </a>
            <small>{LEGAL_ENTITY_NAME} · Privacy, compliance, and fleet partnerships.</small>
          </div>
          <button
            type="button"
            className="wp-support-copy-btn"
            onClick={() => copyValue('legal', LEGAL_CONTACT_EMAIL)}
            title="Copy legal email"
          >
            {copiedKey === 'legal' ? <Check size={14} /> : <Copy size={14} />}
            <span>{copiedKey === 'legal' ? 'Copied' : 'Copy'}</span>
          </button>
        </div>

        <div className="wp-support-contact-card">
          <div className="wp-support-contact-icon">
            <MapPin size={18} />
          </div>
          <div className="wp-support-contact-body">
            <span className="wp-kicker">STATION OPERATIONS HUB</span>
            <strong>Greenwood Event Center, Kumasi</strong>
            <small>{LEGAL_STATION_HQ}</small>
          </div>
        </div>
      </div>

      {/* Main 2-Column Support Workspace: Send Ticket + Ticket Inbox */}
      <div className="wp-support-grid">
        {/* Send a Support Ticket */}
        <div className="wp-support-panel">
          <div className="wp-support-panel-head">
            <div className="wp-support-panel-title">
              <LifeBuoy size={18} />
              <div>
                <h2>Send a Support Ticket</h2>
                <p>Messages go straight to the Wilpower Operations Admin console.</p>
              </div>
            </div>
          </div>

          <form onSubmit={handleSubmitTicket} className="wp-support-form">
            <div className="wp-support-field">
              <label>Topic</label>
              <div className="wp-support-pills" role="radiogroup" aria-label="Support topic">
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={`wp-support-pill ${category === cat ? 'is-active' : ''}`}
                    onClick={() => setCategory(cat)}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="wp-support-field">
              <label htmlFor="wp-ticket-subject">Subject</label>
              <input
                id="wp-ticket-subject"
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="e.g. Paystack top-up or Station 1 outlet question"
                maxLength={140}
                required
              />
            </div>

            <div className="wp-support-field">
              <label htmlFor="wp-ticket-message">How can we help?</label>
              <textarea
                id="wp-ticket-message"
                rows={4}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Include station name, payment reference, or any details so our admins can resolve this quickly."
                maxLength={2000}
                required
              />
            </div>

            {formError && <div className="wp-support-alert is-error">{formError}</div>}
            {formSuccess && (
              <div className="wp-support-alert is-success">
                <CheckCircle2 size={15} />
                <span>{formSuccess}</span>
              </div>
            )}

            <button type="submit" className="wp-primary-button wp-support-submit" disabled={submitting}>
              <Send size={15} />
              <span>{submitting ? 'Sending Ticket...' : 'Send Support Ticket'}</span>
            </button>
          </form>

          <div className="wp-support-quick-links">
            <a href="/terms" target="_blank" rel="noreferrer">
              <span>Terms of Service</span>
              <ExternalLink size={13} />
            </a>
            <a href="/privacy" target="_blank" rel="noreferrer">
              <span>Privacy Policy</span>
              <ExternalLink size={13} />
            </a>
            <a href="/delete-account" target="_blank" rel="noreferrer">
              <span>Delete Account</span>
              <ExternalLink size={13} />
            </a>
          </div>
        </div>

        {/* My Support Tickets & Admin Replies */}
        <div className="wp-support-panel">
          <div className="wp-support-panel-head">
            <div className="wp-support-panel-title">
              <MessageSquare size={18} />
              <div>
                <h2>My Tickets & Replies</h2>
                <p>{tickets.length === 0 ? 'Your submitted tickets and admin replies appear here.' : `${tickets.length} ticket${tickets.length === 1 ? '' : 's'} on your account.`}</p>
              </div>
            </div>
          </div>

          {loading && tickets.length === 0 ? (
            <div className="wp-support-empty">Loading your support tickets...</div>
          ) : tickets.length === 0 ? (
            <div className="wp-support-empty">
              <MessageSquare size={22} />
              <strong>No support tickets yet</strong>
              <span>Send a ticket on the left whenever you need help from our administrators.</span>
            </div>
          ) : (
            <div className="wp-support-ticket-list">
              {tickets.map((t) => {
                const isExpanded = selectedTicketId === t.id;
                const statusLabel =
                  t.status === 'resolved'
                    ? 'Resolved'
                    : t.status === 'answered'
                    ? 'Admin Replied'
                    : 'Open';
                return (
                  <div
                    key={t.id}
                    className={`wp-support-ticket-card ${isExpanded ? 'is-open' : ''} ${t.hasUnreadAdminReply ? 'is-unread' : ''}`}
                  >
                    <button
                      type="button"
                      className="wp-support-ticket-summary"
                      onClick={() => handleSelectTicket(t)}
                    >
                      <div className="wp-support-ticket-top">
                        <span className="wp-support-ticket-id">
                          {t.hasUnreadAdminReply && <i className="wp-unread-dot" />}
                          {t.id} · {t.category}
                        </span>
                        <span className={`wp-ticket-status is-${t.status}`}>{statusLabel}</span>
                      </div>
                      <strong>{t.subject}</strong>
                      <div className="wp-support-ticket-meta">
                        <span>
                          <Clock size={12} /> {formatTimestamp(t.updatedAt)}
                        </span>
                        <span>{t.messages.length} message{t.messages.length === 1 ? '' : 's'}</span>
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="wp-support-thread">
                        <div className="wp-support-messages">
                          {t.messages.map((m) => (
                            <div key={m.id} className={`wp-support-bubble is-${m.sender}`}>
                              <div className="wp-support-bubble-head">
                                <strong>{m.sender === 'admin' ? `${m.senderName} (Admin)` : 'You'}</strong>
                                <span>{formatTimestamp(m.createdAt)}</span>
                              </div>
                              <p>{m.body}</p>
                            </div>
                          ))}
                        </div>

                        {t.status !== 'resolved' ? (
                          <div className="wp-support-followup">
                            <input
                              type="text"
                              value={followUpText}
                              onChange={(e) => setFollowUpText(e.target.value)}
                              placeholder="Write a follow-up reply..."
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey) {
                                  e.preventDefault();
                                  void handleSendFollowUp(t.id);
                                }
                              }}
                            />
                            <button
                              type="button"
                              className="wp-primary-button"
                              disabled={replyBusy || !followUpText.trim()}
                              onClick={() => handleSendFollowUp(t.id)}
                            >
                              <Send size={14} />
                              <span>{replyBusy ? 'Sending' : 'Reply'}</span>
                            </button>
                          </div>
                        ) : (
                          <div className="wp-support-resolved-note">
                            <CheckCircle2 size={14} />
                            <span>This ticket was marked resolved. Need more help? Reply below to reopen it.</span>
                            <div className="wp-support-followup" style={{ marginTop: 8 }}>
                              <input
                                type="text"
                                value={followUpText}
                                onChange={(e) => setFollowUpText(e.target.value)}
                                placeholder="Reply to reopen ticket..."
                              />
                              <button
                                type="button"
                                className="wp-outline-button"
                                disabled={replyBusy || !followUpText.trim()}
                                onClick={() => handleSendFollowUp(t.id)}
                              >
                                <Send size={14} />
                                <span>Reopen</span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};

export default SupportView;
