import { useState } from 'react';
import { loadSharePref, saveSharePref, type PostTab, type SharePrefName, type ShareTab } from './sharePrefs';
import { composePost, postCore, validLink, type PostOptions } from './xPost';

export interface PostSuggestion {
  tag: string;
  text: string;
}

type DraftOptions = PostOptions & { destination: PostTab };

interface Draft {
  pick: number;
  edit?: string;
  options: DraftOptions;
}

export function usePostDrafts(tab: ShareTab, list: readonly PostSuggestion[]) {
  const [defaults] = useState(() => ({
    link: '', brandLine: loadSharePref('brandLine'), hashtag: loadSharePref('hashtag'),
  }));
  const [drafts, setDrafts] = useState<Partial<Record<PostTab, Draft>>>({});
  const [linkInput, setLinkInput] = useState('');

  // Suggested text follows the privacy switch automatically. Discard an
  // unsafe edit on every platform, including the ones out of view.
  function hideName(mentions: (value: string) => boolean) {
    const next = { ...drafts };
    for (const draft of Object.values(next)) {
      if (draft.edit && mentions(draft.edit)) {
        // Replace just this entry, preserving switches and the optional link.
        next[draft.options.destination] = { options: draft.options, pick: 0 };
      }
    }
    setDrafts(next);
  }

  function field(id: PostTab) {
    const draft = drafts[id] ?? { pick: 0, options: { ...defaults, destination: id } };
    const { options } = draft;
    const pick = draft.pick >= list.length ? 0 : draft.pick;
    const text = draft.edit ?? composePost(list[pick]?.text ?? '', options);
    function update(value: Draft) {
      setDrafts({ ...drafts, [id]: value });
    }
    function changeOptions(next: DraftOptions) {
      const edit = draft.edit === undefined ? undefined : composePost(postCore(text, options.link), next);
      update({ pick, options: next, edit });
    }
    function onOption(name: SharePrefName, on: boolean) {
      if (id === 'x') saveSharePref(name, on);
      changeOptions({ ...options, [name]: on });
    }
    function onText(value: string) {
      const same = postCore(value, options.link) === list[pick]?.text;
      update({ pick: same ? pick : -1, options, edit: value });
    }
    function onLink(value: string) {
      setLinkInput(value);
      const link = validLink(value);
      if (link !== options.link) changeOptions({ ...options, link });
    }
    return {
      id, list, pick, text, onText, onOption, onLink, linkInput,
      onChoose: (index: number) => update({ pick: index, options }),
      brandLine: options.brandLine, hashtag: options.hashtag,
    };
  }

  const post = tab === 'pdf' || tab === 'youtube' ? null : field(tab);
  return { post, hideName };
}

export type PostDraft = NonNullable<ReturnType<typeof usePostDrafts>['post']>;
