import type { GameDetail } from './api';
import { isLandCard } from './gameDeck';

function longestLandRun(flags: boolean[]): number {
  let longest = 0;
  let current = 0;
  flags.forEach((isLand) => {
    current = isLand ? current + 1 : 0;
    longest = Math.max(longest, current);
  });
  return longest;
}

function calculateLowLandDrought(
  flags: Array<boolean | null>,
  openingLands: number,
): { draws: number; lands: number | null } {
  let landsSeen = openingLands;
  let current = 0;
  let longest = 0;
  let landsAtLongest: number | null = null;
  flags.forEach((isLand) => {
    if (isLand === true) {
      landsSeen += 1;
      current = 0;
    } else if (isLand === false && landsSeen <= 2) {
      current += 1;
      if (current > longest) {
        longest = current;
        landsAtLongest = landsSeen;
      }
    } else {
      current = 0;
    }
  });
  return { draws: longest, lands: landsAtLongest };
}

export function gameDraws(detail: GameDetail) {
  const landByPosition = new Map(detail.drawn.map((card) => [card.draw_position, isLandCard(card)]));
  const drawLandFlags = Array.from(
    { length: detail.draw_quality.total_draws },
    (_, index) => landByPosition.get(index + 1) ?? false,
  );
  const knownDrawLandFlags = Array.from(
    { length: detail.draw_quality.total_draws },
    (_, index) => landByPosition.get(index + 1) ?? null,
  );
  const longestLandStreak = detail.draw_quality.longest_land_streak ?? longestLandRun(drawLandFlags);
  const openingLands = detail.draw_quality.opening_lands ?? detail.opening_hand.filter(isLandCard).length;
  const lowLandDroughtFallback = calculateLowLandDrought(knownDrawLandFlags, openingLands);
  const longestLowLandDrought =
    detail.draw_quality.longest_low_land_drought ?? lowLandDroughtFallback.draws;
  const lowLandDroughtLands =
    detail.draw_quality.low_land_drought_lands ?? lowLandDroughtFallback.lands;
  const totalCardsSeen =
    detail.draw_quality.total_cards_seen ?? detail.opening_hand.length + detail.draw_quality.total_draws;
  const landsSeen = detail.draw_quality.lands_seen ?? openingLands + detail.draw_quality.land_draws;
  const landSeenPct =
    detail.draw_quality.land_seen_pct ?? (totalCardsSeen ? (100 * landsSeen) / totalCardsSeen : null);
  const expectedLandRate = detail.draw_quality.expected_land_rate ?? 40;
  // No decklist for this game or any other game of the same deck: the rate is
  // the generic heuristic, so say so in the label.
  const expectedLandRateEstimated = detail.draw_quality.land_rate_source === 'estimate';
  const expectedLandsSeen =
    detail.draw_quality.expected_lands_seen ?? (totalCardsSeen * expectedLandRate) / 100;
  // The server decides flood: a land streak alone is not flood (it is shown
  // as its own Land streak finding unless the land count was also high).
  const isFlood = detail.draw_quality.is_flood;
  const floodReasons = detail.draw_quality.flood_reasons ?? [];
  const streakReasons = detail.draw_quality.streak_reasons ?? [];
  const isLandStreak = Boolean(detail.draw_quality.is_land_streak);
  const isScrew = Boolean(detail.draw_quality.is_screw) || longestLowLandDrought >= 3;
  const fallbackScrewReasons =
    longestLowLandDrought >= 3 && lowLandDroughtLands !== null
      ? [
          `${longestLowLandDrought} consecutive nonland draws while stuck on ${lowLandDroughtLands} ${
            lowLandDroughtLands === 1 ? 'land' : 'lands'
          }`,
        ]
      : [];
  const screwReasons =
    detail.draw_quality.screw_reasons && detail.draw_quality.screw_reasons.length > 0
      ? detail.draw_quality.screw_reasons
      : fallbackScrewReasons;
  const drawStatus =
    detail.draw_quality.total_draws === 0
      ? 'No Draws'
      : isFlood
        ? 'Flood'
        : isScrew
          ? 'Mana Screw'
          : isLandStreak
            ? 'Land streak'
            : 'Normal';
  return {
    drawStatus, totalCardsSeen, openingLands, landsSeen, landSeenPct, longestLandStreak,
    expectedLandRate, expectedLandRateEstimated, expectedLandsSeen,
    isFlood, floodReasons, isScrew, screwReasons, isLandStreak, streakReasons,
  };
}
