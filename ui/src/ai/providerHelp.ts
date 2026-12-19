/**
 * How to get an API key from each hosted AI provider, and how that key is paid
 * for: the text of the Settings → AI "How to get a key" dialog. Keyed by the
 * provider's key in `deck_llm.PROVIDERS`; a provider without an entry (the
 * local ones, or a new one) has no dialog.
 *
 * An API key is its own account with its own bill, apart from the provider's
 * chat subscription. Some subscriptions include API credit to claim; which
 * ones changes, so each entry names them as of `CHECKED` and links to the
 * provider's own page for the current rule. No dollar amounts here.
 */

/** When the pages below were last read. */
export const CHECKED = 'December 2026';

export interface HelpLink {
  label: string;
  url: string;
}

export interface HelpStep {
  /** The bold start of the step. */
  lead: string;
  text: string;
  link?: HelpLink;
}

export interface PlanCredit {
  /** What those plans come with: "Free API credit every month". */
  label: string;
  /** Which plans: "ChatGPT Pro and Business". */
  plans: string;
  /** How to get it, or what is not known about it. */
  note: string;
}

/** Most providers: a key does nothing until credit is added. */
const NO_FREE_TIER = { has: false, note: 'A key needs credit first, and stops when it runs out.' };

/** What most providers' higher plans come with. */
const MONTHLY_CREDIT = 'Free API credit every month';

export interface ProviderHelp {
  /** "OpenAI": the company, as the dialog's title names it. */
  name: string;
  /** The chat subscription people confuse the key with: "ChatGPT". */
  plan: string;
  steps: HelpStep[];
  /** How API use is paid for. */
  billing: string;
  /** The chat plans that come with API use, and how to get it. */
  included: PlanCredit;
  /** The chat plans that pay for no API use: "ChatGPT Free, Go and Plus". */
  notIncluded: string;
  /** The provider's own page on plans and API credit, for the current rule. */
  subscriptionLink: HelpLink;
  /** Whether a key works before any money is added, and on what terms. */
  freeTier: { has: boolean; note: string };
  /** Where the provider shows what the key has used and cost. */
  usage: HelpLink;
}

const PASTE_STEP: HelpStep = {
  lead: 'Paste it here.',
  text: 'Put the key in the API key box, choose a model, then Save AI Provider. The key is shown once, so copy it when it is made.',
};

export const PROVIDER_HELP: Record<string, ProviderHelp> = {
  openai: {
    name: 'OpenAI',
    plan: 'ChatGPT',
    steps: [
      {
        lead: 'Sign in to the API platform.',
        text: 'It is a separate site from ChatGPT; the same login works.',
        link: { label: 'platform.openai.com', url: 'https://platform.openai.com/' },
      },
      {
        lead: 'Add credit.',
        text: 'Under Billing, add a payment method and buy API credit.',
        link: { label: 'Billing', url: 'https://platform.openai.com/settings/organization/billing/overview' },
      },
      {
        lead: 'Create a key.',
        text: 'Under API keys, create a new secret key.',
        link: { label: 'API keys', url: 'https://platform.openai.com/api-keys' },
      },
      PASTE_STEP,
    ],
    billing: 'You pay OpenAI for what each request uses, out of credit you buy first.',
    included: {
      label: MONTHLY_CREDIT,
      plans: 'ChatGPT Pro and Business',
      note: 'Claim it in ChatGPT, under Settings, then Billing. It needs no card.',
    },
    notIncluded: 'ChatGPT Free, Go and Plus',
    freeTier: NO_FREE_TIER,
    usage: { label: "OpenAI's usage dashboard", url: 'https://platform.openai.com/usage' },
    subscriptionLink: {
      label: 'OpenAI on API credit for ChatGPT plans',
      url: 'https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions',
    },
  },
  claude: {
    name: 'Anthropic',
    plan: 'Claude',
    steps: [
      {
        lead: 'Sign in to the Claude Console.',
        text: 'It is a separate account from the Claude app; you can have both.',
        link: { label: 'platform.claude.com', url: 'https://platform.claude.com/' },
      },
      {
        lead: 'Buy credits.',
        text: 'On the Billing page, buy credits.',
        link: { label: 'Billing', url: 'https://platform.claude.com/settings/billing' },
      },
      {
        lead: 'Create a key.',
        text: 'On the API keys page, create a key.',
        link: { label: 'API keys', url: 'https://platform.claude.com/settings/keys' },
      },
      PASTE_STEP,
    ],
    billing: 'You pay Anthropic for what each request uses, out of credits you buy first.',
    included: {
      label: MONTHLY_CREDIT,
      plans: 'Claude Max, Ultra and Team',
      note: 'Claim it on claude.ai, under Settings, then Billing, by linking a Console organization. It needs no card.',
    },
    notIncluded: 'Claude Free and Pro',
    freeTier: NO_FREE_TIER,
    usage: { label: "Anthropic's Console billing", url: 'https://platform.claude.com/settings/billing' },
    subscriptionLink: {
      label: 'Anthropic on monthly API credits',
      url: 'https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans',
    },
  },
  gemini: {
    name: 'Google',
    plan: 'Gemini',
    steps: [
      {
        lead: 'Sign in to Google AI Studio.',
        text: 'Use your Google account. A first project and key are made for you.',
        link: { label: 'aistudio.google.com', url: 'https://aistudio.google.com/' },
      },
      {
        lead: 'Create a key.',
        text: 'On the API keys page, create an API key, or copy the one made for you.',
        link: { label: 'API keys', url: 'https://aistudio.google.com/api-keys' },
      },
      {
        lead: 'Set up billing, if you want the paid tier.',
        text: 'On the same page, Set up billing adds a card and takes a small first deposit.',
        link: { label: "Google's billing guide", url: 'https://aistudio.google.com/docs/billing' },
      },
      PASTE_STEP,
    ],
    billing: 'On the paid tier you pay Google for what each request uses, out of credit you add first.',
    freeTier: {
      has: true,
      note: 'A new key works at once, on some models, a few requests a day. Until billing is set up, Google may use what you send.',
    },
    included: {
      label: MONTHLY_CREDIT,
      plans: 'Google AI Pro and Ultra',
      note: 'Claim it in AI Studio, under Claim monthly credits. It goes to a key with billing set up.',
    },
    notIncluded: 'The free plan and Google AI Plus',
    usage: { label: "Google AI Studio's usage page", url: 'https://aistudio.google.com/usage' },
    subscriptionLink: {
      label: 'Google on AI plans and API credit',
      url: 'https://aistudio.google.com/docs/google-ai-plans',
    },
  },
  grok: {
    name: 'xAI',
    plan: 'Grok',
    steps: [
      {
        lead: 'Sign up at the xAI console.',
        text: 'It is a separate site from the Grok app.',
        link: { label: 'console.x.ai', url: 'https://console.x.ai/' },
      },
      {
        lead: 'Add credits.',
        text: 'Load the account with credits before the first request.',
      },
      {
        lead: 'Create a key.',
        text: 'On the API Keys page, create a key.',
        link: { label: 'API keys', url: 'https://console.x.ai/team/default/api-keys' },
      },
      PASTE_STEP,
    ],
    billing: 'Even with a paid Grok plan, create an API key and check funding in the xAI Console.',
    included: {
      label: 'API billing',
      plans: 'Check your xAI Console balance',
      note: 'Chat access alone does not fund the API key that Tapps uses.',
    },
    notIncluded: 'Free Grok chat',
    freeTier: NO_FREE_TIER,
    usage: { label: "xAI's console", url: 'https://console.x.ai/' },
    subscriptionLink: { label: "xAI's API setup guide", url: 'https://docs.x.ai/developers/quickstart' },
  },
};

/**
 * The usage pages to check a month against: each hosted provider with a
 * request in the list, then the provider in use, each once.
 */
export function usageLinks(rowProviders: string[], current?: string | null): HelpLink[] {
  const links: HelpLink[] = [];
  for (const key of [...rowProviders, current ?? '']) {
    const link = providerHelp(key)?.usage;
    if (link && !links.some((entry) => entry.url === link.url)) links.push(link);
  }
  return links;
}

export function providerHelp(key: string): ProviderHelp | null {
  return Object.prototype.hasOwnProperty.call(PROVIDER_HELP, key) ? PROVIDER_HELP[key] : null;
}
