import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { escapeHtml } from '../../src/web/escape.js';

/**
 * `escapeHtml` is the web layer's XSS defense — pure + security-critical, so it is
 * held to engine-grade rigor (property + mutation + 100% coverage). A property over
 * arbitrary strings is far stronger than a single `<script>` golden: it asserts the
 * invariant for every input, including entity-looking substrings.
 */

/** Exact inverse of `escapeHtml`, applied in reverse order (`&amp;` LAST). */
const unescape = (s: string): string =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');

/** Strings rich in the dangerous characters and entity-looking substrings. */
const arbTricky = fc
  .array(fc.constantFrom('<', '>', '&', '"', "'", 'a', '0', ' ', '\n', 'é', '&amp;', '&lt;'), {
    maxLength: 40,
  })
  .map((parts) => parts.join(''));
const arbAny = fc.oneof(fc.string(), arbTricky);

describe('escapeHtml', () => {
  it('escapes the five HTML-significant characters (goldens)', () => {
    expect(escapeHtml('<script>')).toBe('&lt;script&gt;');
    expect(escapeHtml('a & b')).toBe('a &amp; b');
    expect(escapeHtml('"x"')).toBe('&quot;x&quot;');
    expect(escapeHtml("it's")).toBe('it&#39;s');
    expect(escapeHtml('a<b>c&d"e\'f')).toBe('a&lt;b&gt;c&amp;d&quot;e&#39;f');
  });

  it('escapes & FIRST so entity ampersands are not double-escaped', () => {
    expect(escapeHtml('&lt;')).toBe('&amp;lt;');
  });

  it('property: output never contains a raw <, >, ", or \'', () => {
    fc.assert(
      fc.property(arbAny, (s) => {
        const out = escapeHtml(s);
        return !out.includes('<') && !out.includes('>') && !out.includes('"') && !out.includes("'");
      }),
    );
  });

  it('property: escape then unescape is the identity (no dropped/wrong entity)', () => {
    fc.assert(fc.property(arbAny, (s) => unescape(escapeHtml(s)) === s));
  });
});
