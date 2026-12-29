import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { copyPlainText } from '../copyText';

export function CopyDeckButton({ text, label, title }: { text: string | null; label: string; title: string }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'error'>('idle');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copy() {
    if (!text) return;
    window.clearTimeout(timer.current);
    try {
      await copyPlainText(text);
      setStatus('copied');
      timer.current = window.setTimeout(() => setStatus('idle'), 1800);
    } catch {
      setStatus('error');
    }
  }

  return (
    <button
      className="deck-export-button deck-arena-copy-button"
      disabled={!text}
      onClick={() => void copy()}
      title={title}
      type="button"
      aria-live="polite"
    >
      {status === 'copied' ? <Check aria-hidden /> : <Copy aria-hidden />}
      {status === 'copied' ? 'Copied' : status === 'error' ? 'Copy Failed' : label}
    </button>
  );
}
