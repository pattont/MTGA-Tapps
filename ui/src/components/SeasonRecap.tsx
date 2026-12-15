import { useState } from 'react';
import { fetchDashboardSnapshot } from '../api';
import { recapImage, recapOf } from '../seasonRecap';

export function SeasonRecap({ season }: { season: number }) {
  const [image, setImage] = useState<{ url: string; alt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function prepare() {
    setBusy(true);
    setError('');
    try {
      // Use all matches for this season even when Overview is filtered.
      const card = recapOf(await fetchDashboardSnapshot({ season }));
      if (!card || card.season !== season) {
        setError('No decided matches recorded for this season.');
        return;
      }
      setImage({ url: recapImage(card), alt: `Season ${season} · ${card.record} · ${card.rate} · best win streak ${card.streak} · first ${card.start} · peak ${card.peak} · latest ${card.latest}` });
    } catch {
      setError('Couldn’t prepare the recap. Try again.');
    } finally {
      setBusy(false);
    }
  }
  return <div className="history-tool">
    <button className="deck-export-button" type="button" disabled={busy} onClick={() => image ? setImage(null) : void prepare()}>
      {busy ? 'Preparing…' : image ? 'Close recap' : 'Preview season recap'}
    </button>
    {error && <p role="alert">{error}</p>}
    {image && <>
      <p>All tracked constructed ranked matches for this season, regardless of page filters. Ranks follow recorded snapshots.</p>
      <img src={image.url} alt={image.alt} style={{ display: 'block', width: 'min(100%, 720px)', borderRadius: 10, marginBottom: 12 }} />
      <a className="deck-export-button" href={image.url} download={`tapps-season-${season}.png`}>Save recap PNG</a>
    </>}
  </div>;
}
