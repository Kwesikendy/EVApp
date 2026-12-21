import React, { useState } from 'react';
import { Check, ExternalLink, FileText, ShieldCheck, X } from 'lucide-react';
import {
  LEGAL_ENTITY_NAME,
  LEGAL_LAST_UPDATED,
  LEGAL_SUPPORT_EMAIL,
  LEGAL_SUPPORT_PHONE,
  PRIVACY_POLICY,
  TERMS_OF_SERVICE,
} from '../legalData';

export type LegalTab = 'terms' | 'privacy';

interface LegalAgreementModalProps {
  open: boolean;
  initialTab?: LegalTab;
  contextLabel?: string;
  acceptLabel?: string;
  onAccept: () => void;
  onClose: () => void;
}

export const LEGAL_CONSENT_STORAGE_KEY = 'wilpower_legal_accepted_v5';

export function hasAcceptedLatestLegal(): boolean {
  try {
    return Boolean(localStorage.getItem(LEGAL_CONSENT_STORAGE_KEY));
  } catch {
    return false;
  }
}

export function saveLegalAcceptance(): void {
  try {
    localStorage.setItem(LEGAL_CONSENT_STORAGE_KEY, new Date().toISOString());
  } catch {
    // ignore storage errors
  }
}

export const LegalAgreementModal: React.FC<LegalAgreementModalProps> = ({
  open,
  initialTab = 'terms',
  contextLabel = 'Please review and accept the Wilpower Terms & Conditions and Privacy Policy before continuing.',
  acceptLabel = 'I Have Read & Accept',
  onAccept,
  onClose,
}) => {
  const [tab, setTab] = useState<LegalTab>(initialTab);

  React.useEffect(() => {
    if (open) {
      setTab(initialTab);
    }
  }, [open, initialTab]);

  if (!open) return null;

  const sections = tab === 'terms' ? TERMS_OF_SERVICE : PRIVACY_POLICY;

  return (
    <div className="wp-modal-scrim wp-legal-modal-scrim" role="dialog" aria-modal="true" aria-label="Wilpower Terms and Privacy Policy">
      <div className="wp-modal wp-legal-modal">
        <div className="wp-modal-heading">
          <div>
            <span className="wp-kicker">{LEGAL_ENTITY_NAME.toUpperCase()} · {LEGAL_LAST_UPDATED}</span>
            <h2>Terms &amp; Privacy Agreement</h2>
          </div>
          <button type="button" className="wp-icon-button" onClick={onClose} aria-label="Close legal agreement">
            <X size={16} />
          </button>
        </div>

        <p className="wp-legal-modal-intro">{contextLabel}</p>

        <div className="wp-legal-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'terms'}
            className={`wp-legal-tab ${tab === 'terms' ? 'is-active' : ''}`}
            onClick={() => setTab('terms')}
          >
            <FileText size={15} />
            <span>Terms &amp; Conditions</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'privacy'}
            className={`wp-legal-tab ${tab === 'privacy' ? 'is-active' : ''}`}
            onClick={() => setTab('privacy')}
          >
            <ShieldCheck size={15} />
            <span>Privacy Policy</span>
          </button>
        </div>

        <div className="wp-legal-scroll">
          {sections.map((section) => (
            <article key={section.id} className="wp-legal-section">
              <div className="wp-legal-section-head">
                <h3>{section.title}</h3>
                {section.badge && <span className="wp-legal-badge">{section.badge}</span>}
              </div>
              {section.content.map((paragraph, idx) => (
                <p key={idx}>{paragraph}</p>
              ))}
            </article>
          ))}

          <div className="wp-legal-footer-info">
            <span>Support: {LEGAL_SUPPORT_EMAIL} · {LEGAL_SUPPORT_PHONE}</span>
            <div>
              <a href="/terms" target="_blank" rel="noreferrer">
                Full Terms <ExternalLink size={12} />
              </a>
              <a href="/privacy" target="_blank" rel="noreferrer">
                Full Privacy <ExternalLink size={12} />
              </a>
              <a href="/delete-account" target="_blank" rel="noreferrer">
                Deletion Policy <ExternalLink size={12} />
              </a>
            </div>
          </div>
        </div>

        <div className="wp-legal-modal-actions">
          <button type="button" className="wp-outline-button" onClick={onClose}>
            Decline
          </button>
          <button
            type="button"
            className="wp-primary-button"
            style={{ flex: 1, justifyContent: 'center' }}
            onClick={() => {
              saveLegalAcceptance();
              onAccept();
            }}
          >
            <Check size={16} />
            <span>{acceptLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export default LegalAgreementModal;
