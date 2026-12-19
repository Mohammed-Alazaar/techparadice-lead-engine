export type LeadScore = {
  score: number;
  tier: 'low' | 'medium' | 'high';
  reasons: string[];
};

export type CampaignInput = {
  name: string;
  country: string;
  city: string;
  category: string;
  daily_limit: number;
};

export type CampaignValidation = {
  valid: boolean;
  errors: string[];
  value: CampaignInput;
};

export function normalizeWebsite(value: unknown): string | null;
export function normalizeSocialProfile(value: unknown, platform: 'instagram' | 'facebook'): string | null;
export function buildOverpassQuery(areaId: number, tagFilter: string, limit: number): string;
export function extractOsmLeads(
  elements: unknown[],
  campaign: { campaignId: string; city: string; country: string; category: string },
  limit?: number
): Array<Record<string, unknown>>;
export function scoreLead(lead: Record<string, any>): LeadScore;
export function buildOutreachDraft(lead: Record<string, any>): string;
export function validateCampaign(input: unknown): CampaignValidation;
