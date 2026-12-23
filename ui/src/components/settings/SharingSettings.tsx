import { useState } from 'react';
import { DESTINATIONS, SHARE_LABELS, saveDestination, showsDestination, type Destination } from '../../share/sharePrefs';
import { FeatureSwitch } from '../FeatureSwitch';

const notes: Record<Destination, string> = {
  x: 'Posts, videos and deck pictures',
  youtube: 'Video titles and descriptions',
  bluesky: 'Posts, clips and deck pictures',
  instagram: 'Captions, clips and deck pictures',
  threads: 'Posts, clips and deck pictures',
};

export function SharingSettings() {
  const [enabled, setEnabled] = useState(() => DESTINATIONS.filter(showsDestination));
  const [failed, setFailed] = useState(false);

  function update(id: Destination, show: boolean) {
    try {
      saveDestination(id, show);
      setEnabled(show ? [...enabled, id] : enabled.filter((item) => item !== id));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }

  return (
    <div className="saved-modes">
      <ul className="saved-modes-grid">
        {DESTINATIONS.map((id) => (
          <li key={id} className={enabled.includes(id) ? 'saved-mode saved-mode-on' : 'saved-mode'}
            data-setting={SHARE_LABELS[id]} data-keywords={notes[id]}>
            <span className="saved-mode-text">
              <span className="saved-mode-name">{SHARE_LABELS[id]}</span>
              <span className="saved-mode-note">{notes[id]}</span>
            </span>
            <FeatureSwitch label={`Show ${SHARE_LABELS[id]} in Share`} checked={enabled.includes(id)}
              busy={false} onChange={(on) => update(id, on)} />
          </li>
        ))}
        <li className="saved-mode" data-setting="PDF" data-keywords="report download">
          <span className="saved-mode-text">
            <span className="saved-mode-name">PDF</span>
            <span className="saved-mode-note">Game and deck reports</span>
          </span>
          <strong className="saved-mode-note">Always on</strong>
        </li>
      </ul>
      {failed && <p className="collection-export-fail" role="alert">This browser couldn’t save the change. Check your site storage settings.</p>}
    </div>
  );
}
