// Piksnic Event Cloud: an exclusive one-time product, separate from the monthly/yearly plans.
// Shared by the page and the server (worker/event-cloud.js reads prices from here, never from the browser).
// Prices in rupees. Launch offer: pay for 3 months, the 4th is free.
export const EVENT_CLOUD = {
  name: 'Piksnic Event Cloud',
  paidMonths: 3,
  bonusMonths: 1,
  packs: [
    { id: 'ec10', photos: 10000, price: 1999 },
    { id: 'ec15', photos: 15000, price: 2500 },
    { id: 'ec25', photos: 25000, price: 5000 },
  ],
  features: [
    'One-time payment with no auto-renewal',
    'Unlimited guests',
    'Guest photo uploads via QR codes or shared links',
    'AI-powered facial recognition',
    'Professional and guest photos in one gallery',
    'Original-quality uploads and downloads',
    'Private and secure galleries',
    'Flexible validity extensions',
    'Expiry reminders',
  ],
};
export const ecMonths = () => EVENT_CLOUD.paidMonths + EVENT_CLOUD.bonusMonths;
export const ecPack = (id) => EVENT_CLOUD.packs.find((p) => p.id === id) || null;
