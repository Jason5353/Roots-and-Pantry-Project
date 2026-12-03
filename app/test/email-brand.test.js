import { describe, it, expect } from 'vitest';
import { brandedEmail, COMPANY, HOW_IT_WORKS, SITE_URL } from '../src/emailtext.js';

describe('brandedEmail', () => {
  it('wraps the body with the cream footer, how-it-works link and company line', () => {
    const h = brandedEmail('https://test-app.rootsandpantry.co.uk', '<p>Hi</p>');
    expect(h).toContain('<p>Hi</p>');
    expect(h).toContain('https://test-app.rootsandpantry.co.uk/email/mark.png');
    expect(h).toContain('/email/sprig.png');
    expect(h).toContain('Family recipes, local food');
    expect(h).toContain(HOW_IT_WORKS);
    expect(h).toContain(`href="${SITE_URL}"`);
    expect(h).toContain('>rootsandpantry.co.uk</a>');
    expect(h).toContain(COMPANY.replace('&', '&amp;'));
  });
});

import { textToHtml } from '../src/emailtext.js';
describe('textToHtml', () => {
  it('makes paragraphs and links, escapes, and drops the company line', () => {
    const h = textToHtml(`Hi <Ann>,\n\nSee https://app.rootsandpantry.co.uk/producer.\nOr email hello@rootsandpantry.co.uk\n\n${COMPANY}`);
    expect(h).toContain('Hi &lt;Ann&gt;,');
    expect(h).toContain('<a href="https://app.rootsandpantry.co.uk/producer"');
    expect(h).toContain('producer</a>.');
    expect(h).toContain('href="mailto:hello@rootsandpantry.co.uk"');
    expect(h).toContain('<br>');
    expect(h).not.toContain('BMS Cyber Defence');
  });
});
