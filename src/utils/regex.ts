/**
 * Escapes special regular expression characters from user-supplied strings
 * so dynamic MongoDB RegExp filters cannot throw SyntaxError or cause ReDoS.
 */
export const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export default escapeRegex;
