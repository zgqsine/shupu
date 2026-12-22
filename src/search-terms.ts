// Only for discovering features. Score text and replacement stay literal.
export function featureMatch(text: string, term: string) {
  if (text.includes(term)) return true;
  if (term.includes('和弦') && text.includes(term.replaceAll('和弦', '叠音'))) return true;
  return text.includes('叠音输入') && (term === '输入和弦' || term === '输入叠音');
}

export function featurePattern(term: string) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(escaped.replaceAll('和弦', '(?:和弦|叠音)'), 'giu');
}
