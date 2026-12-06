import { describe, expect, it } from 'vitest';
import { PROVIDER_HELP, providerHelp, usageLinks } from './providerHelp';

describe('providerHelp', () => {
  it('covers the four hosted providers and no local one', () => {
    expect(Object.keys(PROVIDER_HELP).sort()).toEqual(['claude', 'gemini', 'grok', 'openai']);
    expect(providerHelp('ollama')).toBeNull();
    expect(providerHelp('constructor')).toBeNull();
  });

  it('links only to https pages and states no price', () => {
    for (const help of Object.values(PROVIDER_HELP)) {
      const links = [help.usage, help.subscriptionLink, ...help.steps.flatMap((step) => (step.link ? [step.link] : []))];
      for (const link of links) expect(link.url).toMatch(/^https:\/\//u);
      const words = [
        help.billing,
        help.included.label,
        help.included.plans,
        help.included.note,
        help.notIncluded,
        help.freeTier.note,
        ...help.steps.map((step) => step.lead + step.text),
      ];
      // Prices and credit amounts change: the provider's page has them.
      for (const text of words) expect(text).not.toMatch(/[$€£]|\d/u);
      expect(help.steps.at(-1)?.lead).toBe('Paste it here.');
    }
  });

  it("lists each hosted provider's usage page once: the month's, then the one in use", () => {
    expect(usageLinks(['openai', 'openai', 'ollama'], 'gemini').map((link) => link.url)).toEqual([
      'https://platform.openai.com/usage',
      'https://aistudio.google.com/usage',
    ]);
    expect(usageLinks([], 'lmstudio')).toEqual([]);
    expect(usageLinks(['claude'], 'claude')).toHaveLength(1);
  });
});
