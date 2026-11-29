import { LOW_SAMPLE, type Rate } from '../matchups';

/** A win rate as a whole percentage; faint and in brackets under LOW_SAMPLE decided games. */
export function RateCell({ rate }: { rate: Rate }) {
  if (rate.rate === null) {
    return <>—</>;
  }
  const text = `${Math.round(rate.rate)}%`;
  if (rate.wins + rate.losses < LOW_SAMPLE) {
    return (
      <span className="low-sample" title={`Fewer than ${LOW_SAMPLE} games`}>
        ({text})
      </span>
    );
  }
  return <>{text}</>;
}
