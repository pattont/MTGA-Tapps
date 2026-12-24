# AI Coach ideas after 0.9

Both ideas are deferred. The [current Coach](../AI_COACH.md) can review a
game or match again. Each request stands on its own.

## Follow-up questions

A player might ask why the Coach preferred a different play on a particular
turn. First decide how much context a useful reply needs. Compare sending
the original question and checked decision with rebuilding the relevant game
log. Test whether either choice works when a saved answer is old, the deck
has changed or a referenced game is unavailable.

Before sending, show exactly which games, previous advice and optional
notes will be included. Estimate the additional cost of that specific
question, including prior context, and show it next to the send action.
Recheck the estimate if the context changes. Keep the provider, spending
limit and privacy controls consistent with the main review. A player should
be able to read a saved exchange without triggering a request.

## Recurring mistakes across reviews

Explore a local summary of mistakes in previously saved, checked decisions.
For example, show when a player repeatedly spent removal before a bigger
threat appeared. Link each example to its game and turn so the player can
judge whether the situations were comparable.

Start by checking how often different wording describes the same decision.
Avoid counting repeat reviews of one game or overlapping match and game
reviews twice. Separate unclear plays and bad luck from mistakes. Show
sample size, deck and time range, and make clear that the sample covers
reviewed games only. Respect disabled features and deleted reviews. Evaluate
whether this is useful beyond the existing losses review before building it.
