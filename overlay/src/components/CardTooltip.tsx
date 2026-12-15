import type { ComponentChildren } from 'preact';

/** Scryfall's image for a card by exact name (the front face of a double-faced card). */
function cardImageUrl(name: string): string {
  return `https://api.scryfall.com/cards/named?exact=${encodeURIComponent(name)}&format=image&version=large`;
}

export function CardTooltip({ name, rowTop, children }: { name: string; rowTop: number; children: ComponentChildren }) {
  return (
    <div class="hover-slot" style={{ '--row-top': `${rowTop}px` }}>
      <div class="hover" role="tooltip">
        <img
          key={name}
          class="card-img"
          src={cardImageUrl(name)}
          alt=""
          draggable={false}
          onError={(event) => (event.currentTarget.style.display = 'none')}
        />
        <b>{name}</b>
        {children}
      </div>
    </div>
  );
}
