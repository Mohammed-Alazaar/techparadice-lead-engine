const $ = (selector) => document.querySelector(selector);
let token = sessionStorage.getItem('tp_lead_token') || '';
const headers = () => ({ 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) });
function toast(message) { const el = $('#toast'); el.textContent = message; el.classList.add('show'); setTimeout(() => el.classList.remove('show'), 3200); }
async function request(path, options = {}) {
  const response = await fetch(`/api${path}`, { ...options, headers: { ...headers(), ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}
function escapeHtml(value = '') { return String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function renderLeads(rows, target) {
  if (!rows?.length) { target.innerHTML = '<div class="empty">No leads yet. Start a discovery campaign to find businesses.</div>'; return; }
  target.innerHTML = `<table class="table"><thead><tr><th>BUSINESS</th><th>LOCATION</th><th>WEBSITE</th><th>SCORE</th><th>STATUS</th><th>ACTION</th></tr></thead><tbody>${rows.map(lead => `<tr><td><span class="business-name">${escapeHtml(lead.name)}</span><br><span class="muted">${escapeHtml(lead.category || '')}</span></td><td>${escapeHtml(lead.city || '')}, ${escapeHtml(lead.country || '')}</td><td>${lead.website ? `<a href="${escapeHtml(lead.website)}" target="_blank" rel="noopener" style="color:#aaa">Open ↗</a>` : '<span class="muted">No website</span>'}</td><td><span class="score">${Number(lead.lead_score || 0)}</span> <span class="tier ${escapeHtml(lead.lead_tier || 'low')}">${escapeHtml(lead.lead_tier || 'low')}</span></td><td>${escapeHtml(lead.status || 'new')}</td><td><button class="text-btn draft-btn" data-draft="${escapeHtml(lead.id)}">Draft ↗</button></td></tr>`).join('')}</tbody></table>`;
}
document.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-draft]');
  if (!button) return;
  button.disabled = true;
  try {
    const result = await request(`/leads/${button.dataset.draft}/draft`, { method: 'POST' });
    await navigator.clipboard.writeText(result.draft);
    toast('Personalized outreach draft copied to clipboard. Review it before sending.');
  } catch (error) { toast(error.message || 'Could not create draft.'); }
  finally { button.disabled = false; }
});

async function loadStats() {
  const stats = await request('/stats');
  $('#metric-total').textContent = stats.total_leads;
  $('#metric-qualified').textContent = stats.qualified_leads;
  $('#metric-high').textContent = stats.high_potential;
  $('#metric-campaigns').textContent = stats.active_campaigns;
}
async function loadLeads() {
  const leads = await request('/leads?limit=100');
  renderLeads(leads, $('#recent-leads'));
  renderLeads(leads, $('#all-leads'));
}
async function loadCampaigns() {
  const campaigns = await request('/campaigns');
  const target = $('#campaign-list');
  if (!campaigns.length) { target.innerHTML = '<div class="empty">No campaigns yet. Create your first discovery campaign.</div>'; return; }
  target.innerHTML = `<table class="table"><thead><tr><th>CAMPAIGN</th><th>LOCATION</th><th>CATEGORY</th><th>LIMIT</th><th>STATUS</th><th>LAST RUN</th></tr></thead><tbody>${campaigns.map(c => `<tr><td class="business-name">${escapeHtml(c.name)}</td><td>${escapeHtml(c.city)}, ${escapeHtml(c.country)}</td><td>${escapeHtml(c.category)}</td><td>${c.daily_limit}</td><td><span class="tier high">${escapeHtml(c.status)}</span></td><td>${c.last_run_at ? new Date(c.last_run_at).toLocaleString() : 'Not run yet'}</td></tr>`).join('')}</tbody></table>`;
}
async function refresh() { await Promise.all([loadStats(), loadLeads(), loadCampaigns()]); }
function connect() {
  token = $('#token-input').value.trim();
  if (!token) return toast('Enter your dashboard token first.');
  sessionStorage.setItem('tp_lead_token', token);
  refresh().then(() => { $('#token-panel').classList.add('hidden'); toast('Workspace connected.'); }).catch(err => { sessionStorage.removeItem('tp_lead_token'); token = ''; toast(err.message); });
}
$('#save-token').addEventListener('click', connect);
$('#token-input').addEventListener('keydown', e => { if (e.key === 'Enter') connect(); });
$('#campaign-form').addEventListener('submit', async e => {
  e.preventDefault();

  // Keep a stable reference: e.currentTarget is not reliable after an await.
  const form = e.currentTarget;
  if (form.dataset.submitting === 'true') return;

  const button = e.submitter instanceof HTMLButtonElement
    ? e.submitter
    : form.querySelector('button[type="submit"]');
  const originalButtonHtml = button?.innerHTML ?? '';

  // Lock the form immediately so double-clicks and repeated submits cannot
  // create duplicate campaigns while the request is in progress.
  form.dataset.submitting = 'true';
  if (button) {
    button.disabled = true;
    button.textContent = 'Queueing…';
  }

  try {
    const body = Object.fromEntries(new FormData(form).entries());
    body.daily_limit = Number(body.daily_limit);
    body.category = body.category.toLowerCase().replace(/\s+/g, ' ').trim();

    const result = await request('/campaigns', {
      method: 'POST',
      body: JSON.stringify(body)
    });

    // The API has confirmed creation and queueing. Reset the captured form
    // and report success before attempting any separate dashboard refresh.
    form.reset();
    toast(`Campaign created. Discovery queued (${result.campaign?.name || body.name}).`);

    try {
      await refresh();
    } catch (refreshError) {
      const message = refreshError instanceof Error
        ? refreshError.message
        : 'Unknown refresh error';
      toast(`Campaign created, but the dashboard could not refresh: ${message}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not create campaign.';
    toast(message);
  } finally {
    delete form.dataset.submitting;
    if (button) {
      button.disabled = false;
      button.innerHTML = originalButtonHtml || 'Start discovery <span>↗</span>';
    }
  }
});
document.querySelectorAll('.nav').forEach(button => button.addEventListener('click', () => showView(button.dataset.view)));
document.querySelectorAll('[data-go]').forEach(button => button.addEventListener('click', () => showView(button.dataset.go)));
function showView(name) {
  document.querySelectorAll('.view').forEach(v => v.classList.add('hidden'));
  $(`#${name}-view`).classList.remove('hidden');
  document.querySelectorAll('.nav').forEach(n => n.classList.toggle('active', n.dataset.view === name));
  $('#page-title').textContent = name[0].toUpperCase() + name.slice(1);
  if (token) (name === 'campaigns' ? loadCampaigns() : name === 'leads' ? loadLeads() : refresh()).catch(err => toast(err.message));
}
$('#refresh-leads').addEventListener('click', () => loadLeads().then(() => toast('Leads refreshed.')).catch(e => toast(e.message)));
$('#refresh-campaigns').addEventListener('click', () => loadCampaigns().then(() => toast('Campaigns refreshed.')).catch(e => toast(e.message)));
$('#settings-btn').addEventListener('click', () => { $('#token-panel').classList.remove('hidden'); $('#token-input').value = ''; $('#token-input').focus(); });
if (token) { $('#token-input').value = token; connect(); }
