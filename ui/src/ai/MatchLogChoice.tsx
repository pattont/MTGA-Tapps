import type { AiReviewEstimate } from '../api';

import { matchPrice } from './aiCost';

export function MatchLogChoice({
  full,
  short,
  onChange,
  updating,
}: {
  full: AiReviewEstimate | null;
  short: boolean;
  onChange: (short: boolean) => void;
  updating: boolean;
}) {
  const available = !!full?.alternative;
  return (
    <div className="so-seg" role="group" aria-label="Match log" aria-busy={updating}>
      {['Full log', 'Shorter log'].map((label, i) => {
        const option = i ? full?.alternative : full;
        const usd = option?.cost.about_usd;
        return (
          <button
            key={label}
            type="button"
            disabled={!available}
            aria-pressed={available && short === !!i}
            onClick={() => onChange(!!i)}
          >
            {label}
            {available && option && (
              <span>
                {option.cost.priced && !full.local && usd != null
                  ? matchPrice(usd)
                  : `≈${option.input_tokens.toLocaleString()} tokens`}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
