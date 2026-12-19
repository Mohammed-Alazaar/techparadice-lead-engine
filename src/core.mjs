export function normalizeWebsite(value) {
  if (!value || typeof value !== 'string') return null;
  try {
    const url = new URL(value.startsWith('http') ? value : `https://${value}`);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    return `${url.protocol}//${url.hostname}`;
  } catch {
    return null;
  }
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
  return `Hi${lead.contact_name ? ` ${lead.contact_name}` : ''},\n\nI came across ${name}${city} and took a brief look at your online presence. I noticed ${issues}.\n\nI run TechParadice, where we help growing businesses improve how customers discover and contact them online. I can share a short, no-obligation digital audit with a few practical recommendations.\n\nWould that be useful?\n\nBest,\nTechParadice`;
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
