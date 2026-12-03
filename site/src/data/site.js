// One place for facts used across the public site.
export const site = {
  name: 'Roots & Pantry',
  email: 'hello@rootsandpantry.co.uk',
  demo: 'https://roots-and-pantry-demo.pages.dev/',
  demoProducers: 'https://roots-and-pantry-demo.pages.dev/producers/',
  company: 'BMS Cyber Defence Ltd',
  companyNumber: '14975379',
  // ICO data protection register entry (renew by 28 Nov 2027).
  icoNumber: 'ZC315489',
  icoUrl: 'https://ico.org.uk/ESDWebPages/Entry/ZC315489',
  companyUrl: 'https://bmscyberdefence.co.uk/',
  // Facebook page (plain link only, no embeds). Swap for facebook.com/rootsandpantry once the username is set.
  facebook: 'https://www.facebook.com/profile.php?id=61596356653557',
  // Only shown on the Privacy & Terms page.
  address: '254 Holyhead Road, Wellington, Telford, TF1 2EB',
  phone: '+44 7821 453905',
  phoneHref: 'tel:+447821453905',
  // The app. Cloudflare Pages preview builds set PUBLIC_APP_URL to the test app.
  app: import.meta.env.PUBLIC_APP_URL || 'https://app.rootsandpantry.co.uk',
  // Stage 2: the family app is open (3 Dec 2026).
  familyOpen: true,
  producerSignupOpen: true,
};

// Families start here: sign in, then start a family book.
export const familyStart = `${site.app}/signin?next=/family/new`;

export const mail = (subject) => `mailto:${site.email}?subject=${encodeURIComponent(subject)}`;

export const contact = (topic) => `${site.app}/contact${topic ? `?topic=${encodeURIComponent(topic)}` : ''}`;
