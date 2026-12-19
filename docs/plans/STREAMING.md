# Streaming follow-ups

The [Stream Kit](../../README.md#stream-kit-obs-widgets) ships with twelve
widgets. The dashboard serves them locally without a separate account.
Keep all streaming work off the tracking thread.

## Validate in OBS on macOS and Windows

- Check scaling, transparency, credits, and the links copied from Settings.
  Compare widget odds, card counts and sideboarding with the in-game overlay.
- Play a Best-of-3 and check score, result, previous opponent games and
  between-game visibility. Check ranked progress, the land meter and the
  local-midnight reset of today's games and record.
- Reload Spotlight mid-game and verify it waits for new plays. Check both
  players' casts, split cards and rebalanced names.

## Two-PC streaming

The dashboard listens on loopback and includes destructive POST routes.
Use a separate opt-in listener for a second computer. Limit it to
`stream.html`, required assets, `GET /api/live` and `GET /api/overlay`.
Review which player and event fields leave the computer before enabling it.

## Potential additions

- **Draft and event run tracker.** Win/loss pips for the current event run
  (●●●●○ ✕). Arena's log reports a run's wins and losses, but the tracker doesn't
  read them yet; this needs parser work first.
- **Session goal.** "Road to Mythic", "10 wins tonight": the goal goes in the
  widget's link and a bar fills as the day goes. Rank goals need the rank
  steps between tiers.
- **Brawl commanders.** Both commanders' card images side by side in Brawl.

## Chat bot and shareable deck page

- **Deck page.** A static page (GitHub Pages, no backend) that renders a deck
  from the URL fragment, which browsers never send to a server. Encoding Arena
  card ids as varints keeps a 60-card deck near 150 characters, under Twitch's
  500-character chat limit. The page shows card hover images, Copy to Arena,
  Buy on Paper and a Tapps Tracker download link. It also works for Discord and
  Reddit links from the dashboard.
- **Chat bot.** Inside the tracker, signed in with Twitch's device-code flow
  (public client, no secret, the streamer enters a code at twitch.tv/activate).
  Commands: `!deck` (the deck page link), `!record`, `!rank`, `!winrate`,
  `!card <name>` (Scryfall link). Off by default; the token stays in the local
  data folder; replies are rate-limited; it never runs in Deck Finder mode.
- Open questions: the public client id and its Twitch app registration; token
  storage (OS keychain or settings file); whether a bot account or the
  streamer's own account posts.

## Clips for YouTube, TikTok and Shorts

The replay MP4 export already takes a start and end. Add a vertical 9:16
preset and a "Clip the last game" shortcut on Live Scoreboard and the game
page.

## Twitch panel extension (only if streamers ask)

A panel sits below the video, so it needs no screen positions: current deck,
today's record and an export button. Evaluate the cost and privacy
implications of a relay service and Twitch review before committing to it.

## Growth

- The widget credit and the deck page footer are the main discovery paths.
- Pitch: no account, private and local, native macOS, replays with video
  export, Deck Finder and Deck Manager.
- Recruit a few small and mid-size MTGA streamers (macOS especially) before
  building a chat bot, and ask what they want on screen.
