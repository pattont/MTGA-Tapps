/**
 * The report's two palettes. Text, accent, success/danger and the play/draw
 * colours are the dashboard's own tokens (styles.css `--text`, `--accent`,
 * `--success`, `--danger`, `--on-play`, `--on-draw`) for each theme.
 */
export type ReportThemeName = 'light' | 'dark';

export interface ReportTheme {
  name: ReportThemeName;
  bg: string;
  panel: string;
  surface: string;
  footer: string;
  text: string;
  muted: string;
  subtle: string;
  faint: string;
  border: string;
  rowLine: string;
  accent: string;
  accentStrong: string;
  success: string;
  successBg: string;
  successBorder: string;
  danger: string;
  dangerBg: string;
  dangerBorder: string;
  onPlay: string;
  onPlayBg: string;
  onDraw: string;
  onDrawBg: string;
  you: string;
  opp: string;
  youTint: string;
  oppTint: string;
  noteBg: string;
  chartGrid: string;
  chartYou: string;
  chartOpp: string;
  chartBand: string;
  /** The wordmark's gradient, top to bottom (the sidebar's .brand-wordmark). */
  wordmark: [string, string, string];
  /** "GAME REPORT" over the header. */
  label: string;
  linkText: string;
  linkBg: string;
  linkBorder: string;
  placeholder: string;
  /** The dark header's backdrop colour behind the card art. */
  heroBase: string;
  /** AI answers only (the dashboard's `--ai`): the AI mark, the AI Coach's cards. */
  ai: string;
  aiTint: string;
  aiBorder: string;
  /** A moment the AI Coach calls unlucky (the dashboard's `--draw`). */
  unlucky: string;
  unluckyBg: string;
  /**
   * Draw Status words, the dashboard's `.badge-flood` / `.badge-screw` /
   * `.badge-streak`: Flood `--draw`, Mana screw `--accent-strong`, Land streak
   * the flood blue mixed 70/30 with `--muted`. Red and green stay for losses
   * and wins.
   */
  drawFlood: string;
  drawScrew: string;
  drawStreak: string;
}

export const THEMES: Record<ReportThemeName, ReportTheme> = {
  light: {
    name: 'light',
    bg: '#ffffff',
    panel: '#ffffff',
    surface: '#f6f8fb',
    footer: '#f6f8fb',
    text: '#1a2230',
    muted: '#45536a',
    subtle: '#5c6b80',
    faint: '#a3adbb',
    border: '#d5dce5',
    rowLine: '#e6ebf1',
    accent: '#b26a00',
    accentStrong: '#8f5400',
    success: '#0d8040',
    successBg: '#eef6f1',
    successBorder: '#86bf9c',
    danger: '#d3222a',
    dangerBg: '#fcf0f0',
    dangerBorder: '#e9a3a6',
    onPlay: '#0b7d6e',
    onPlayBg: '#e6f2f0',
    onDraw: '#6b46c1',
    onDrawBg: '#f0ecf9',
    you: '#2f6fb0',
    opp: '#b8412a',
    youTint: '#f3f7fc',
    oppTint: '#fdf5f3',
    noteBg: '#fbf8f2',
    chartGrid: '#e3e8ee',
    chartYou: '#0d8040',
    chartOpp: '#d3222a',
    chartBand: '#eef4fb',
    wordmark: ['#e8a512', '#b26a00', '#7d4a05'],
    label: '#5c6b80',
    linkText: '#8f5400',
    linkBg: '#ffffff',
    linkBorder: '#e2c08f',
    placeholder: '#eef1f5',
    heroBase: '#ffffff',
    ai: '#2f5fc4',
    aiTint: '#f2f6fd',
    aiBorder: '#a9bde6',
    unlucky: '#155fd0',
    unluckyBg: '#edf3fc',
    drawFlood: '#155fd0',
    drawScrew: '#8f5400',
    drawStreak: '#235bb1',
  },
  dark: {
    name: 'dark',
    bg: '#101418',
    panel: '#171d23',
    surface: '#141a20',
    footer: '#1f2730',
    text: '#edf2f7',
    muted: '#9aa7b5',
    subtle: '#7d8b9c',
    faint: '#465260',
    border: '#303a45',
    rowLine: '#252d36',
    accent: '#d7aa49',
    accentStrong: '#f0c66c',
    success: '#7bd88f',
    successBg: '#16241b',
    successBorder: '#3f7a4e',
    danger: '#f28b82',
    dangerBg: '#2a1a1a',
    dangerBorder: '#7a3f3c',
    onPlay: '#5fd4c4',
    onPlayBg: '#15282a',
    onDraw: '#b79df7',
    onDrawBg: '#221d33',
    you: '#8ab8ea',
    opp: '#f29a86',
    youTint: '#151d26',
    oppTint: '#1f1918',
    noteBg: '#1f1d18',
    chartGrid: '#2a333d',
    chartYou: '#7bd88f',
    chartOpp: '#f28b82',
    chartBand: '#1a2129',
    wordmark: ['#fff1c7', '#f3c25e', '#e08a2e'],
    label: '#e6ecf3',
    linkText: '#1a1205',
    linkBg: '#d7aa49',
    linkBorder: '#d7aa49',
    placeholder: '#1c232b',
    heroBase: '#0c1014',
    ai: '#8fb3ff',
    aiTint: '#161d2a',
    aiBorder: '#3a4d75',
    unlucky: '#8ab4f8',
    unluckyBg: '#172133',
    drawFlood: '#8ab4f8',
    drawScrew: '#f0c66c',
    drawStreak: '#8fb0e4',
  },
};

/** mana-font's `.ms-cost` backgrounds, per symbol colour. */
export const MANA_BG: Record<string, string> = {
  w: '#f0f2c0',
  u: '#b5cde3',
  b: '#aca29a',
  r: '#db8664',
  g: '#93b483',
  c: '#beb9b2',
};
