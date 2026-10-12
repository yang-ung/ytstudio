const $ = sel => document.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtSec = s => (s >= 60 ? `${Math.floor(s / 60)}분 ${Math.round(s % 60)}초` : `${Math.round(s)}초`);

const ROLE_LABELS = {
  hook: '도입', item: '항목', cta: '마무리', intro: '소개', summary: '정리', point: '핵심', beat: '전개', twist: '반전',
  outro: '여운', fact: '사실', outlook: '전망', background: '배경', pro: '장점', con: '단점', verdict: '결론', question: '문제', answer: '정답',
  preview: '미리보기', rehook: '장 시작', body: '본문', payoff: '보상', cliff: '끊기', meaning: '의미', detail: '세부', score: '점수 체크',
};
const DEVICE_LABELS = {
  hook: '훅', 'open-loop': '열린 고리', payoff: '보상', 'pattern-interrupt': '전환', stakes: '판돈', specificity: '구체성',
  contrast: '대비', preview: '미리보기', rehook: '리훅', cliffhanger: '끊기', 'loop-ending': '루프 엔딩', cta: '행동 요청',
};
const SCORE_LABELS = { hook: '훅', curiosity: '궁금증', specificity: '구체성', pacing: '속도·전환', payoff: '보상', spoken: '입말', accuracy: '사실 신중' };
const STATUS_LABELS = { idle: '대기', running: '작업 중', error: '오류', done: '완료' };

const state = { status: null, templates: [], projects: [], current: null, view: 'new', draft: { templateId: null, format: 'short' }, poll: null, dirty: false };

async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, {
    ...opts,
    headers: opts.body && !(opts.body instanceof Blob) ? { 'Content-Type': 'application/json' } : opts.headers,
    body: opts.body && !(opts.body instanceof Blob) ? JSON.stringify(opts.body) : opts.body,
  });
  if (res.status === 401) { location.href = '/login.html'; throw new Error('로그인이 필요합니다.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `요청 실패(${res.status})`);
  return data;
}

function toast(message) {
  alert(message);
}

async function loadProjects() {
  state.projects = await api('/projects');
  renderList();
}

function renderStatus() {
  const s = state.status;
  if (!s) return;
  $('#status').innerHTML = [
    `<span class="chip ${s.codexLogin ? 'on' : 'off'}">대본: ${esc(s.llm)}${s.model && s.model !== 'mock' ? ` · ${esc(s.model)}` : ''}</span>`,
    `<span class="chip ${s.image.startsWith('없음') ? 'off' : 'on'}">이미지: ${esc(s.image)}</span>`,
    `<span class="chip on">음성: ${esc(s.tts)}</span>`,
  ].join('');
}

function renderList() {
  $('#project-list').innerHTML = state.projects.map(p => `
    <li data-id="${p.id}" class="${state.current?.id === p.id ? 'active' : ''}">
      <span class="t">${esc(p.title)}</span>
      <span class="m">${p.format === 'short' ? '숏폼' : '롱폼'} · ${esc(templateName(p.templateId))} · ${p.running ? '작업 중' : esc(STATUS_LABELS[p.status] || p.status)}</span>
    </li>`).join('') || '<li class="muted">아직 영상이 없습니다.</li>';
}

const templateName = id => state.templates.find(t => t.id === id)?.name || id;

/* ---------- 새 영상 ---------- */
function renderNew() {
  state.view = 'new';
  state.current = null;
  renderList();
  const d = state.draft;
  const t = state.templates.find(x => x.id === d.templateId);
  if (t && !t.formats[d.format]) d.format = Object.keys(t.formats)[0];
  $('#main').innerHTML = `
    <h2>새 영상</h2>
    <div class="sub">템플릿을 고르고 주제를 넣으면 대본부터 렌더까지 만듭니다. 장면은 나중에 고칠 수 있어요.</div>
    <div class="tgrid">${state.templates.map(x => `
      <button class="tcard ${x.id === d.templateId ? 'sel' : ''}" data-template="${x.id}">
        <b>${esc(x.name)}</b><small>${esc(x.description)}</small>
      </button>`).join('')}
    </div>
    <div class="form">
      <div class="row">
        <div class="seg">${['short', 'long'].map(f => `<button data-format="${f}" class="${d.format === f ? 'sel' : ''}" ${t && !t.formats[f] ? 'disabled' : ''}>${f === 'short' ? '숏폼 9:16' : '롱폼 16:9'}</button>`).join('')}</div>
        <span class="muted">${t?.formats[d.format] ? `목표 ${t.formats[d.format].targetSec.map(fmtSec).join('~')} · 장면 ${t.formats[d.format].scenes}개${t.formats[d.format].chapters ? ` · ${t.formats[d.format].chapters}장` : ''}` : '템플릿을 고르세요'}</span>
      </div>
      <label for="topic">주제</label>
      <input id="topic" maxlength="200" placeholder="예: 잠이 잘 오는 습관" value="${esc(d.topic || '')}">
      <label for="notes">요청 사항 (선택)</label>
      <input id="notes" maxlength="2000" placeholder="예: 직장인 대상, 과학적 근거 위주" value="${esc(d.notes || '')}">
      <label for="source">자료 ${t?.requiresSource ? '(필수: 기사 본문 등)' : '(선택: 참고할 글을 붙여 넣기)'}</label>
      <textarea id="source" rows="5" maxlength="20000">${esc(d.source || '')}</textarea>
      <div class="row end" style="margin-top:12px">
        <button id="create-script" ${t ? '' : 'disabled'}>기획·대본까지만</button>
        <button id="create-all" class="primary" ${t ? '' : 'disabled'}>끝까지 만들기</button>
      </div>
    </div>`;
  for (const id of ['topic', 'notes', 'source']) $(`#${id}`).addEventListener('input', e => { d[id] = e.target.value; });
}

async function createProject(through) {
  const d = state.draft;
  try {
    const p = await api('/projects', { method: 'POST', body: { templateId: d.templateId, format: d.format, topic: d.topic, notes: d.notes, source: d.source, through } });
    state.draft = { templateId: d.templateId, format: d.format };
    await loadProjects();
    openProject(p.id);
  } catch (e) { toast(e.message); }
}

/* ---------- 프로젝트 ---------- */
async function openProject(id) {
  state.view = 'project';
  state.dirty = false;
  state.current = await api(`/projects/${id}`);
  renderList();
  renderProject();
  schedulePoll();
}

function schedulePoll() {
  clearTimeout(state.poll);
  if (!state.current?.running) return;
  state.poll = setTimeout(async () => {
    if (state.view !== 'project' || !state.current) return;
    const p = await api(`/projects/${state.current.id}`).catch(() => null);
    if (!p) return;
    const changed = p.updatedAt !== state.current.updatedAt || p.running !== state.current.running;
    state.current = p;
    if (changed && !state.dirty) { renderProject(); loadProjects(); }
    schedulePoll();
  }, 1500);
}

function stepClass(p, step) {
  const steps = state.status.steps;
  const i = steps.indexOf(step), cur = steps.indexOf(p.step);
  if (p.status === 'error' && step === p.step) return 'err';
  if (p.running && step === p.step) return 'now';
  if (p.status === 'done' || i < cur || (i === cur && p.status === 'idle')) return 'done';
  return '';
}

function renderProject() {
  const p = state.current;
  const busy = p.running;
  const scenes = p.data.scenes || [];
  const total = scenes.reduce((a, s) => a + (s.voice?.durationSec || 0), 0);
  const warnings = [...new Set(scenes.flatMap(s => [...(s.visual?.warnings || []), ...(s.shots || []).flatMap(sh => sh.visual?.warnings || [])]))];
  $('#main').innerHTML = `
    <div class="row" style="justify-content:space-between">
      <div style="flex:1;min-width:240px">
        <input id="title" value="${esc(p.data.title || p.topic)}" ${busy ? 'disabled' : ''} style="font-size:18px;font-weight:600">
      </div>
      <button id="delete" class="small" ${busy ? 'disabled' : ''}>삭제</button>
    </div>
    <div class="sub" style="margin-top:6px">${esc(templateName(p.templateId))} · ${p.format === 'short' ? '숏폼 9:16' : '롱폼 16:9'} · 주제: ${esc(p.topic)}${total ? ` · 길이 ${fmtSec(total)}` : ''}</div>
    <div class="steps">${state.status.steps.map(s => `<span class="step ${stepClass(p, s)}">${esc(state.status.stepLabels[s])}</span>`).join('')}
      ${busy ? '<span class="muted">작업 중… 화면을 닫아도 계속됩니다.</span>' : ''}</div>
    ${p.error ? `<div class="alert">${esc(p.error)}</div>` : ''}
    ${warnings.map(w => `<div class="note">${esc(w)}</div>`).join('')}
    <div class="row">
      <button data-run="plan" data-fresh="1" ${busy ? 'disabled' : ''}>각도부터 새로</button>
      <button data-run="plan" ${busy || !p.data.plan ? 'disabled' : ''}>설계부터 다시</button>
      <button data-run="script" ${busy || !p.data.plan ? 'disabled' : ''}>대본부터 다시</button>
      <button data-run="voice" ${busy || !scenes.length ? 'disabled' : ''}>음성부터 다시</button>
      <button data-run="visuals" ${busy || !scenes.length ? 'disabled' : ''}>그림부터 다시</button>
      <button data-steps="render,package" ${busy || !scenes.length ? 'disabled' : ''}>렌더·패키징</button>
      <span style="flex:1"></span>
      <button id="save" class="primary" ${busy || !scenes.length ? 'disabled' : ''}>수정 저장</button>
    </div>
    ${resultHtml(p)}
    ${planHtml(p, busy)}
    ${reviewHtml(p)}
    <div class="section"><h3>장면 ${scenes.length}개</h3>
      <div class="scenes">${scenesHtml(p, busy) || '<div class="muted">대본을 만드는 중입니다.</div>'}</div>
    </div>`;
}

function planHtml(p, busy) {
  const plan = p.data.plan;
  if (!plan) return '';
  return `
  <div class="section"><h3>기획</h3>
    ${plan.promise ? `<div><b>시청자 약속</b> · ${esc(plan.promise)}</div>` : ''}
    ${plan.loops?.length ? `<div class="muted" style="margin-top:4px">열린 고리: ${plan.loops.map(l => `<span class="badge">${esc(l.id)}</span> ${esc(l.question)}`).join(' · ')}</div>` : ''}
    <div class="angles">${plan.angles.map((a, i) => `
      <div class="angle ${i === plan.chosen ? 'sel' : ''}">
        <div class="row" style="justify-content:space-between"><b>${i === plan.chosen ? '✓ 선택' : `후보 ${i + 1}`}</b>
          ${i === plan.chosen ? '' : `<button class="small" data-angle="${i}" ${busy ? 'disabled' : ''}>이 각도로</button>`}</div>
        <div class="hookline">“${esc(a.hook)}”</div>
        <small>약속: ${esc(a.promise)}</small><small>제목: ${esc(a.titleIdea)} · 썸네일: ${esc(a.thumbnailIdea)}</small>
        ${a.why ? `<small class="muted">${esc(a.why)}</small>` : ''}
      </div>`).join('')}</div>
    ${plan.pickReason ? `<div class="muted" style="margin-top:6px">자동 선택 이유: ${esc(plan.pickReason)}</div>` : ''}
  </div>`;
}

function reviewHtml(p) {
  const r = p.data.review;
  if (!r) return '';
  const fails = r.checks.filter(c => c.level === 'fail'), warns = r.checks.filter(c => c.level === 'warn');
  return `
  <div class="section"><h3>검수</h3>
    <div class="scores">${Object.entries(r.scores).map(([k, v]) => `
      <div class="score"><span>${esc(SCORE_LABELS[k] || k)}</span><div class="bar"><i style="width:${v * 20}%" class="${v <= 2 ? 'low' : v >= 4 ? 'high' : ''}"></i></div><b>${v}</b></div>`).join('')}</div>
    ${r.summary ? `<div style="margin-top:8px">${esc(r.summary)}</div>` : ''}
    ${r.rounds?.length ? `<div class="muted">고쳐 쓰기 ${r.rounds.length}회 · 대상 ${r.rounds.map(x => x.targets.join(', ')).join(' / ')}</div>` : ''}
    ${[...fails, ...warns].map(c => `<div class="${c.level === 'fail' ? 'alert' : 'note'}">${c.sceneId ? `<b>${esc(c.sceneId)}</b> ` : ''}${esc(c.message)}</div>`).join('')}
    ${r.issues.map(x => `<div class="note"><b>${esc(x.sceneId)}</b> ${esc(x.problem)} → ${esc(x.fix)}</div>`).join('')}
  </div>`;
}

function scenesHtml(p, busy) {
  const scenes = p.data.scenes || [];
  let html = '', chapter = null;
  scenes.forEach((s, i) => {
    if (s.chapter && s.chapter !== chapter) {
      chapter = s.chapter;
      html += `<div class="chapter">${s.chapter}장${s.beat?.chapterTitle ? ` · ${esc(s.beat.chapterTitle)}` : ''}</div>`;
    } else if (!s.chapter && chapter !== null && i > 0 && scenes[i - 1].chapter) { chapter = null; html += '<div class="chapter">마무리</div>'; }
    html += sceneHtml(p, s, busy);
  });
  return html;
}

function sceneHtml(p, s, busy) {
  const role = ROLE_LABELS[s.role] || s.role;
  return `
  <div class="scene ${p.format}" data-scene="${s.id}">
    <div>
      ${(s.visual?.url || s.shots?.find(x => x.visual?.url)?.visual.url) ? `<img class="thumb" src="${esc(s.visual?.url || s.shots.find(x => x.visual?.url).visual.url)}" alt="">` : '<div class="thumb"></div>'}
      <div class="row" style="margin-top:6px;gap:4px">
        <button class="small" data-redo="visual" ${busy ? 'disabled' : ''}>그림 다시</button>
        <button class="small" data-upload ${busy ? 'disabled' : ''}>올리기</button>
      </div>
    </div>
    <div>
      <div class="head">
        <span class="badge role">${esc(role)}${s.count > 1 ? ` ${s.index}/${s.count}` : ''}</span>
        <span class="badge">목표 ${s.targetSec}초</span>
        ${s.voice ? `<span class="badge">실제 ${fmtSec(s.voice.durationSec)}</span>` : '<span class="badge">음성 없음</span>'}
        ${s.visual?.kind === 'upload' ? '<span class="badge">올린 그림</span>' : ''}
        ${(s.beat?.device || []).map(d => `<span class="badge dev">${esc(DEVICE_LABELS[d] || d)}</span>`).join('')}
        ${(s.beat?.opens || []).map(x => `<span class="badge open">${esc(x)} 열기</span>`).join('')}
        ${(s.beat?.closes || []).map(x => `<span class="badge close">${esc(x)} 닫기</span>`).join('')}
      </div>
      ${s.beat ? `<div class="beat"><span>목적</span> ${esc(s.beat.purpose)} <span>시청자 질문</span> ${esc(s.beat.viewerQuestion)}</div>` : ''}
      <textarea data-field="narration" rows="2" ${busy ? 'disabled' : ''}>${esc(s.narration)}</textarea>
      <div class="grid2">
        <input data-field="overlayText" placeholder="화면 글자" value="${esc(s.overlayText)}" ${busy ? 'disabled' : ''}>
        <input data-field="visualPrompt" placeholder="그림 묘사" value="${esc(s.visualPrompt)}" ${busy ? 'disabled' : ''}>
      </div>
      ${s.shots?.length ? `<div class="shots">${s.shots.map(sh => `
        <div class="shot ${sh.frames === 0 ? 'unused' : ''}" title="${esc([sh.prompt, sh.camera].filter(Boolean).join(' · '))}">
          ${sh.visual?.url ? `<img src="${esc(sh.visual.url)}" alt="">` : '<div class="ph"></div>'}
          <small>${sh.kind === 'card' ? `카드 ${esc(sh.text)}` : '그림'}${sh.durationSec ? ` · ${sh.durationSec.toFixed(1)}초` : ''}</small>
        </div>`).join('')}</div>` : ''}
      <div class="row" style="margin-top:6px">
        ${s.voice?.url ? `<audio controls preload="none" src="${esc(s.voice.url)}"></audio>` : ''}
        <button class="small" data-redo="voice" ${busy ? 'disabled' : ''}>음성 다시</button>
      </div>
    </div>
  </div>`;
}

function resultHtml(p) {
  const r = p.data.render, k = p.data.package;
  if (!r && !k) return '';
  return `
  <div class="result">
    <div>${r?.url ? `<video controls src="${esc(r.url)}"></video><div class="row" style="margin-top:6px"><a href="${esc(r.url)}" download="ytstudio-${p.id}.mp4"><button class="small">MP4 내려받기</button></a><span class="muted">${r.width}×${r.height} · ${fmtSec(r.durationSec)}${r.music ? ' · BGM' : ''}</span></div>` : '<div class="muted">렌더 전입니다.</div>'}</div>
    <div class="pkg">${k ? `
      <h3>제목 후보</h3><ul>${k.titles.map(t => `<li>${esc(t)} <button class="small" data-copy="${esc(t)}">복사</button></li>`).join('')}</ul>
      <h3>설명</h3><textarea rows="4" readonly>${esc(k.description)}</textarea>
      <h3>태그</h3><div class="muted">${k.tags.map(esc).join(', ')}</div>
      ${k.thumbnailUrl ? `<h3 style="margin-top:10px">썸네일</h3><img src="${esc(k.thumbnailUrl)}" alt="썸네일">` : ''}` : '<div class="muted">패키징 전입니다.</div>'}
    </div>
  </div>`;
}

function collectEdits() {
  return [...document.querySelectorAll('[data-scene]')].map(el => ({
    id: el.dataset.scene,
    narration: el.querySelector('[data-field="narration"]').value,
    overlayText: el.querySelector('[data-field="overlayText"]').value,
    visualPrompt: el.querySelector('[data-field="visualPrompt"]').value,
  }));
}

async function saveEdits() {
  const p = state.current;
  state.current = await api(`/projects/${p.id}`, { method: 'PATCH', body: { title: $('#title').value, scenes: collectEdits() } });
  state.dirty = false;
  await loadProjects();
}

async function run(body) {
  try {
    if (state.dirty) await saveEdits();
    state.current = await api(`/projects/${state.current.id}/run`, { method: 'POST', body });
    renderProject();
    schedulePoll();
  } catch (e) { toast(e.message); }
}

function pickFile() {
  return new Promise(resolve => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/png,image/jpeg,image/webp' });
    input.onchange = () => resolve(input.files[0] || null);
    input.click();
  });
}

/* ---------- 이벤트 ---------- */
document.addEventListener('click', async e => {
  const el = e.target.closest('button, li[data-id]');
  if (!el) return;
  try {
    if (el.id === 'new-btn') return renderNew();
    if (el.id === 'logout') { await api('/logout', { method: 'POST' }); location.href = '/login.html'; return; }
    if (el.matches('li[data-id]')) {
      if (state.dirty && !confirm('저장하지 않은 수정이 있습니다. 이동할까요?')) return;
      return openProject(Number(el.dataset.id));
    }
    if (el.dataset.template) { state.draft.templateId = el.dataset.template; return renderNew(); }
    if (el.dataset.format) { state.draft.format = el.dataset.format; return renderNew(); }
    if (el.id === 'create-script') return createProject('script');
    if (el.id === 'create-all') return createProject('all');
    if (el.id === 'save') { await saveEdits(); return renderProject(); }
    if (el.id === 'delete') {
      if (!confirm('이 영상을 삭제할까요? 만든 파일은 data 폴더에 남습니다.')) return;
      await api(`/projects/${state.current.id}`, { method: 'DELETE' });
      await loadProjects();
      return renderNew();
    }
    if (el.dataset.run) return run({ from: el.dataset.run, freshAngles: Boolean(el.dataset.fresh) });
    if (el.dataset.angle) {
      state.current = await api(`/projects/${state.current.id}/angle`, { method: 'POST', body: { index: Number(el.dataset.angle) } });
      renderProject(); return schedulePoll();
    }
    if (el.dataset.steps) return run({ steps: el.dataset.steps.split(',') });
    if (el.dataset.copy) { await navigator.clipboard.writeText(el.dataset.copy); el.textContent = '복사됨'; return; }
    const sceneEl = el.closest('[data-scene]');
    if (sceneEl && el.dataset.redo) {
      if (state.dirty) await saveEdits();
      el.disabled = true; el.textContent = '만드는 중…';
      state.current = await api(`/projects/${state.current.id}/scenes/${sceneEl.dataset.scene}/${el.dataset.redo}`, { method: 'POST' });
      return renderProject();
    }
    if (sceneEl && el.hasAttribute('data-upload')) {
      const file = await pickFile();
      if (!file) return;
      if (state.dirty) await saveEdits();
      state.current = await api(`/projects/${state.current.id}/scenes/${sceneEl.dataset.scene}/upload`, { method: 'POST', body: file, headers: { 'Content-Type': file.type } });
      return renderProject();
    }
  } catch (err) { toast(err.message); if (state.view === 'project' && state.current) renderProject(); }
});

document.addEventListener('input', e => { if (state.view === 'project' && e.target.closest('[data-scene], #title')) state.dirty = true; });

(async function init() {
  [state.status, state.templates] = await Promise.all([api('/status'), api('/templates')]);
  state.draft.templateId = state.templates[0]?.id || null;
  renderStatus();
  await loadProjects();
  const id = Number(new URLSearchParams(location.search).get('p'));
  if (id) openProject(id); else renderNew();
})();
