const $ = (selector) => document.querySelector(selector);
let token = sessionStorage.getItem('tp_lead_token') || '';
let campaignPollTimer = null;
const headers = () => ({ 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) });

function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 4200);
}

async function request(path, options = {}) {
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: { ...headers(), ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const details = Array.isArray(data.details) ? data.details.join(' ') : '';
    throw new Error([data.error || `Request failed (${response.status})`, details].filter(Boolean).join(' '));
  }
  return data;
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function externalLink(url, label) {
  if (!url) return '';
  return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" style="color:#aaa">${label}</a>`;
}

function renderLeads(rows, target) {
  if (!rows?.length) {
    target.innerHTML = '<div class="empty">No leads yet. Start a discovery campaign to find businesses.</div>';
    return;
  }

  target.innerHTML = `<table class="table"><thead><tr>
    <th>BUSINESS</th><th>LOCATION</th><th>ONLINE PRESENCE</th><th>SCORE</th><th>STATUS</th><th>ACTION</th>
  </tr></thead><tbody>${rows.map(lead => {
    const contacts = [
      lead.phone ? escapeHtml(lead.phone) : '',
      lead.email ? escapeHtml(lead.email) : ''
    ].filter(Boolean).join(' · ');
    const socials = [
      externalLink(lead.instagram_url, 'Instagram ↗'),
      externalLink(lead.facebook_url, 'Facebook ↗')
    ].filter(Boolean).join(' · ');
    const online = [
      externalLink(lead.website, 'Website ↗'),
      socials
    ].filter(Boolean).join('<br>');
    const location = [
      `${escapeHtml(lead.city || '')}, ${escapeHtml(lead.country || '')}`,
      externalLink(lead.maps_url, 'Google Maps ↗'),
      lead.address ? escapeHtml(lead.address) : ''
    ].filter(Boolean).join('<br>');
    return `<tr>
      <td><span class="business-name">${escapeHtml(lead.name)}</span><br><span class="muted">${escapeHtml(lead.category || '')}</span>${contacts ? `<br><span class="muted">${contacts}</span>` : ''}</td>
      <td>${location}</td>
      <td>${online || '<span class="muted">No website/social link mapped</span>'}</td>
      <td><span class="score">${Number(lead.lead_score || 0)}</span> <span class="tier ${escapeHtml(lead.lead_tier || 'low')}">${escapeHtml(lead.lead_tier || 'low')}</span></td>
      <td>${escapeHtml(lead.status || 'new')}${lead.analysis_error ? `<br><span style="color:#fca5a5;white-space:normal">${escapeHtml(lead.analysis_error)}</span>` : ''}</td>
      <td><button class="text-btn draft-btn" data-draft="${escapeHtml(lead.id)}">Draft ↗</button></td>
    </tr>`;
  }).join('')}</tbody></table>`;
}

document.addEventListener('click', async (event) => {
  const runButton = event.target.closest('[data-run]');
  if (runButton) {
    const campaignId = runButton.dataset.run;
    runButton.disabled = true;
    runButton.textContent = 'Queueing…';
    try {
      await request(`/campaigns/${encodeURIComponent(campaignId)}/run`, { method: 'POST' });
      toast('Discovery run queued. Refresh the campaign list to follow its status.');
      await loadCampaigns();
    } catch (error) {
      toast(error.message || 'Could not queue discovery.');
      runButton.disabled = false;
      runButton.textContent = 'Run now ↗';
    }
    return;
  }

  const draftButton = event.target.closest('[data-draft]');
  if (!draftButton) return;
  draftButton.disabled = true;
  try {
    const result = await request(`/leads/${encodeURIComponent(draftButton.dataset.draft)}/draft`, { method: 'POST' });
    await navigator.clipboard.writeText(result.draft);
    toast('Personalized outreach draft copied to clipboard. Review it before sending.');
  } catch (error) {
    toast(error.message || 'Could not create draft.');
  } finally {
    draftButton.disabled = false;
  }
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

function runState(campaign) {
  const status = campaign.last_run_status || 'pending';
  if (status === 'completed') {
    return `Completed · ${Number(campaign.last_discovered_count || 0)} leads`;
  }
  if (status === 'pending') return 'Not run yet';
  return status.replaceAll('_', ' ');
}

async function loadCampaigns() {
  const campaigns = await request('/campaigns');
  const target = $('#campaign-list');
  if (!campaigns.length) {
    target.innerHTML = '<div class="empty">No campaigns yet. Create your first discovery campaign.</div>';
    return;
  }

  target.innerHTML = `<table class="table"><thead><tr>
    <th>CAMPAIGN</th><th>LOCATION</th><th>CATEGORY</th><th>LIMIT</th><th>STATUS</th><th>LAST RUN</th><th>ERROR</th><th>ACTION</th>
  </tr></thead><tbody>${campaigns.map(campaign => {
    const lastRun = campaign.last_run_at
      ? new Date(campaign.last_run_at).toLocaleString()
      : runState(campaign);
    return `<tr>
      <td class="business-name">${escapeHtml(campaign.name)}</td>
      <td>${escapeHtml(campaign.city)}, ${escapeHtml(campaign.country)}</td>
      <td>${escapeHtml(campaign.category)}</td>
      <td>${Number(campaign.daily_limit || 0)}</td>
      <td><span class="tier high">${escapeHtml(campaign.status)}</span></td>
      <td>${escapeHtml(lastRun)}<br><span class="muted">${escapeHtml(runState(campaign))}</span></td>
      <td style="white-space:normal;max-width:260px;color:#fca5a5">${escapeHtml(campaign.last_run_error || '')}</td>
      <td><button class="text-btn" data-run="${escapeHtml(campaign.id)}">Run now ↗</button></td>
    </tr>`;
  }).join('')}</tbody></table>`;

  const hasPendingRun = campaigns.some(campaign =>
    ['queued', 'running', 'retrying'].includes(campaign.last_run_status)
  );
  clearTimeout(campaignPollTimer);
  if (hasPendingRun && token) {
    campaignPollTimer = setTimeout(async () => {
      try {
        await Promise.all([loadCampaigns(), loadLeads(), loadStats()]);
      } catch (error) {
        toast(error.message || 'Could not refresh discovery status.');
      }
    }, 6000);
  }
}

async function refresh() {
  await Promise.all([loadStats(), loadLeads(), loadCampaigns()]);
}

function connect() {
  token = $('#token-input').value.trim();
  if (!token) return toast('Enter your dashboard token first.');
  sessionStorage.setItem('tp_lead_token', token);
  refresh().then(() => {
    $('#token-panel').classList.add('hidden');
    toast('Workspace connected.');
  }).catch(error => {
    sessionStorage.removeItem('tp_lead_token');
    token = '';
    toast(error.message);
  });
}

$('#save-token').addEventListener('click', connect);
$('#token-input').addEventListener('keydown', event => {
  if (event.key === 'Enter') connect();
});

$('#campaign-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  if (form.dataset.submitting === 'true') return;

  const button = event.submitter instanceof HTMLButtonElement
    ? event.submitter
    : form.querySelector('button[type="submit"]');
  const originalButtonHtml = button?.innerHTML ?? '';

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

    form.reset();
    toast(`Campaign created and queued: ${result.campaign?.name || body.name}.`);

    try {
      await refresh();
    } catch (refreshError) {
      toast(`Campaign created, but dashboard refresh failed: ${refreshError.message || 'Unknown error'}`);
    }
  } catch (error) {
    toast(error.message || 'Could not create campaign.');
  } finally {
    delete form.dataset.submitting;
    if (button) {
      button.disabled = false;
      button.innerHTML = originalButtonHtml || 'Start discovery <span>↗</span>';
    }
  }
});

document.querySelectorAll('.nav').forEach(button =>
  button.addEventListener('click', () => showView(button.dataset.view))
);
document.querySelectorAll('[data-go]').forEach(button =>
  button.addEventListener('click', () => showView(button.dataset.go))
);

function showView(name) {
  document.querySelectorAll('.view').forEach(view => view.classList.add('hidden'));
  const target = `#${name}-view`;
  $(target)?.classList.remove('hidden');
  document.querySelectorAll('.nav').forEach(nav =>
    nav.classList.toggle('active', nav.dataset.view === name)
  );
  $('#page-title').textContent = name[0].toUpperCase() + name.slice(1);
  if (token) {
    (name === 'campaigns' ? loadCampaigns() : name === 'leads' ? loadLeads() : refresh())
      .catch(error => toast(error.message));
  }
}

$('#refresh-leads').addEventListener('click', () =>
  loadLeads().then(() => toast('Leads refreshed.')).catch(error => toast(error.message))
);
$('#refresh-campaigns').addEventListener('click', () =>
  loadCampaigns().then(() => toast('Campaigns refreshed.')).catch(error => toast(error.message))
);
$('#settings-btn').addEventListener('click', () => {
  $('#token-panel').classList.remove('hidden');
  $('#token-input').value = '';
  $('#token-input').focus();
});

if (token) {
  $('#token-input').value = token;
  connect();
}
