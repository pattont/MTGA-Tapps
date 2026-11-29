/** "Ollama (local)" -> "Ollama": the name of a local Deck AI server. */
export function localServerName(label: string): string {
  return label.replace(/\s*\(local\)$/i, '');
}
