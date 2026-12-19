import { useEffect, useState } from 'react';
import { ArrowUpRight, Bug, Check, Copy, Mail, MessageSquareText, ShieldCheck, Star } from 'lucide-react';
import { PRODUCT_NAME } from '../branding';
import { copyPlainText } from '../copyText';
import { displayVersion } from '../updateStatus';
import { DeckModal } from './DeckModal';
import './feedback.css';

const EMAIL = 'feedback@tappstracker.com';
const REPOSITORY = 'https://github.com/pattont/MTGA-Tapps';
type Build = { version: string; platform?: string };

function reportDetails(page: string, build: Build | null) {
  const os = build?.platform === 'darwin' ? 'macOS' : build?.platform === 'win32' ? 'Windows'
    : build?.platform === 'linux' ? 'Linux' : '';
  const version = displayVersion(build?.version);
  const body = [
    '<!-- This issue is public. Leave out player names, logs, backups and API keys. -->',
    '### What happened?', '', '',
    '### What did you expect?', '', '',
    '### Steps to reproduce', '1. ', '', '',
    '### Environment',
    `- ${PRODUCT_NAME} ${version}`,
    `- Operating system: ${os}`,
    `- Page: ${page}`,
  ].join('\n');
  const issue = new URL(`${REPOSITORY}/issues/new`);
  issue.searchParams.set('body', body);
  return {
    issue: issue.href,
    included: [version, os, page].filter(Boolean).join(' · '),
    email: `mailto:${EMAIL}?subject=${encodeURIComponent(`${PRODUCT_NAME} Feedback – ${page}`)}`,
  };
}

function CopyAddress() {
  const [status, setStatus] = useState<'ready' | 'copied' | 'failed'>('ready');
  useEffect(() => {
    if (status !== 'copied') return;
    const timer = window.setTimeout(() => setStatus('ready'), 2000);
    return () => window.clearTimeout(timer);
  }, [status]);

  return (
    <div className="feedback-address">
      <span>{EMAIL}</span>
      <button type="button" aria-label="Copy email address" onClick={async () => {
        try {
          await copyPlainText(EMAIL);
          setStatus('copied');
        } catch {
          setStatus('failed');
        }
      }}>
        {status === 'copied' ? <Check size={14} /> : <Copy size={14} />}
        <span aria-live="polite">{status === 'copied' ? 'Copied' : 'Copy'}</span>
      </button>
      {status === 'failed' && <span role="status">Select the address and copy it manually.</span>}
    </div>
  );
}

export function FeedbackButton({ pageName, build }: { pageName: string; build: Build | null }) {
  const [opener, setOpener] = useState<HTMLElement | 'menu' | null>(() =>
    new URLSearchParams(window.location.search).get('feedback') === '1' ? 'menu' : null);
  useEffect(() => {
    if (opener !== 'menu') return;
    // A reload of the dashboard should not repeat the tray command.
    const url = new URL(window.location.href);
    url.searchParams.delete('feedback');
    window.history.replaceState(window.history.state, '', url);
  }, [opener]);

  const links = opener && reportDetails(opener === 'menu' ? 'Desktop menu' : pageName, build);
  return (
    // Keep page shortcuts (including Replay's Space and Escape) out of the dialog.
    <div className="feedback-launcher" onKeyDown={(e) => e.stopPropagation()} onKeyUp={(e) => e.stopPropagation()}>
      <button type="button" className="topbar-icon-link" title="Send feedback" aria-label="Feedback"
        aria-haspopup="dialog" onClick={(event) => setOpener(event.currentTarget)}>
        <MessageSquareText aria-hidden="true" />
      </button>
      {links && (
        <DeckModal className="feedback-dialog" title="Send feedback" busy={false}
          onClose={() => setOpener(null)} returnFocus={opener === 'menu' ? null : opener}>
          <div className="feedback-options">
            <div className="feedback-option feedback-bug">
              <span className="feedback-icon"><Bug aria-hidden="true" /></span>
              <div>
                <a href={links.issue} target="_blank" rel="noreferrer" aria-describedby="feedback-public feedback-draft">
                  Report a bug on GitHub <ArrowUpRight aria-hidden="true" size={19} />
                </a>
                <p id="feedback-public">Open a public issue for a crash or tracking error.</p>
                <div className="feedback-details" id="feedback-draft">In draft · {links.included}</div>
              </div>
            </div>
            <div className="feedback-option">
              <span className="feedback-icon"><Mail aria-hidden="true" /></span>
              <div>
                <a href={links.email} aria-describedby="feedback-private">
                  Email feedback <ArrowUpRight aria-hidden="true" size={19} />
                </a>
                <p id="feedback-private">Send questions, feature requests or private feedback.</p>
                <CopyAddress />
              </div>
            </div>
            <p className="feedback-privacy">
              <ShieldCheck aria-hidden="true" size={17} />
              Review the draft before sending. No logs or game data are attached.
            </p>
            <div className="feedback-star">
              <div>
                <strong>Enjoying Tapps Tracker?</strong>
                <p>A star helps other players find it.</p>
              </div>
              <a href={REPOSITORY} target="_blank" rel="noreferrer">
                <Star size={17} aria-hidden="true" /> Star on GitHub
                <ArrowUpRight size={15} aria-hidden="true" />
              </a>
            </div>
          </div>
        </DeckModal>
      )}
    </div>
  );
}
