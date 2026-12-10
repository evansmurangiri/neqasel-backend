// SEED DEFAULTS ONLY. The live catalogue (prices, names, new bots) lives in MongoDB and is managed
// from Admin > Products & Prices. These values are inserted once, on first run, and never overwrite
// anything an admin has edited.
// Shown to buyers BEFORE they pay (editable per bot in Admin > Products).
const DEFAULT_REQUIREMENTS = [
  'Recommended minimum equity: $100 USD',
  'Spread below 40 (for 0.01 lot on a Standard account: below $0.40 USD)',
  'Leverage 1:500 or higher',
];

const DEFAULTS = [
  {
    key: 'comrades',
    name: 'Comrades Masterset',
    description: 'High-speed EA trading system.',
    priceKes: 5000,
    paypalUsdEnv: 'PAYPAL_PRICE_USD_COMRADES', // initial USD price comes from this env var, if set
    sortOrder: 1,
    theme: 'blue', icon: 'bolt', badge: '', highlight: false, buttonText: 'Access Now',
    features: [
      '🎨 Binary Bot Blocks', '⚡ Lightning Fast Execution', '🤖 Automated Binary Options',
      '🎯 Smart Block Strategy', '🚀 High-Frequency Ready', '🖼️ Visual Block Editor',
    ],
    requirements: DEFAULT_REQUIREMENTS,
    compareLabel: 'Comrades',
    compareFeatures: ['Neqaset Robot (EA)', 'AI Grid Settings', 'Automated Trading'],
  },
  {
    key: 'majiq',
    name: 'MasterSet Majiq',
    description: 'Complete trading solution: Neqaset EA + MasterSet Majiq.',
    priceKes: 14499,
    paypalUsdEnv: 'PAYPAL_PRICE_USD_MAJIQ',
    sortOrder: 2,
    theme: 'purple', icon: 'star', badge: 'Most Popular', highlight: true, buttonText: 'Purchase Now',
    features: [
      '📊 Dual confirmation trading (Signals + EA direction)', '🤖 AI-assisted entries & exits',
      '📈 High-precision indicator system', '🛡️ Built-in risk control approach',
      '📱 Beginner-friendly + step-by-step guidance',
      '🎓 Includes a full class on installation, setup & how to trade using the system',
      '🎯 Backed by institutional-grade strategies',
    ],
    requirements: DEFAULT_REQUIREMENTS,
    compareLabel: 'Master',
    compareFeatures: [
      'Neqaset Robot (EA)', 'AI Grid Settings', 'Automated Trading', 'Neqasel Premium Indicator',
      'Entry Sports Templates', 'Master Strategy Setup', 'Priority Support',
    ],
  },
];

const DEFAULT_SETTINGS = {
  compareBlurb: 'Neqaset is an EA robot with AI settings. Master Set includes Neqaset plus premium indicators and templates.',
  // PayPal payments are confirmed by hand: customers contact you here (edit in Admin > Settings).
  contactWhatsApp: '254746155245',
  contactEmail: 'support@neqasel.com',
  paypalNote: 'After paying with PayPal, message us your order reference and PayPal transaction ID so we can confirm your payment quickly. Your download unlocks as soon as we approve it.',
};

// Files that existed before admin uploads were introduced (download fallback only).
const LEGACY_FILES = {
  comrades: 'comrades-masterset.zip',
  majiq: 'masterset-majiq.zip',
};

module.exports = { DEFAULTS, DEFAULT_SETTINGS, DEFAULT_REQUIREMENTS, LEGACY_FILES };
