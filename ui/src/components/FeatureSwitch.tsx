import { useId, type ReactNode } from 'react';

/** On/off switch beside a feature card's title; it saves as soon as it flips. */
export function FeatureSwitch({
  label,
  checked,
  busy,
  onChange,
  text,
  labelledBy,
}: {
  label: string;
  checked: boolean;
  busy: boolean;
  onChange: (next: boolean) => void;
  /** Shown beside the track instead of "On" / "Off" (the switch's own name, for a row of switches). */
  text?: ReactNode;
  /**
   * The id of the visible title the switch belongs to: its accessible name is
   * then that title and the switch's own text ("Hide opponent's name On"), so
   * the name contains everything the switch shows. Without it the name is `label`.
   */
  labelledBy?: string;
}) {
  const stateId = `switch-state-${useId().replace(/:/gu, '')}`;
  return (
    <button
      aria-checked={checked}
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy ? `${labelledBy} ${stateId}` : undefined}
      className="settings-switch"
      disabled={busy}
      role="switch"
      type="button"
      onClick={() => onChange(!checked)}
    >
      <span aria-hidden="true" className="settings-switch-track">
        <span className="settings-switch-thumb" />
      </span>
      <span id={stateId}>{text ?? (checked ? 'On' : 'Off')}</span>
    </button>
  );
}
