/**
 * HTML-escape a string for safe interpolation into element text AND double- or
 * single-quoted attribute values. The web layer renders untrusted strings (role/
 * member ids, degrade notes), so XSS is its primary attack surface — this function
 * is pure + security-critical and therefore held to engine-grade rigor (property
 * test + mutation + 100% coverage), unlike the rest of `src/web`.
 *
 * All five of `& < > " '` are escaped so one function is safe in every HTML context.
 * `&` MUST be replaced first, otherwise the ampersands introduced by the later
 * replacements would be double-escaped.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
