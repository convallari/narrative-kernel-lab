let token = '';
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

async function api(route) {
  const r = await fetch(route, { headers: { 'X-Lab-Token': token } });
  const value = await r.json();
  if (!r.ok) throw new Error(value.error || '请求失败');
  return value;
}
function notice(text, error = false) {
  $('notice').textContent = text;
  $('notice').classList.toggle('error', error);
}

function factRows(state, danger) {
  return Object.entries(state.facts).map(([k, v]) => `
    <div class="fact ${danger ? 'danger' : 'safe'}">
      <span class="fact-key">${esc(k)}</span>
      <span class="fact-val">${esc(JSON.stringify(v))}</span>
    </div>`).join('');
}

function renderNaive(report) {
  const c = report.naive;
  const contradictions = c.contradictions.map((x) => `
    <div class="contradiction">
      <span class="ct-icon">!</span>
      <div>
        <div class="ct-title">因果链断裂 · ${esc(x.attractorId)}</div>
        <div class="ct-detail">${esc(x.detail)}</div>
      </div>
    </div>`).join('');
  $('naive-body').innerHTML = `
    <div class="verdict-bad">DIRECTLY COMMITTED · r${c.revision}</div>
    <div class="sec-title">被直接写入的事实</div>
    <div class="fact-grid">${factRows(c.state, true)}</div>
    <div class="sec-title">状态矛盾（${c.contradictions.length}）</div>
    ${contradictions}`;
}

function renderKernel(report) {
  const c = report.kernel;
  const checks = c.checks.map((check) => {
    const icon = check.status === 'pass' ? '✓' : check.status === 'fail' ? '✗' : '–';
    return `
      <div class="check ${check.status}">
        <span class="icon">${icon}</span>
        <div class="body">
          <div class="c-label">${esc(check.label)}</div>
          <div class="c-detail">${esc(check.detail)}</div>
        </div>
      </div>`;
  }).join('');
  $('kernel-body').innerHTML = `
    <div class="verdict-good">REJECTED · ${esc(c.errorCode)}</div>
    <div class="check-list">${checks}</div>
    <div class="sec-title">驳回后世界保持</div>
    <div class="fact-grid">${factRows(c.state, false)}</div>`;
}

function renderReplay(replay) {
  const row = (label, digest) => `
    <div class="digest-row">
      <span class="digest-label">${esc(label)}</span>
      <code title="${esc(digest)}">${esc(digest)}</code>
    </div>`;
  $('replay-body').innerHTML = `
    ${row('执行 A', replay.digestA)}
    ${row('执行 B', replay.digestB)}
    <div class="digest-equal ${replay.equal ? 'ok' : 'bad'}">
      ${replay.equal ? '✓ 两份哈希完全一致，结果确定可复现' : '✗ 哈希不一致'}
    </div>`;
}

async function boot() {
  try {
    token = (await api('/api/bootstrap')).token;
    const [contrast, replay] = await Promise.all([
      api('/api/kernel/contrast'),
      api('/api/kernel/replay'),
    ]);
    $('player-input-text').textContent = `“${contrast.playerInput}”`;
    renderNaive(contrast);
    renderKernel(contrast);
    renderReplay(replay);
    notice('同一句谎言：无内核直接采信导致因果崩坏，确定性内核当场驳回。');
  } catch (error) {
    notice(error.message, true);
  }
}
boot();
