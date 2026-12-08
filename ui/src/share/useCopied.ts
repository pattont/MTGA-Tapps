import { useEffect, useRef, useState } from 'react';

/** Which copy button last copied ("Copied" for a moment), and the copy itself with a select-and-copy fallback. */
export function useCopied(): [string | null, (key: string, text: string, field?: HTMLInputElement | HTMLTextAreaElement | null) => void] {
  const [copied, setCopied] = useState<string | null>(null);
  const timer = useRef<number | null>(null);
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);
  const copy = (key: string, text: string, field?: HTMLInputElement | HTMLTextAreaElement | null) => {
    const done = () => {
      setCopied(key);
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(null), 1600);
    };
    const fallback = () => {
      if (!field) return;
      field.select();
      try {
        if (document.execCommand('copy')) done();
      } catch {
        // Nothing more to try: the text is selected for a manual copy.
      }
    };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
  };
  return [copied, copy];
}
