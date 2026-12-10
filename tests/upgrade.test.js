/** Catalogue upgrade from an older database (products stored without storefront fields). */
process.env.JWT_SECRET = 'x';
const mongoose = require('mongoose');
const Product = require('../models/Product');
const Setting = require('../models/Setting');

beforeAll(async () => { await mongoose.connect(process.env.MONGO_URI); await mongoose.connection.dropDatabase(); });
afterAll(async () => { await mongoose.disconnect(); });

test('old products keep their price/edits and gain their original look; deleted bots stay deleted', async () => {
  // what an earlier version stored: edited price, no theme/icon/badge/features, no seeded flag
  await Product.collection.insertMany([
    { key: 'comrades', name: 'Comrades Masterset', description: 'x', priceKes: 6100, priceUsd: 45, active: true, sortOrder: 1, features: [], history: [] },
    { key: 'majiq', name: 'MasterSet Majiq', description: 'y', priceKes: 14499, priceUsd: null, active: true, sortOrder: 2, features: [], history: [] },
    { key: 'custom-bot', name: 'Custom', description: '', priceKes: 999, active: true, sortOrder: 5, features: ['a'], history: [] },
  ]);
  const cat = require('../utils/catalog');
  await cat.ensureSeeded();
  const c = await Product.findOne({ key: 'comrades' });
  expect(c.priceKes).toBe(6100); expect(c.priceUsd).toBe(45);                 // admin edits untouched
  expect(c).toMatchObject({ theme: 'blue', icon: 'bolt', buttonText: 'Access Now', highlight: false });
  expect(c.features[0]).toMatch(/Binary Bot Blocks/); expect(c.compareFeatures.length).toBe(3);
  const m = await Product.findOne({ key: 'majiq' });
  expect(m).toMatchObject({ theme: 'purple', icon: 'star', badge: 'Most Popular', highlight: true });
  const custom = await Product.findOne({ key: 'custom-bot' });
  expect(custom.features).toEqual(['a']);                                        // other bots untouched
  expect((await Setting.findOne({ key: 'compareBlurb' })).value).toMatch(/Neqaset is an EA robot/);
  // new in this version: default conditions for every existing bot (including custom ones), contact settings
  for (const k of ['comrades', 'majiq', 'custom-bot']) {
    expect((await Product.findOne({ key: k })).requirements.length).toBe(3);
  }
  expect((await Setting.findOne({ key: 'contactWhatsApp' })).value).toBe('254746155245');

  await Product.deleteOne({ key: 'majiq' });
  cat.resetSeedingForTests();                                                    // "server restart"
  await cat.ensureSeeded();
  expect(await Product.findOne({ key: 'majiq' })).toBeNull();
});
