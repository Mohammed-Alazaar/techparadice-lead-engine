import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOutreachDraft, normalizeWebsite, scoreLead, validateCampaign } from '../src/core.mjs';

test('normalizeWebsite returns a normalized origin', () => {
  assert.equal(normalizeWebsite('https://www.example.com/path?q=1'), 'https://www.example.com');
  assert.equal(normalizeWebsite('example.com'), 'https://example.com');
  assert.equal(normalizeWebsite('javascript:alert(1)'), null);
  assert.equal(normalizeWebsite('not a url'), null);
});

test('scoreLead prioritizes businesses with weak digital presence', () => {
  const result = scoreLead({ website: null, has_contact: true, phone: '+971500000000' });
  assert.equal(result.score, 40);
  assert.equal(result.tier, 'medium');
  assert.ok(result.reasons.includes('No website detected'));
});

test('scoreLead clamps score and detects poor website performance', () => {
  const result = scoreLead({ website: 'https://example.com', performance_score: 20, seo_score: 40, has_contact: true, phone: '+971500000000' });
  assert.equal(result.score, 50);
  assert.equal(result.tier, 'medium');
});

test('buildOutreachDraft creates a personalized, non-pushy message', () => {
  const draft = buildOutreachDraft({ name: 'Cafe One', city: 'Dubai', opportunity_reasons: ['Poor mobile performance'] });
  assert.match(draft, /Cafe One/);
  assert.match(draft, /Dubai/);
  assert.match(draft, /no-obligation digital audit/);
});

test('validateCampaign rejects missing fields and out-of-range limits', () => {
  assert.equal(validateCampaign({}).valid, false);
  assert.equal(validateCampaign({ name: 'Dubai Restaurants', country: 'UAE', city: 'Dubai', category: 'Restaurants', daily_limit: 500 }).valid, false);
  assert.equal(validateCampaign({ name: 'Dubai Restaurants', country: 'UAE', city: 'Dubai', category: 'Restaurants', daily_limit: 25 }).valid, true);
});
