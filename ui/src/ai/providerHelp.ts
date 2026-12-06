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

export interface ProviderHelp {
  /** "OpenAI": the company, as the dialog's title names it. */
  name: string;
  /** The chat subscription people confuse the key with: "ChatGPT". */
  plan: string;
  steps: HelpStep[];
  /** How API use is paid for. */
  billing: string;
  /** What a chat subscription does and does not cover. */
  subscription: string;
  subscriptionLink: HelpLink;
  /** A free allowance, where the provider has one. */
  free?: string;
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
    billing: 'You pay OpenAI for what each request uses, out of credit you buy first. When the credit runs out, requests stop.',
    subscription:
      'ChatGPT and the API are billed apart: ChatGPT Free, Go and Plus pay for no API use. ChatGPT Pro and Business plans include monthly API credit, which you claim in your billing settings.',
    usage: { label: "OpenAI's usage dashboard", url: 'https://platform.openai.com/usage' },
    subscriptionLink: {
      label: "OpenAI's page on API credit for ChatGPT plans",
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
    billing: 'You pay Anthropic for what each request uses, out of credits you buy first. When they run out, requests stop.',
    subscription:
      'A Claude plan and the API are billed apart: Claude Free and Pro pay for no API use. Claude Max, Ultra and Team plans include monthly API credits, which you claim by linking your plan to a Console organization.',
    usage: { label: "Anthropic's Console billing", url: 'https://platform.claude.com/settings/billing' },
    subscriptionLink: {
      label: "Anthropic's page on paying for the API",
      url: 'https://support.claude.com/en/articles/8977456-how-do-i-pay-for-my-claude-api-usage',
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
        text: 'On the same page, Set up billing links a payment method and asks for a small first deposit.',
        link: { label: "Google's billing guide", url: 'https://aistudio.google.com/docs/billing' },
      },
      PASTE_STEP,
    ],
    billing:
      'On the paid tier you pay Google for what each request uses, out of credit you add first. Without billing set up, the key stays on the free tier.',
    free: 'A new key starts on a free tier: some models, a low number of requests a day, and Google may use what is sent to improve its products. The paid tier lifts the limits and ends that use.',
    subscription:
      'A Google AI plan and the Gemini API are billed apart: the Gemini app, free or Google AI Plus, pays for no API use. Google AI Pro and Ultra plans include monthly API credit, which you claim in AI Studio.',
    usage: { label: "Google AI Studio's usage page", url: 'https://aistudio.google.com/usage' },
    subscriptionLink: {
      label: "Google's page on AI plans and API credit",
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
    billing: 'You pay xAI for what each request uses, out of credits you load first. When they run out, requests stop.',
    subscription:
      'The Grok app and the API are billed apart: the free Grok plan pays for no API use. xAI lists API access with its paid Grok plans; its pricing page says what your plan covers.',
    usage: { label: "xAI's console", url: 'https://console.x.ai/' },
    subscriptionLink: { label: "xAI's plans", url: 'https://grok.com/pricing' },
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
