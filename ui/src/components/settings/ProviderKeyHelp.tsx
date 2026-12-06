/**
 * "How to get a key": the steps to an API key at one hosted provider, and how
 * the key is paid for (apart from the provider's chat subscription). Opened
 * from the pill beside Settings → AI's Provider box. The words live in
 * `ai/providerHelp.ts`.
 *
 * Rendered into document.body, as LocalModelNotice is: the Settings groups are
 * size containers, which would make them the containing block of the overlay.
 */

import { createPortal } from 'react-dom';
import { CHECKED, type HelpLink, type ProviderHelp } from '../../ai/providerHelp';

function Outside({ link }: { link: HelpLink }) {
  return (
    <a href={link.url} rel="noreferrer" target="_blank">
      {link.label} ↗
    </a>
  );
}

export function ProviderKeyHelp({ help, onClose }: { help: ProviderHelp; onClose: () => void }) {
  return createPortal(
    <div
      className="modal-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        aria-labelledby="provider-key-help-title"
        aria-modal="true"
        className="modal provider-help-modal"
        role="dialog"
        onKeyDown={(event) => {
          if (event.key === 'Escape') onClose();
        }}
      >
        <h3 id="provider-key-help-title">Getting an API key from {help.name}</h3>
        <ol className="provider-help-steps">
          {help.steps.map((step) => (
            <li key={step.lead}>
              <strong>{step.lead}</strong> {step.text}
              {step.link ? (
                <>
                  {' '}
                  <Outside link={step.link} />
                </>
              ) : null}
            </li>
          ))}
        </ol>
        <div className="provider-help-billing">
          <h4>It has its own bill, apart from a {help.plan} subscription</h4>
          <p>{help.billing}</p>
          <p>{help.subscription}</p>
          {help.free ? <p>{help.free}</p> : null}
          <p className="provider-help-fine">
            Plans change (this was checked in {CHECKED}): <Outside link={help.subscriptionLink} />
          </p>
        </div>
        <p>
          What Tapps Tracker sends is small. The table under the model shows what a typical game review costs, and each
          request shows its size and cost before you send it.
        </p>
        <div className="modal-actions">
          <button autoFocus className="modal-cancel" type="button" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
