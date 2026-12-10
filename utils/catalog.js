const Product = require('../models/Product');
const Setting = require('../models/Setting');
const { DEFAULTS, DEFAULT_SETTINGS, DEFAULT_REQUIREMENTS, LEGACY_FILES } = require('../config/products');

let seeding = null;

// Runs on every start but only ever ADDS what is missing (never overwrites an admin's edit):
//  * newly introduced settings (contact details, ...) are inserted if absent
//  * bots saved before "recommended conditions" existed get the default conditions once
async function topUp() {
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await Setting.updateOne({ key }, { $setOnInsert: { key, value } }, { upsert: true });
  }
  if (!(await Setting.findOne({ key: 'migrated_requirements_v1' }))) {
    await Product.collection.updateMany({ requirements: { $exists: false } }, { $set: { requirements: DEFAULT_REQUIREMENTS } });
    await Setting.updateOne({ key: 'migrated_requirements_v1' }, { $setOnInsert: { key: 'migrated_requirements_v1', value: '1' } }, { upsert: true });
  }
}

// Runs ONCE per database (flag in `settings`), so a bot you delete never comes back after a restart.
//  * fresh database      -> the two original bots + default text are inserted
//  * bots from an older version (no storefront fields yet) -> filled in with their current look
function ensureSeeded() {
  if (!seeding) {
    seeding = (async () => {
      await topUp();
      if (await Setting.findOne({ key: 'catalogSeeded' })) return;

      for (const d of DEFAULTS) {
        const usd = Number(process.env[d.paypalUsdEnv]);
        const { paypalUsdEnv, ...rest } = d;
        await Product.updateOne(
          { key: d.key },
          {
            $setOnInsert: {
              ...rest,
              priceUsd: Number.isFinite(usd) && usd > 0 ? Math.round(usd * 100) / 100 : null,
              active: true, history: [], createdAt: new Date(), updatedAt: new Date(),
            },
          },
          { upsert: true }
        );
        // Older products stored without the new fields: add them (raw collection, so defaults don't interfere).
        await Product.collection.updateOne(
          { key: d.key, theme: { $exists: false } },
          { $set: {
              theme: d.theme, icon: d.icon, badge: d.badge, highlight: d.highlight, buttonText: d.buttonText,
              compareLabel: d.compareLabel, compareFeatures: d.compareFeatures, features: d.features,
          } }
        );
      }
      await Setting.updateOne({ key: 'catalogSeeded' }, { $setOnInsert: { key: 'catalogSeeded', value: '1' } }, { upsert: true });
    })().catch((e) => { seeding = null; throw e; });
  }
  return seeding;
}

async function getProduct(key) {
  await ensureSeeded();
  if (typeof key !== 'string') return null;
  return Product.findOne({ key });
}

async function listProducts({ activeOnly = false } = {}) {
  await ensureSeeded();
  return Product.find(activeOnly ? { active: true } : {}).sort({ sortOrder: 1, createdAt: 1 });
}

async function getSettings() {
  await ensureSeeded();
  const rows = await Setting.find();
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

// Where customers reach you about PayPal payments (editable in Admin > Settings).
async function getContact() {
  const s = await getSettings();
  const wa = String(s.contactWhatsApp || '').replace(/\D/g, '');
  return {
    whatsapp: wa || null,
    whatsappLink: wa ? `https://wa.me/${wa}` : null,
    email: s.contactEmail || null,
    note: s.paypalNote || '',
  };
}

// "Comrades Masterset" -> "NeQasel-Comrades-Masterset"
const downloadNameFor = (name) =>
  'NeQasel-' + String(name).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

const publicShape = (p) => ({
  key: p.key, name: p.name, description: p.description, features: p.features,
  priceKes: p.priceKes, priceUsd: p.priceUsd, sortOrder: p.sortOrder,
  theme: p.theme, icon: p.icon, badge: p.badge, highlight: p.highlight, buttonText: p.buttonText,
  compareLabel: p.compareLabel || p.name.split(/\s+/)[0], compareFeatures: p.compareFeatures,
  requirements: p.requirements || [],
});

const resetSeedingForTests = () => { seeding = null; };

module.exports = { getContact, resetSeedingForTests, ensureSeeded, getProduct, listProducts, getSettings, downloadNameFor, publicShape, LEGACY_FILES };
