/**
 * "How to get a key": the steps to an API key at each hosted provider, and how
 * the key is paid for (apart from the provider's chat subscription), one tab a
 * provider. Opened from the pill beside Settings → AI's Provider box, on the
 * provider picked there. The words live in `ai/providerHelp.ts`.
 *
 * Every panel is laid out in the same grid cell and only the chosen one shows,
 * so the dialog is as tall as its longest provider and never changes size
 * between tabs.
 *
 * Rendered into document.body, as LocalModelNotice is: the Settings groups are
 * size containers, which would make them the containing block of the overlay.
 */

import { useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { CHECKED, providerHelp, type HelpLink } from '../../ai/providerHelp';

export interface HelpTab {
  /** The provider's key. */
  key: string;
  /** Its name in the Provider list: "OpenAI (ChatGPT)". */
  label: string;
}

/** A link out, its arrow kept on the line of its last word. */
function Outside({ link }: { link: HelpLink }) {
  return (
    <a href={link.url} rel="noreferrer" target="_blank">
      {link.label}
      {' ↗'}
    </a>
  );
}

export function ProviderKeyHelp({
  tabs,
  initial,
  onClose,
}: {
  /** The hosted providers, in the Provider list's order. */
  tabs: HelpTab[];
  /** The provider picked in the form: its tab opens. */
  initial: string;
  onClose: () => void;
}) {
  const shown = tabs.filter((tab) => providerHelp(tab.key));
  const [chosen, setChosen] = useState(() => (shown.some((tab) => tab.key === initial) ? initial : shown[0]?.key));
  const buttons = useRef<Record<string, HTMLButtonElement | null>>({});
  if (shown.length === 0) return null;

  function onTabKey(event: KeyboardEvent<HTMLDivElement>) {
    const index = shown.findIndex((tab) => tab.key === chosen);
    const next =
      event.key === 'ArrowRight'
        ? shown[(index + 1) % shown.length]
        : event.key === 'ArrowLeft'
          ? shown[(index + shown.length - 1) % shown.length]
          : event.key === 'Home'
            ? shown[0]
            : event.key === 'End'
              ? shown[shown.length - 1]
              : null;
    if (!next) return;
    event.preventDefault();
    setChosen(next.key);
    buttons.current[next.key]?.focus();
  }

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
        <h3 id="provider-key-help-title">How to get an API key</h3>
        <div aria-label="Provider" className="provider-help-tabs" role="tablist" onKeyDown={onTabKey}>
          {shown.map((tab) => (
            <button
              key={tab.key}
              ref={(node) => {
                buttons.current[tab.key] = node;
              }}
              aria-controls={`provider-help-panel-${tab.key}`}
              aria-selected={tab.key === chosen}
              autoFocus={tab.key === chosen}
              className="provider-help-tab"
              id={`provider-help-tab-${tab.key}`}
              role="tab"
              tabIndex={tab.key === chosen ? 0 : -1}
              type="button"
              onClick={() => setChosen(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="provider-help-panels">
          {shown.map((tab) => {
            const help = providerHelp(tab.key);
            if (!help) return null;
            const off = tab.key !== chosen;
            return (
              <section
                key={tab.key}
                aria-hidden={off || undefined}
                aria-labelledby={`provider-help-tab-${tab.key}`}
                className={off ? 'provider-help-panel provider-help-panel-off' : 'provider-help-panel'}
                id={`provider-help-panel-${tab.key}`}
                inert={off}
                role="tabpanel"
              >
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
                  <dl className="provider-help-plans">
                    <div className="provider-help-plan provider-help-plan-in">
                      <dt>{help.included.label}</dt>
                      <dd>
                        <strong>{help.included.plans}.</strong> {help.included.note}
                      </dd>
                    </div>
                    <div className="provider-help-plan">
                      <dt>No API use included</dt>
                      <dd>
                        <strong>{help.notIncluded}.</strong> You pay for what you use.
                      </dd>
                    </div>
                    <div className="provider-help-plan">
                      <dt>Free tier</dt>
                      <dd>
                        <strong>{help.freeTier.has ? 'Yes.' : 'None.'}</strong> {help.freeTier.note}
                      </dd>
                    </div>
                  </dl>
                  <p className="provider-help-fine">
                    Plans change (checked in {CHECKED}): <Outside link={help.subscriptionLink} />
                  </p>
                </div>
              </section>
            );
          })}
        </div>
        <p>
          What Tapps Tracker sends is small. The table under the model shows what a typical game review costs, and each
          request shows its size and cost before you send it.
        </p>
        <div className="modal-actions">
          <button className="modal-cancel" type="button" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
