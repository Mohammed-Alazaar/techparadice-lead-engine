export function normalizeWebsite(value: string | null | undefined): string | null;
export function scoreLead(lead: {
  website?: string | null;
  performance_score?: number | null;
  seo_score?: number | null;
  phone?: string | null;
  email?: string | null;
  has_contact?: boolean;
}): { score: number; tier: 'low' | 'medium' | 'high'; reasons: string[] };
export function buildOutreachDraft(lead: {
  name?: string | null;
  contact_name?: string | null;
  city?: string | null;
  opportunity_reasons?: string[] | null;
}): string;
export function validateCampaign(input: unknown): {
  valid: boolean;
  errors: string[];
  value: { name: string; country: string; city: string; category: string; daily_limit: number };
};
