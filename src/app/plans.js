// piksnic plans, shown on the pricing section. Prices in rupees, excluding GST.
// Photo limits must match PLANS in worker/index.js (the server enforces them).
export const FREE = { id: 'free', name: 'Free', photos: 1100 };
export const PAID = [
  { id: 'starter', name: 'Starter', monthly: { price: 499, photos: 15000 }, yearly: { price: 3299, photos: 20000 } },
  { id: 'pro', name: 'Pro', popular: true, monthly: { price: 799, photos: 30000 }, yearly: { price: 4699, photos: 50000 } },
  { id: 'studio', name: 'Studio', monthly: { price: 1599, photos: 60000 }, yearly: { price: 6999, photos: 100000 } },
];
export const ENTERPRISE = { id: 'enterprise', name: 'Enterprise' };
