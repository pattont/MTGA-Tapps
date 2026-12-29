import { metaRate, pct, recordText, type RecordCount } from '../personalMeta';

export function Rate({ record, minimum }: { record: RecordCount; minimum: number }) {
  const rate = metaRate(record);
  if (rate === null) return <>—</>;
  if (record.wins + record.losses >= minimum) return <>{pct(rate)}</>;
  return <span className="meta-muted" title="Small sample">({pct(rate)})</span>;
}

export function Result({ record, minimum }: { record: RecordCount; minimum: number }) {
  return (
    <>
      <strong><Rate record={record} minimum={minimum} /></strong>
      {record.games > 0 && <small className="meta-secondary">{recordText(record)}</small>}
    </>
  );
}
