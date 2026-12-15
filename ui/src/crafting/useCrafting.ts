import { useState } from 'react';
import { collection, withFacts } from './estimate';

export function useCrafting() {
  const [snapshot, setSnapshot] = useState<ReturnType<typeof withFacts> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function load(file: File) {
    setBusy(true);
    setError('');
    setSnapshot(null);
    try {
      if (file.size > 32 * 1024 * 1024) throw new Error();
      const cards = collection(await file.text());
      const response = await fetch('/api/collection/crafting');
      if (!response.ok) throw new Error();
      setSnapshot(withFacts(cards, await response.json()));
    } catch {
      setError('Couldn’t read the collection. Choose a Tapps JSON export under 32 MB and check the tracker connection.');
    } finally {
      setBusy(false);
    }
  }
  return { snapshot, busy, error, load, clear: () => setSnapshot(null) };
}

