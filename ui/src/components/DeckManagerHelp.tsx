/** The same local library works with or without direct Arena access. */
export function DeckManagerHelp({ transfers }: { transfers: boolean }) {
  return (
    <div className="deck-manager-help">
      <p className="deck-manager-help-intro">
        Deck Manager is your deck library on this computer. Keep more decks than Arena has slots for.
        Save last season’s decks, make room for new ones and bring back an old favorite anytime.
      </p>

      <h4>Your library</h4>
      <dl>
        <div>
          <dt>Saved Locally</dt>
          <dd>
            Use <b>Add deck</b> to paste a list, or save one from Deck Finder. Organize decks into
            collections and add notes, even with Arena closed.
          </dd>
        </div>
        <div>
          <dt>Trying changes</dt>
          <dd>
            Choose <b>Edit as new revision</b> to keep the old list in the Revision menu.
            Use <b>Compare revisions</b> to see what changed in one deck. For two decks,
            select both on the same tab and click <b>Compare</b>.
          </dd>
        </div>
        <div>
          <dt>Find duplicates</dt>
          <dd>
            Check the whole tab for matching cards, similar lists and repeated names.
            Copies can have different names and printings. You decide which decks to keep.
          </dd>
        </div>
        <div>
          <dt>Trash</dt>
          <dd>
            Use <b>Clean up</b> to review inactive decks. Local Trash leaves Arena and your game history intact.
            Open the deck in Trash and choose <b>Restore from trash</b> to get it back.
          </dd>
        </div>
      </dl>

      {transfers ? <>
        <h4>Free up an Arena slot</h4>
        <ol>
          <li>
            Open <b>Decks</b> in Arena outside a match, then click <b>Load Arena decks</b>.
            Deck Manager disconnects after each action. Click <b>Rescan Arena</b> after edits in Arena.
          </li>
          <li>
            <b>Back up all</b> saves exact copies with card styles, deck art and format.
            <b>Back up changes</b> skips matching copies. Both leave every deck in Arena.
            <b> Changed in Arena</b> means Arena reports a newer edit.
          </li>
          <li>
            On <b>Arena</b>, <b>Move to collection</b> saves a backup and frees a slot. <b>Move to trash</b> puts the backup in Trash.
            <b> Clean up</b> finds inactive decks. Leave backups on to restore them later.
            Deleting without a backup is permanent.
          </li>
          <li>
            To play it again, open the deck in <b>Saved Locally</b>. Use <b>Restore to Arena</b> for
            an exact copy or <b>Add to Arena</b> for a deck list with just the cards. Both need a free slot.
          </li>
        </ol>
        <p className="deck-manager-help-foot">
          Keep Arena on Decks and wait for each action to finish before editing.
          If a transfer stops unexpectedly, use <b>Reconcile transfers</b> first.
          It checks Arena without repeating the change.
        </p>
      </> : <>
        <h4>Move lists between apps</h4>
        <p>
          Direct Arena transfers are unavailable here. <b>Capture Arena lists</b> saves the lists
          available in Arena’s log, which may cover only some of your decks.
        </p>
        <p>
          To play a saved list, open it and choose <b>Copy deck list</b>. With a free slot,
          click <b>Import</b> on Arena’s Decks screen. A deck list carries the cards only.
        </p>
      </>}
    </div>
  );
}
