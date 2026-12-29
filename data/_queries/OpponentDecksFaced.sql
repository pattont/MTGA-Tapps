-- Match deck_names_games.shown_name_sql. Manual corrections take precedence.
with named as (
  select game_id,
    case when deck_match_source = 'user' and trim(deck_match) <> '' then deck_match end as manual_name,
    case
      when deck_match_source in ('list', 'rule') and trim(deck_match) <> '' then deck_match
      when trim(deck_archetype) <> '' then deck_archetype
      when deck_match_source in ('role', 'makeup') and trim(deck_match) <> '' then deck_match
    end as automatic_name
  from participants
  where role = 'opponent'
)
select
  coalesce(p.deck_name, '(unknown)') as your_deck,
  coalesce(opp.manual_name, r.to_name, opp.automatic_name, '(unknown)') as opponent_deck,
  count(*) as games,
  sum(g.outcome = 'win') as wins,
  sum(g.outcome = 'loss') as losses,
  round(100.0 * sum(g.outcome = 'win') / nullif(sum(g.outcome in ('win', 'loss')), 0), 1) as win_rate
from games g
join participants p on p.game_id = g.id and p.role = 'player'
left join named opp on opp.game_id = g.id
left join deck_name_renames r on r.from_name = opp.automatic_name
group by p.deck_name, opponent_deck
order by games desc, your_deck, opponent_deck;
