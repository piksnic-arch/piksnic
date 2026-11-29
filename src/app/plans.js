// piksnic plans for the pricing section. Prices in rupees, excluding GST.
// The photo numbers must match PLANS in worker/index.js (the server enforces them).
// stored = photos kept at once; uploads = photos uploaded per billing period (replacements included).
// Only features that exist are listed; add new ones here once they are built.
export const FREE = {
  id: 'free', name: 'Free', stored: 1000, uploads: 1000,
  features: ['Basic cloud photo storage', 'Basic client galleries', 'Photo sharing', 'AI face recognition'],
};
export const PAID = [
  {
    id: 'starter', name: 'Starter', desc: 'For individual photographers', cta: 'Get Started',
    monthly: { price: 499, stored: 15000, uploads: 30000 }, yearly: { price: 3299, stored: 20000, uploads: 40000 },
    features: [
      ['AI face recognition'], ['Cloud photo storage'], ['Unlimited events and guests within plan limits'], ['Bulk photo uploads and downloads'],
      ['Business branding'], ['QR code and WhatsApp sharing'], ['Client photo selection'], ['Beautiful client galleries'], ['Basic download permissions'],
    ],
  },
  {
    id: 'pro', name: 'Pro', desc: 'For growing photographers', cta: 'Get Pro', popular: true,
    monthly: { price: 799, stored: 30000, uploads: 60000 }, yearly: { price: 4699, stored: 50000, uploads: 100000 },
    features: [
      ['Everything in Starter'], ['<a href="/live-upload" data-link>Live Camera Upload</a>: photos sync from your camera while you shoot'], ['Client favourites and selections dashboard'], ['Custom branding and watermarks'],
      ['Custom gallery themes'], ['Photographer calendar and bookings'], ['Client management'], ['Gallery download controls'],
    ],
  },
  {
    id: 'studio', name: 'Studio', desc: 'For professional studios', cta: 'Get Studio',
    monthly: { price: 1599, stored: 60000, uploads: 120000 }, yearly: { price: 6999, stored: 100000, uploads: 200000 },
    features: [
      ['Everything in Pro'], ['<a href="/live-upload" data-link>Live Camera Upload</a> included'], ['Team and editor management'], ['Shoot and client management'],
      ['Project and delivery tracking'], ['Business branding'], ['Advanced download access controls'],
    ],
  },
];
export const ENTERPRISE = {
  id: 'enterprise', name: 'Enterprise',
  features: ['Custom cloud photo storage', 'Custom photo upload allowances', 'All Studio features', 
    'Custom requirements and integrations', 'Dedicated onboarding and support'],
};
