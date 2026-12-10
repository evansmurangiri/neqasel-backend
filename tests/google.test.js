/** Google sign-in route, with Google's verifier mocked (no network). Needs MONGO_URI (throwaway DB). */
process.env.JWT_SECRET = 'test-jwt-secret';
process.env.JWT_EXPIRE = '1d';
process.env.GOOGLE_CLIENT_ID = 'test-client-id';

let mockPayload;
jest.mock('google-auth-library', () => ({
  OAuth2Client: jest.fn().mockImplementation(() => ({
    verifyIdToken: jest.fn(async () => { if (!mockPayload) throw new Error('bad token'); return { getPayload: () => mockPayload }; }),
  })),
}));

const request = require('supertest');
const mongoose = require('mongoose');
const app = require('../server');
const User = require('../models/User');

const google = (payload) => { mockPayload = payload; return request(app).post('/api/auth/google').send({ credential: 'fake' }); };

beforeAll(async () => { await mongoose.connect(process.env.MONGO_URI); await mongoose.connection.dropDatabase(); });
afterAll(async () => { await mongoose.disconnect(); });

test('new Google user is created as a normal customer and can use the token', async () => {
  const r = await google({ name: 'Gina', email: 'Gina@Gmail.com', picture: 'p', sub: 'g1', email_verified: true });
  expect(r.status).toBe(201); expect(r.body.user.role).toBe('user'); // 201 = account created
  await request(app).get('/api/auth/me').set('Authorization', `Bearer ${r.body.token}`).expect(200);
  expect(await User.countDocuments({ email: 'gina@gmail.com' })).toBe(1);
});

test('same Google account signs in again without creating a duplicate', async () => {
  await google({ name: 'Gina', email: 'gina@gmail.com', sub: 'g1', email_verified: true }).then((r) => expect(r.status).toBe(200));
  expect(await User.countDocuments({ email: 'gina@gmail.com' })).toBe(1);
});

test('unverified Google email is refused', async () => {
  const r = await google({ name: 'X', email: 'x@gmail.com', sub: 'g2', email_verified: false });
  expect(r.status).toBe(401);
  expect(await User.findOne({ email: 'x@gmail.com' })).toBeNull();
});

test('the owner (ADMIN_EMAIL) becomes admin on Google sign-in; anyone else does not', async () => {
  process.env.ADMIN_EMAIL = 'Owner@Gmail.com';
  const r = await google({ name: 'Owner', email: 'owner@gmail.com', sub: 'g3', email_verified: true });
  expect(r.body.user.role).toBe('admin');
  await request(app).get('/api/admin/catalog').set('Authorization', `Bearer ${r.body.token}`).expect(200);
  const other = await google({ name: 'Other', email: 'other@gmail.com', sub: 'g4', email_verified: true });
  expect(other.body.user.role).toBe('user');
  // existing customer account of the owner is promoted on their next Google sign-in
  await User.create({ name: 'Late', email: 'late@gmail.com', password: 'password123' });
  process.env.ADMIN_EMAIL = 'late@gmail.com';
  expect((await google({ name: 'Late', email: 'late@gmail.com', sub: 'g5', email_verified: true })).body.user.role).toBe('admin');
  delete process.env.ADMIN_EMAIL;
});

test('invalid Google token is refused', async () => {
  mockPayload = null;
  const r = await request(app).post('/api/auth/google').send({ credential: 'garbage' });
  expect(r.status).toBe(401);
});
