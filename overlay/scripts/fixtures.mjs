// Fixture payloads and the little static server shared by the overlay's
// picture scripts (screenshots.mjs, chooser-pictures.mjs).
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff': 'font/woff', '.txt': 'text/plain' };

/** Serve the built page (overlay/dist) on a local port; resolves to the server. */
export async function serveDist(port) {
  const server = createServer((req, res) => {
    const path = req.url.split('?')[0];
    let p = join(dist, path === '/' ? 'index.html' : path);
    if (!existsSync(p)) p = join(dist, 'index.html');
    res.writeHead(200, { 'content-type': types[extname(p)] ?? 'application/octet-stream' });
    res.end(readFileSync(p));
  });
  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  return server;
}

// Fixtures: build the same states the vitest fixtures use, in plain JS.
const card = (name, type, cost, total, left, lib) => {
  const mv = cost ? (cost.match(/\{([^}]+)\}/g) ?? []).reduce((s, x) => s + (/^\{\d+\}$/.test(x) ? Number(x.slice(1, -1)) : 1), 0) : 0;
  const odds = (n) => (left <= 0 || lib <= 0 ? 0 : Math.round((1 - [...Array(Math.min(n, lib))].reduce((r, _, i) => (r * (lib - left - i)) / (lib - i), 1)) * 1000) / 10);
  return { name, type_category: type, mana_cost: cost, mana_value: mv, total, left, land: type === 'Land', basic: ['Plains','Island','Swamp','Mountain','Forest'].includes(name), odds: { 1: odds(1), 2: odds(2), 3: odds(3) } };
};
const lib = 41;
const cards = [
  card('Monastery Swiftspear','Creature','{R}',4,2,lib), card('Heartfire Hero','Creature','{R}',4,3,lib), card('Emberheart Challenger','Creature','{1}{R}',4,4,lib),
  card('Slickshot Show-Off','Creature','{1}{R}',4,3,lib), card('Screaming Nemesis','Creature','{2}{R}',3,2,lib), card('Lightning Strike','Instant','{1}{R}',4,3,lib),
  card('Monstrous Rage','Instant','{R}',4,4,lib), card('Shock','Instant','{R}',4,0,lib), card('Torch the Tower','Instant','{R}',2,2,lib), card('Witchstalker Frenzy','Instant','{2}{R}',2,2,lib),
  card('Burst Lightning','Instant','{R}',3,3,lib), card('Kumano Faces Kakkazan','Enchantment','{R}',2,2,lib), card('Mountain','Land',null,16,8,lib), card('Rockface Village','Land',null,4,3,lib),
];
const sideboard = [
  { name: 'Obliterating Bolt', type_category: 'Sorcery', mana_cost: '{1}{R}', mana_value: 2, count: 3, land: false },
  { name: "Urabrask's Forge", type_category: 'Artifact', mana_cost: '{2}{R}', mana_value: 3, count: 2, land: false },
  { name: 'Torch the Tower', type_category: 'Instant', mana_cost: '{R}', mana_value: 1, count: 2, land: false },
];
const inGame = { game_active:true, opponent_zones:{library:48,size:60,hand:4,graveyard:3,graveyard_mv:5}, mid_game_attach:false, deck_name:'Mono-Red Aggro', format_label:'Standard Best-of-1 (Ranked)', match_type:'Ladder', opponent_name:'sansastark', turn_number:5, on_play:true, player_commanders:[], opponent_commanders:[], deck_size:60, library_size:lib, unaccounted:0, lands_left:11, lands_total:20, land_odds:{1:26.8,2:47.3,3:62.1}, cards, sideboard, updated_at:'x' };
const blib = 84;
const bnames = ['Sol Ring','Arcane Signet','Swords to Plowshares','Counterspell','Teferi, Hero of Dominaria','Wrath of God','Mulldrifter','Path to Exile','Esper Sentinel','Thalia, Guardian of Thraben','Consecrated Sphinx','Dovin\'s Veto'];
const bcards = bnames.map((n,i)=>card(n, i%2?'Instant':'Creature', i%3?'{1}{W}':'{U}{U}', 1, i<3?0:1, blib));
bcards.push(card('Plains','Land',null,18,15,blib), card('Island','Land',null,16,14,blib), card('Hallowed Fountain','Land',null,1,1,blib));
const brawl = { ...inGame, deck_name:'Azorius Control', format_label:'Historic Brawl', opponent_name:'Zephyr', on_play:false, player_commanders:['Teferi, Time Raveler'], deck_size:100, library_size:blib, lands_left:30, lands_total:35, cards:bcards };
const today = { games:8, wins:6, losses:2, draws:0, win_rate:75, play:{wins:4,losses:1}, draw:{wins:2,losses:1}, rank:{rank_class:'Diamond',rank_level:2,rank_step:3,rank_steps:6,mythic_percentile:null,mythic_rank:null}, deck:{wins:3,losses:1} };
// The flood meter's numbers (live_status.draw_quality): 7 lands in 12 cards from 60 with 22, flooding.
const drawQuality = { lands_seen:7, total_cards_seen:12, expected_lands_seen:4.4, expected_land_rate:36.7, deck_size:60, deck_lands:22, is_flood:true, is_screw:false, is_land_streak:false };
// The opponent panel's block (live_api._overlay_opponent).
const seen = [
  { name:'Swamp', type:'Land', mana_cost:null, mana_value:0, count:2 }, { name:'Bloodtithe Harvester', type:'Creature', mana_cost:'{B}{R}', mana_value:2, count:1 },
  { name:'Blood Crypt', type:'Land', mana_cost:null, mana_value:0, count:1 }, { name:'Go for the Throat', type:'Instant', mana_cost:'{1}{B}', mana_value:2, count:2 },
  { name:'Fable of the Mirror-Breaker // Reflection of Kiki-Jiki', type:'Enchantment', mana_cost:'{2}{R}', mana_value:3, count:1 },
  { name:'Mountain', type:'Land', mana_cost:null, mana_value:0, count:1 }, { name:'Cut Down', type:'Instant', mana_cost:'{B}', mana_value:1, count:1 },
  { name:'Sheoldred, the Apocalypse', type:'Creature', mana_cost:'{2}{B}{B}', mana_value:4, count:1 }, { name:'Duress', type:'Sorcery', mana_cost:'{B}', mana_value:1, count:1 },
];
const opponent = { colors:'BR', lands:4, deck:{ label:'Rakdos Midrange', source:'history', matched_cards:3 }, record:{ wins:3, losses:1 }, seen };
const opponentColors = { colors:'WU', lands:2, deck:{ label:'Azorius', source:'colors', matched_cards:null }, record:{ wins:5, losses:7 }, seen:[{ name:'Plains', type:'Land', mana_cost:null, mana_value:0, count:1 }, { name:'Island', type:'Land', mana_cost:null, mana_value:0, count:1 }, { name:'Get Lost', type:'Instant', mana_cost:'{1}{W}{W}', mana_value:3, count:1 }] };
const opponentEmpty = { colors:'', lands:0, deck:{ label:null, source:'none', matched_cards:null }, record:null, seen:[] };
const opponentBrawl = { colors:'WUBRG', lands:3, deck:{ label:'Kenrith, the Returned King', source:'commander', matched_cards:null }, record:{ wins:12, losses:10 }, seen:[{ name:'Arcane Signet', type:'Artifact', mana_cost:'{2}', mana_value:2, count:1 }, { name:'Command Tower', type:'Land', mana_cost:null, mana_value:0, count:1 }] };
// Between game 1 and game 2 of a Bo3 (live_api._overlay_sideboard_plan): the saved plan, and with none the last match.
const plan = { source:'plan', deck:'Mono-Red Aggro', opponent:'Azorius Control', group:'Azorius Control', next_game:2, games:[{number:1,outcome:'win'}], chooser:'them',
  cards_in:[{name:'Obliterating Bolt',quantity:2,mana_cost:'{1}{R}'},{name:"Urabrask's Forge",quantity:1,mana_cost:'{2}{R}'}], cards_out:[{name:'Monastery Swiftspear',quantity:2,mana_cost:'{R}'},{name:'Lightning Strike',quantity:1,mana_cost:'{1}{R}'}],
  note:'Forge comes in on the draw only. Keep Strike for their flyers.', total:60, match_date:null, match_record:null };
const planLast = { ...plan, source:'last_match', next_game:3, games:[{number:1,outcome:'win'},{number:2,outcome:'loss'}], chooser:'you', note:null, total:null, match_date:'2026-11-08T20:00:00', match_record:{wins:1,losses:1} };
export const payloads = {
  game: { live_bookmark:{game_id:'fixture-game',turn:5}, tracker:{state:'live',updated_at:'x',session_id:'s'}, state: inGame, head_to_head:{wins:1,losses:2}, today, opponent, draw_quality: drawQuality },
  screw: { tracker:{state:'live',updated_at:'x',session_id:'s'}, state: inGame, head_to_head:{wins:1,losses:2}, today, draw_quality: { ...drawQuality, lands_seen:1, is_flood:false, is_screw:true } },
  oppColors: { tracker:{state:'live',updated_at:'x',session_id:'s'}, state: inGame, head_to_head:null, opponent: opponentColors },
  oppEmpty: { tracker:{state:'live',updated_at:'x',session_id:'s'}, state: { ...inGame, turn_number:1 }, head_to_head:null, opponent: opponentEmpty },
  oppBrawl: { tracker:{state:'live',updated_at:'x',session_id:'s'}, state: brawl, head_to_head:{wins:2,losses:0}, opponent: opponentBrawl },
  brawl: { tracker:{state:'live',updated_at:'x',session_id:'s'}, state: brawl, head_to_head:null },
  final: { tracker:{state:'live',updated_at:'x',session_id:'s'}, state: { ...inGame, game_active:false, game_over:true }, head_to_head:{wins:2,losses:2} },
  // Half the library milled in a message Arena only summarized: 24 cards gone unnamed.
  unseen: { tracker:{state:'live',updated_at:'x',session_id:'s'}, state: { ...inGame, turn_number:11, library_size:21, unseen:24, draw_pool:45 }, head_to_head:{wins:1,losses:2} },
  // The summary has been logged and the library not listed since.
  gap: { tracker:{state:'live',updated_at:'x',session_id:'s'}, state: { ...inGame, turn_number:10, log_gap:true }, head_to_head:{wins:1,losses:2} },
  plan: { tracker:{state:'idle',updated_at:'x',session_id:'s'}, state: { ...inGame, game_active:false, game_over:true }, head_to_head:{wins:2,losses:2}, today, sideboard_plan: plan },
  planAi: { sideboard_plan: { ...plan, note:'Suggested by AI, 11/8/26. The sample is small. Keep burn for the last few points. On the play, pressure them early; on the draw, hold a threat back. Watch for: Temporary Lockdown; Get Lost; Sunfall.' } },
  planLast: { tracker:{state:'idle',updated_at:'x',session_id:'s'}, state: { ...inGame, game_active:false, deck_name:null, cards:[], library_size:0, deck_size:0 }, head_to_head:null, today, sideboard_plan: planLast },
  idle: { tracker:{state:'idle',updated_at:null,session_id:'s'}, state: { ...inGame, game_active:false, deck_name:null, cards:[], library_size:0, deck_size:0 }, head_to_head:null, today },
  // The bar: a long opponent deck name, a Mythic rank and a short library; and a day with no result yet.
  barLong: { tracker:{state:'live',updated_at:'x',session_id:'s'}, state: { ...brawl, library_size: 12, turn_number: 14 }, head_to_head:null, today: { ...today, wins:11, losses:10, rank:{rank_class:'Mythic',rank_level:0,rank_step:0,rank_steps:0,mythic_percentile:94,mythic_rank:null} }, opponent: { ...opponentBrawl, deck:{ label:'Fable of the Mirror-Breaker Reanimator Control', source:'history', matched_cards:5 } }, draw_quality: { ...drawQuality, lands_seen:1, is_flood:false, is_screw:true } },
  barBare: { tracker:{state:'idle',updated_at:null,session_id:'s'}, state: { ...inGame, game_active:false, deck_name:null, cards:[], library_size:0, deck_size:0 }, head_to_head:null, today: null },
};

// A stand-in for Scryfall's card image (488x680) so hover shots need no network.
export const cardSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 488 680"><rect width="488" height="680" rx="22" fill="#265634"/><rect x="18" y="18" width="452" height="644" rx="14" fill="none" stroke="#c8be96" stroke-width="6"/><rect x="40" y="90" width="408" height="310" fill="#467850"/><text x="48" y="60" font-family="sans-serif" font-size="26" fill="#f0e6c8">Card image</text><text x="48" y="440" font-family="sans-serif" font-size="20" fill="#f0e6c8">Instant</text></svg>`;
