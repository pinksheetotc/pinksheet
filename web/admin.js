const $ = (id) => document.getElementById(id);
const loginPanel = $('login-panel');
const overview = $('overview');
const notice = $('notice');
let token = sessionStorage.getItem('pinksheets.admin.token');

function modal(title, message, error = false) {
  $('notice-kind').textContent = error ? 'ACTION REQUIRED' : 'STATUS';
  $('notice-kind').className = error ? 'eyebrow error' : 'eyebrow';
  $('notice-title').textContent = title;
  $('notice-message').textContent = message;
  notice.showModal();
}
function showDashboard(show) {
  loginPanel.hidden = show;
  overview.hidden = !show;
  $('logout').hidden = !show;
}
function money(value, digits = 2) {
  if (value == null) return '—';
  const n = Number(value) / 1e6;
  return Number.isFinite(n) ? '$' + n.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits }) : '—';
}
function hype(wei) {
  if (wei == null) return 'Balance unavailable';
  return `${(Number(wei) / 1e18).toLocaleString(undefined, { maximumFractionDigits: 4 })} HYPE`;
}
function healthCard(name, probe, details = '') {
  const ok = Boolean(probe?.ok);
  const card = document.createElement('article');
  card.className = 'health-card';
  const title = document.createElement('strong'); title.textContent = name;
  const status = document.createElement('span'); status.className = `status ${ok ? 'ok' : 'down'}`; status.textContent = ok ? 'Operational' : 'Unavailable';
  const info = document.createElement('small'); info.textContent = details || probe?.error || 'No health details reported';
  card.append(title, status, info); return card;
}
function render(data) {
  $('updated-at').textContent = `Updated ${new Date(data.generatedAt).toLocaleString()}`;
  $('nav').textContent = money(data.counter.navUsdc);
  $('free-cash').textContent = money(data.counter.freeCashUsdc);
  $('market-count').textContent = `${data.stats.openMarkets} / ${data.stats.configuredMarkets}`;
  $('market-total').textContent = 'Markets accepting new positions';
  $('positions').textContent = Number(data.stats.activePositions).toLocaleString();
  $('trades').textContent = Number(data.stats.indexedTrades).toLocaleString();
  $('orders').textContent = Number(data.stats.openOrders).toLocaleString();

  const services = $('health-cards'); services.replaceChildren();
  services.append(healthCard('API', data.services.api, 'Public API process'));
  services.append(healthCard('Market data', data.services.mark, data.services.mark.ok ? `Robinhood feed age ${Math.round((data.services.mark.body?.robinhoodAgeMs ?? 0) / 1000)}s` : data.services.mark.error));
  const pub = data.services.publisher;
  services.append(healthCard('Publisher', { ok: Boolean(pub?.ready && data.services.mark.ok) }, `${pub?.address ?? 'Not configured'} · ${hype(pub?.balanceWei)}`));
  const keeper = data.services.keeper;
  services.append(healthCard('Keeper', keeper, `${keeper.body?.keeper ?? 'No wallet reported'} · ${hype(keeper.body?.balanceWei)} · ${keeper.body?.sent ?? 0} tx sent`));

  const body = $('markets'); body.replaceChildren();
  for (const market of data.markets) {
    const row = document.createElement('tr');
    const symbol = document.createElement('td'); symbol.textContent = market.symbol;
    const enabled = document.createElement('td'); enabled.textContent = market.enabled ? 'Enabled' : 'Disabled';
    const mark = document.createElement('td'); mark.textContent = market.markStatus ?? 'No mark';
    const canOpen = document.createElement('td');
    const pill = document.createElement('span'); pill.className = `pill ${market.opensAllowed ? 'good' : 'bad'}`; pill.textContent = market.opensAllowed ? 'Allowed' : 'Blocked'; canOpen.append(pill);
    row.append(symbol, enabled, mark, canOpen); body.append(row);
  }
}
async function loadOverview() {
  const response = await fetch('/api/admin/overview', { headers: { authorization: `Bearer ${token}` }, cache: 'no-store' });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) { token = null; sessionStorage.removeItem('pinksheets.admin.token'); showDashboard(false); throw new Error(data.error || 'Session expired. Sign in again.'); }
  if (!response.ok) throw new Error(data.error || `Could not load admin data (${response.status})`);
  render(data);
}

$('notice-close').addEventListener('click', () => notice.close());
$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button'); button.disabled = true;
  try {
    const response = await fetch('/api/admin/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: $('password').value }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Sign-in failed (${response.status})`);
    token = data.token; sessionStorage.setItem('pinksheets.admin.token', token); $('password').value = ''; showDashboard(true);
    await loadOverview(); modal('Signed in', 'Admin session started. The overview is read-only.');
  } catch (error) { modal('Could not sign in', error.message || 'Check the password and try again.', true); }
  finally { button.disabled = false; }
});
$('refresh').addEventListener('click', async () => {
  const button = $('refresh'); button.disabled = true;
  try { await loadOverview(); modal('Data refreshed', 'The dashboard now shows the latest API, database, and Elysium readings.'); }
  catch (error) { modal('Refresh failed', error.message || 'Could not refresh platform data.', true); }
  finally { button.disabled = false; }
});
$('logout').addEventListener('click', () => { token = null; sessionStorage.removeItem('pinksheets.admin.token'); showDashboard(false); modal('Signed out', 'Your admin session has been cleared from this browser tab.'); });

if (token) {
  showDashboard(true);
  loadOverview().catch((error) => modal('Could not load dashboard', error.message || 'Try signing in again.', true));
}
