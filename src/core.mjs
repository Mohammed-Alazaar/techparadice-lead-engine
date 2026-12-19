export function normalizeWebsite(value) {
  if (!value || typeof value !== 'string') return null;
  try {
    const raw = value.trim();
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    return `${url.protocol}//${url.hostname}`;
  } catch {
    return null;
  }
}

export function normalizeSocialProfile(value, platform) {
  if (!value || typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw) return null;
  const host = platform === 'instagram' ? 'www.instagram.com' : 'www.facebook.com';
  try {
    const normalized = /^https?:\/\//i.test(raw)
      ? raw
      : /^(www\.)?(instagram|facebook)\.com\//i.test(raw)
        ? `https://${raw}`
        : `https://${host}/${raw.replace(/^@/, '')}`;
    const url = new URL(normalized);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    return url.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

export function buildOverpassQuery(areaId, tagFilter, limit) {
  const safeAreaId = Number(areaId);
  const safeLimit = Math.max(1, Math.min(100, Math.floor(Number(limit) || 25)));
  if (!Number.isSafeInteger(safeAreaId) || safeAreaId <= 0) {
    throw new Error('A valid OpenStreetMap area ID is required.');
  }
  if (typeof tagFilter !== 'string' || !tagFilter.trim()) {
    throw new Error('A valid OpenStreetMap category filter is required.');
  }
  // Requiring [name] at the data source is important: limiting the raw OSM
  // elements before filtering unnamed objects can otherwise produce 0 leads.
  return `[out:json][timeout:25];area(${safeAreaId})->.searchArea;(nwr[${tagFilter}][name](area.searchArea););out center tags ${safeLimit};`;
}

function osmAddress(tags) {
  const parts = [
    tags['addr:housenumber'],
    tags['addr:street'],
    tags['addr:suburb'],
    tags['addr:city'],
    tags['addr:postcode']
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : null;
}

function coordinate(element) {
  const lat = Number(element.lat ?? element.center?.lat);
  const lon = Number(element.lon ?? element.center?.lon);
  return Number.isFinite(lat) && Number.isFinite(lon) ? { latitude: lat, longitude: lon } : {};
}

export function extractOsmLeads(elements, campaign, limit = 25) {
  const maximum = Math.max(1, Math.min(100, Math.floor(Number(limit) || 25)));
  const unique = new Map();

  for (const element of Array.isArray(elements) ? elements : []) {
    const tags = element?.tags ?? {};
    const name = String(tags.name ?? tags['name:en'] ?? tags.official_name ?? '').trim();
    if (!name || !element?.type || !element?.id) continue;

    const sourceId = `osm:${element.type}:${element.id}`;
    if (unique.has(sourceId)) continue;

    const website = normalizeWebsite(tags.website || tags['contact:website']);
    const phone = tags.phone || tags['contact:phone'] || null;
    const email = tags.email || tags['contact:email'] || null;
    const instagramUrl = normalizeSocialProfile(tags['contact:instagram'] || tags.instagram, 'instagram');
    const facebookUrl = normalizeSocialProfile(tags['contact:facebook'] || tags.facebook, 'facebook');
    const coords = coordinate(element);
    const mapQuery = [name, campaign.city, campaign.country].filter(Boolean).join(', ');
    const score = scoreLead({ website, phone, email, has_contact: Boolean(phone || email) });

    unique.set(sourceId, {
      source_id: sourceId,
      osm_type: element.type,
      osm_id: element.id,
      name,
      address: osmAddress(tags),
      city: campaign.city,
      country: campaign.country,
      category: campaign.category,
      website,
      source_url: `https://www.openstreetmap.org/${element.type}/${element.id}`,
      maps_url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapQuery)}`,
      ...coords,
      phone,
      email,
      instagram_url: instagramUrl,
      facebook_url: facebookUrl,
      lead_score: score.score,
      lead_tier: score.tier,
      opportunity_reasons: score.reasons,
      source: 'openstreetmap',
      campaign_id: campaign.campaignId,
      status: 'new'
    });

    if (unique.size >= maximum) break;
  }

  return [...unique.values()];
}

export function scoreLead(lead) {
  let score = 0;
  const reasons = [];
  if (!lead.website) { score += 30; reasons.push('No website detected'); }
  if (lead.website && typeof lead.performance_score === 'number') {
    if (lead.performance_score < 40) { score += 25; reasons.push('Poor mobile performance'); }
    else if (lead.performance_score < 70) { score += 15; reasons.push('Mobile performance needs improvement'); }
  }
  if (lead.website && lead.seo_score != null && lead.seo_score < 70) {
    score += 15; reasons.push('SEO score needs improvement');
  }
  if (lead.has_contact === true) { score += 10; reasons.push('Public contact details available'); }
  if (lead.website && lead.performance_score == null) { score += 5; reasons.push('Website identified for review'); }
  if (!lead.phone && !lead.email) { score -= 10; reasons.push('No public contact channel found'); }
  score = Math.max(0, Math.min(100, score));
  return { score, tier: score >= 60 ? 'high' : score >= 30 ? 'medium' : 'low', reasons };
}

export function buildOutreachDraft(lead) {
  const name = lead.name || 'your business';
  const city = lead.city ? ` in ${lead.city}` : '';
  const issues = Array.isArray(lead.opportunity_reasons) && lead.opportunity_reasons.length
    ? lead.opportunity_reasons.slice(0, 2).join(' and ').toLowerCase()
    : 'a few opportunities to improve your online visibility';
  return `Hi${lead.contact_name ? ` ${lead.contact_name}` : ''},

I came across ${name}${city} and took a brief look at your online presence. I noticed ${issues}.

I run TechParadice, where we help growing businesses improve how customers discover and contact them online. I can share a short, no-obligation digital audit with a few practical recommendations.

Would that be useful?

Best,
TechParadice`;
}

export function validateCampaign(input) {
  const errors = [];
  const name = String(input?.name ?? '').trim();
  const country = String(input?.country ?? '').trim();
  const city = String(input?.city ?? '').trim();
  const category = String(input?.category ?? '').trim();
  if (!name) errors.push('Campaign name is required.');
  if (!country) errors.push('Country is required.');
  if (!city) errors.push('City is required.');
  if (!category) errors.push('Business category is required.');
  const supported = ['restaurants', 'restaurant', 'cafes', 'clinics', 'healthcare', 'real_estate', 'real estate', 'lawyers', 'accountants', 'professional_services', 'professional services'];
  if (category && !supported.includes(category.toLowerCase())) errors.push('Choose a supported business category.');
  const limit = Number(input?.daily_limit ?? 25);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) errors.push('Daily limit must be an integer between 1 and 100.');
  return { valid: errors.length === 0, errors, value: { name, country, city, category, daily_limit: limit } };
}
