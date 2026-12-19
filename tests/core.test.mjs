import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOutreachDraft,
  buildOverpassQuery,
  extractOsmLeads,
  normalizeSocialProfile,
  normalizeWebsite,
  scoreLead,
  validateCampaign
} from '../src/core.mjs';

test('normalizeWebsite returns a normalized origin', () => {
  assert.equal(normalizeWebsite('https://www.example.com/path?q=1'), 'https://www.example.com');
  assert.equal(normalizeWebsite('example.com'), 'https://example.com');
  assert.equal(normalizeWebsite('HTTPS://Example.com/contact'), 'https://example.com');
  assert.equal(normalizeWebsite('javascript:alert(1)'), null);
  assert.equal(normalizeWebsite('not a url'), null);
});

test('normalizeSocialProfile accepts handles and full public URLs', () => {
  assert.equal(normalizeSocialProfile('@cafe.example', 'instagram'), 'https://www.instagram.com/cafe.example');
  assert.equal(normalizeSocialProfile('https://www.facebook.com/cafe.example/', 'facebook'), 'https://www.facebook.com/cafe.example');
  assert.equal(normalizeSocialProfile('', 'instagram'), null);
});

test('buildOverpassQuery requires named entities and applies a safe limit', () => {
  const query = buildOverpassQuery(3604479752, '"amenity"="restaurant"', 25);
  assert.match(query, /nwr\["amenity"="restaurant"\]\[name\]/);
  assert.match(query, /out center tags 25;/);
  assert.throws(() => buildOverpassQuery(-1, '"amenity"="restaurant"', 25));
  assert.match(buildOverpassQuery(12, '"amenity"="restaurant"', 500), /out center tags 100;/);
});

test('extractOsmLeads filters unnamed objects before applying the limit', () => {
  const result = extractOsmLeads([
    { type: 'node', id: 1, lat: 25.1, lon: 55.1, tags: { amenity: 'restaurant' } },
    { type: 'way', id: 2, center: { lat: 25.2, lon: 55.2 }, tags: { amenity: 'restaurant' } },
    { type: 'node', id: 3, lat: 25.3, lon: 55.3, tags: { name: 'Cafe One', amenity: 'cafe', phone: '+971500000000', instagram: '@cafe.one' } },
    { type: 'node', id: 3, lat: 25.3, lon: 55.3, tags: { name: 'Cafe One duplicate' } },
    { type: 'way', id: 4, center: { lat: 25.4, lon: 55.4 }, tags: { 'name:en': 'Restaurant Two', website: 'https://example.com/menu' } }
  ], {
    campaignId: 'campaign-1',
    city: 'Dubai',
    country: 'United Arab Emirates',
    category: 'restaurants'
  }, 1);

  assert.equal(result.length, 1);
  assert.equal(result[0].name, 'Cafe One');
  assert.equal(result[0].latitude, 25.3);
  assert.equal(result[0].longitude, 55.3);
  assert.match(result[0].maps_url, /google\.com\/maps/);
  assert.equal(result[0].instagram_url, 'https://www.instagram.com/cafe.one');
});

test('scoreLead prioritizes businesses with weak digital presence', () => {
  const result = scoreLead({ website: null, has_contact: true, phone: '+971500000000' });
  assert.equal(result.score, 40);
  assert.equal(result.tier, 'medium');
  assert.ok(result.reasons.includes('No website detected'));
});

test('scoreLead clamps score and detects poor website performance', () => {
  const result = scoreLead({
    website: 'https://example.com',
    performance_score: 20,
    seo_score: 40,
    has_contact: true,
    phone: '+971500000000'
  });
  assert.equal(result.score, 50);
  assert.equal(result.tier, 'medium');
});

test('buildOutreachDraft creates a personalized, non-pushy message', () => {
  const draft = buildOutreachDraft({
    name: 'Cafe One',
    city: 'Dubai',
    opportunity_reasons: ['Poor mobile performance']
  });
  assert.match(draft, /Cafe One/);
  assert.match(draft, /Dubai/);
  assert.match(draft, /no-obligation digital audit/);
});

test('validateCampaign rejects missing fields and out-of-range limits', () => {
  assert.equal(validateCampaign({}).valid, false);
  assert.equal(validateCampaign({
    name: 'Dubai Restaurants',
    country: 'UAE',
    city: 'Dubai',
    category: 'Restaurants',
    daily_limit: 500
  }).valid, false);
  assert.equal(validateCampaign({
    name: 'Dubai Restaurants',
    country: 'UAE',
    city: 'Dubai',
    category: 'Restaurants',
    daily_limit: 25
  }).valid, true);
});
