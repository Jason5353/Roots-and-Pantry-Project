import { describe, it, expect } from 'vitest';
import { validEmail } from '../src/util.js';

describe('validEmail', () => {
  it('accepts normal addresses', () => {
    for (const e of ['billy@mail.com', 'jason.lewis+rp@example.co.uk', "o'neil@farm-shop.uk", 'a_b@x.io', 'hello@rootsandpantry.co.uk']) expect(validEmail(e), e).toBe(true);
  });
  it('refuses broken ones', () => {
    for (const e of ['billy@mail..com', 'billy..bob@mail.com', '.billy@mail.com', 'billy.@mail.com', 'billy@.mail.com', 'billy@mail.com.', 'billy@-mail.com', 'billy@mail-.com',
      'billy@mail', 'billy@mail.c', 'billy@mail.c0m', 'bil ly@mail.com', 'billy@@mail.com', '@mail.com', 'billy@', 'billy@mail_x.com', `${'a'.repeat(65)}@mail.com`]) expect(validEmail(e), e).toBe(false);
  });
});
