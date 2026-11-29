import { describe, it, expect } from 'vitest';
import { brandedEmail, COMPANY, HOW_IT_WORKS } from '../src/emailtext.js';

describe('brandedEmail', () => {
  it('wraps the body with the cream footer, how-it-works link and company line', () => {
    const h = brandedEmail('https://test-app.rootsandpantry.co.uk', '<p>Hi</p>');
    expect(h).toContain('<p>Hi</p>');
    expect(h).toContain('https://test-app.rootsandpantry.co.uk/email/mark.png');
    expect(h).toContain('/email/sprig.png');
    expect(h).toContain('Family recipes, local food');
    expect(h).toContain(HOW_IT_WORKS);
    expect(h).toContain(COMPANY.replace('&', '&amp;'));
  });
});
