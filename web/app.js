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
const OVERLAY_LABELS = { count: '카운트', icons: '아이콘', stamp: '도장', title: '제목', compare: '비교', list: '목록', rank: '순위' };
const MOTION_LABELS = { title: '제목', number: '숫자', list: '목록', compare: '비교', bar: '그래프', rank: '순위', quote: '인용', timeline: '연표' };
const SCORE_LABELS = { hook: '훅', curiosity: '궁금증', specificity: '구체성', pacing: '속도·전환', payoff: '보상', spoken: '입말', accuracy: '사실 신중' };
const STATUS_LABELS = { idle: '대기', running: '작업 중', error: '오류', done: '완료' };

const state = { discover: { data: null, selected: new Set(), suggestions: [], loading: false, suggesting: false, format: 'short', templateId: '', focus: '', category: '' }, status: null, templates: [], projects: [], current: null, view: 'new', draft: { templateId: null, format: 'short' }, poll: null, dirty: false };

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

/* ---------- 설정 ---------- */
const TTS_VOICES = { supertonic: ['F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'M2', 'M3', 'M4', 'M5'], qwen: ['Sohee', 'Vivian', 'Serena', 'Ryan', 'Aiden', 'Eric', 'Dylan'] };
async function renderSettings(msg = '') {
  state.view = 'settings'; state.current = null; renderList();
  const [st, yt] = await Promise.all([api('/settings'), api('/youtube')]);
  const models = st.models[st.video.provider] || [];
  const known = models.some(m => m.id === st.video.model);
  $('#main').innerHTML = `
    <h2>설정</h2>
    <div class="sub">API 키는 이 서버에만 저장되고(본인만 읽기), 화면에는 앞뒤 4자만 보입니다.</div>
    ${msg ? `<div class="note" style="color:var(--ok);border-color:#2b5a46;background:#122a20">${esc(msg)}</div>` : ''}
    <div class="form" style="margin-top:0">
      <h3 style="margin:0 0 6px">API 키</h3>
      <label for="set-fal">fal.ai 키 ${st.hasFal ? `<span class="badge">저장됨 ${esc(st.falKey)}</span>` : '<span class="badge">없음</span>'}</label>
      <div class="row"><input id="set-fal" type="password" autocomplete="off" placeholder="${st.hasFal ? '바꾸려면 새 키 입력' : 'fal.ai 대시보드 → API Keys에서 발급'}" style="flex:1">${st.hasFal ? '<button class="small" data-clear="falKey">지우기</button>' : ''}</div>
      <label for="set-gemini">Google Gemini API 키 (Veo 직접 사용 시) ${st.hasGemini ? `<span class="badge">저장됨 ${esc(st.geminiKey)}</span>` : '<span class="badge">없음</span>'}</label>
      <div class="row"><input id="set-gemini" type="password" autocomplete="off" placeholder="${st.hasGemini ? '바꾸려면 새 키 입력' : 'Google AI Studio에서 발급'}" style="flex:1">${st.hasGemini ? '<button class="small" data-clear="geminiKey">지우기</button>' : ''}</div>
    </div>
    <div class="form">
      <h3 style="margin:0 0 6px">영상 생성 (이미지 → 영상)</h3>
      <div class="muted">켜면 쇼츠마다 움직임이 중요한 샷 몇 개만 AI 사진을 영상으로 바꿉니다. 실패한 샷은 사진 그대로 둡니다.</div>
      <label for="set-provider">공급자</label>
      <select id="set-provider"><option value="none" ${st.video.provider === 'none' ? 'selected' : ''}>끔 (사진만)</option><option value="fal" ${st.video.provider === 'fal' ? 'selected' : ''}>fal.ai</option><option value="gemini" ${st.video.provider === 'gemini' ? 'selected' : ''}>Google Gemini API (Veo)</option><option value="local" ${st.video.provider === 'local' ? 'selected' : ''}>이 Mac (무료, 느림)</option><option value="comfyui" ${st.video.provider === 'comfyui' ? 'selected' : ''}>윈도우 PC · ComfyUI (무료, GPU)</option></select>
      ${st.video.provider === 'comfyui' ? `<label for="set-comfy">ComfyUI 주소</label><div class="row"><input id="set-comfy" placeholder="http://192.168.0.10:8188" value="${esc(st.video.comfyUrl || '')}" style="flex:1"><button class="small" id="comfy-check">연결 확인</button></div><div class="muted" id="comfy-status">PC가 꺼져 있으면 이 Mac의 LTX로 대신 만듭니다.</div>` : ''}
      ${st.video.provider !== 'none' ? `
      <label for="set-model">모델</label>
      <select id="set-model">${models.map(m => `<option value="${esc(m.id)}" ${m.id === st.video.model ? 'selected' : ''}>${esc(m.name)} · ${esc(m.price)}</option>`).join('')}<option value="__custom" ${known ? '' : 'selected'}>직접 입력</option></select>
      <input id="set-model-custom" placeholder="모델 주소 (예: fal-ai/...)" value="${known ? '' : esc(st.video.model)}" style="margin-top:6px;${known ? 'display:none' : ''}">` : ''}
      <label for="set-max">쇼츠 한 편당 영상 샷 수</label>
      <input id="set-max" type="number" min="0" max="12" value="${st.video.maxShots}" style="width:120px">
      <div class="muted" style="margin-top:4px">${st.video.provider === 'fal' && st.video.model.includes('hailuo') ? `예상 비용: 쇼츠 1편 약 $${(0.19 * st.video.maxShots).toFixed(2)}` : '비용은 모델 요금 × 샷 수'}</div>
    </div>
    <div class="form">
      <h3 style="margin:0 0 6px">음성</h3>
      <div class="muted">모두 이 Mac에서 도는 무료 모델입니다. 샘플 비교의 "음성 비교"에서 들어 보고 고르세요. 바꾸면 다음에 만드는 영상부터 적용됩니다.</div>
      <label for="set-tts">모델</label>
      <select id="set-tts">${[['', '기본 (MeloTTS)'], ['voxcpm', 'VoxCPM2 · 자연스러움·말투 지시 · 상업 이용 가능'], ['fish', 'Fish Audio S2 · 자연스러움·감정 (상업 이용은 별도 라이선스)'], ['supertonic', 'Supertonic 3 · 빠름'], ['qwen', 'Qwen3-TTS · 기본 화자'], ['qwen-design', 'Qwen3-TTS · 설명으로 만든 목소리'], ['say', 'macOS 음성']].map(([v, n]) => `<option value="${v}" ${(st.tts?.provider || '') === v ? 'selected' : ''}>${n}</option>`).join('')}</select>
      ${TTS_VOICES[st.tts?.provider] ? `<label for="set-tts-voice">목소리</label><select id="set-tts-voice">${TTS_VOICES[st.tts.provider].map(v => `<option ${st.tts.voice === v ? 'selected' : ''}>${v}</option>`).join('')}</select>` : ''}
      ${['qwen', 'qwen-design'].includes(st.tts?.provider) ? `<label for="set-tts-instruct">${st.tts.provider === 'qwen' ? '말투 지시' : '목소리 설명'}</label><textarea id="set-tts-instruct" rows="2" placeholder="${esc(st.tts.provider === 'qwen' ? '차분하고 낮은 톤의 다큐멘터리 내레이션. 긴장감 있게, 또박또박.' : st.defaultInstruct)}">${esc(st.tts.instruct || '')}</textarea>` : ''}
    </div>
    <div class="form">
      <h3 style="margin:0 0 6px">유튜브 채널 연결</h3>
      <div class="muted">본인 Google Cloud 프로젝트의 OAuth 클라이언트로 연결합니다. 처음 한 번만: ① Google Cloud 콘솔에서 프로젝트를 만들고 <b>YouTube Data API v3</b>와 <b>YouTube Analytics API</b>를 켭니다. ② OAuth 동의 화면(외부)을 만들고 본인 Gmail을 테스트 사용자로 넣습니다. ③ 사용자 인증 정보 → OAuth 클라이언트 ID → <b>웹 애플리케이션</b>, 승인된 리디렉션 URI에 아래 주소를 넣습니다. ④ 받은 ID와 보안 비밀을 여기에 저장하고 연결합니다.</div>
      <label>리디렉션 URI</label>
      <div class="row"><input readonly value="${esc(yt.redirectUri)}" style="flex:1"><button class="small" data-copy="${esc(yt.redirectUri)}">복사</button></div>
      <label for="set-yt-id">OAuth 클라이언트 ID ${st.hasYoutubeClient ? `<span class="badge">저장됨 ${esc(st.youtubeClientId)}</span>` : '<span class="badge">없음</span>'}</label>
      <input id="set-yt-id" type="password" autocomplete="off" placeholder="${st.hasYoutubeClient ? '바꾸려면 새 값 입력' : '…apps.googleusercontent.com'}">
      <label for="set-yt-secret">클라이언트 보안 비밀</label>
      <div class="row"><input id="set-yt-secret" type="password" autocomplete="off" placeholder="${st.hasYoutubeClient ? '바꾸려면 새 값 입력' : 'GOCSPX-…'}" style="flex:1">${st.hasYoutubeClient ? '<button class="small" data-clear-yt>지우기</button>' : ''}</div>
      <div class="row" style="margin-top:10px">
        ${yt.connected ? `<span class="badge">연결됨 · ${esc(yt.channel?.title || '채널 확인 안 됨')}</span><button class="small" id="yt-connect">다시 연결</button><button class="small" id="yt-disconnect">연결 해제</button>` : `<button class="small" id="yt-connect" ${yt.configured ? '' : 'disabled'}>유튜브 채널 연결</button>${yt.configured ? '' : '<span class="muted">ID와 보안 비밀을 먼저 저장하세요.</span>'}`}
      </div>
      <div class="muted" style="margin-top:6px">참고: Google 검토(감사)를 받지 않은 API 프로젝트로 올린 영상은 유튜브가 <b>비공개로 고정</b>합니다. 공개하려면 유튜브 스튜디오에서 직접 바꾸거나 API 감사를 신청해야 합니다. 테스트 모드 앱은 7일마다 다시 연결이 필요합니다.</div>
    </div>
    <div class="row end"><button id="set-save" class="primary">저장</button></div>`;
  $('#set-tts').addEventListener('change', async e => { await api('/settings', { method: 'PUT', body: { tts: { provider: e.target.value, voice: (TTS_VOICES[e.target.value] || [''])[0] } } }); renderSettings(); });
  $('#set-provider').addEventListener('change', async e => { await api('/settings', { method: 'PUT', body: { video: { provider: e.target.value, model: (st.models[e.target.value] || [])[0]?.id } } }); renderSettings(); });
  $('#set-model')?.addEventListener('change', e => { $('#set-model-custom').style.display = e.target.value === '__custom' ? '' : 'none'; });
}

async function saveSettings() {
  const body = { video: { maxShots: Number($('#set-max').value) }, tts: {} };
  if ($('#set-comfy')) body.video.comfyUrl = $('#set-comfy').value.trim();
  if ($('#set-tts-voice')) body.tts.voice = $('#set-tts-voice').value;
  if ($('#set-tts-instruct')) body.tts.instruct = $('#set-tts-instruct').value;
  if ($('#set-fal').value.trim()) body.falKey = $('#set-fal').value.trim();
  if ($('#set-gemini').value.trim()) body.geminiKey = $('#set-gemini').value.trim();
  if ($('#set-yt-id').value.trim()) body.youtubeClientId = $('#set-yt-id').value.trim();
  if ($('#set-yt-secret').value.trim()) body.youtubeClientSecret = $('#set-yt-secret').value.trim();
  const sel = $('#set-model');
  if (sel) body.video.model = sel.value === '__custom' ? $('#set-model-custom').value.trim() : sel.value;
  await api('/settings', { method: 'PUT', body });
  renderSettings('저장했습니다.');
}

/* ---------- 평가 ---------- */
const EVAL_COLS = [['qaScore', '화면 검수'], ['qaIssues', '검수 지적'], ['hook', '훅'], ['curiosity', '궁금증'], ['payoff', '보상'], ['accuracy', '정확도'], ['videoShots', '영상 샷'], ['motion', '움직임'], ['cutSec', '컷 간격(초)'], ['durationSec', '길이(초)'], ['genMin', '생성(분)']];
const LOWER_IS_BETTER = new Set(['qaIssues', 'genMin']);
const fmtDelta = (k, v, base) => {
  if (v == null || base == null) return '';
  const d = +(v - base).toFixed(2);
  if (!d) return '<small class="muted"> ±0</small>';
  const good = LOWER_IS_BETTER.has(k) ? d < 0 : d > 0;
  return `<small style="color:${k === 'durationSec' ? 'var(--muted)' : good ? 'var(--ok)' : 'var(--accent)'}"> ${d > 0 ? '+' : ''}${d}</small>`;
};

async function renderEvals() {
  state.view = 'evals'; state.current = null; renderList();
  const { evals, defaultTopics } = await api('/evals');
  $('#main').innerHTML = `
    <h2>평가</h2>
    <div class="sub">고정 주제를 한 번에 만들어 점수·결함·시간을 비교합니다. 무언가 바꿀 때마다 실행해서 나아졌는지 숫자로 확인하세요.</div>
    <div class="form" style="margin-top:0">
      <div class="row"><input id="ev-name" placeholder="실행 이름 (예: 영상 API 도입 전 기준)" style="flex:1"><input id="ev-note" placeholder="메모 (무엇을 바꿨는지)" style="flex:1"></div>
      <label for="ev-topics">주제 (한 줄에 하나, ${defaultTopics.length}개 기본)</label>
      <textarea id="ev-topics" rows="5">${esc(defaultTopics.join('\n'))}</textarea>
      <div class="row end" style="margin-top:8px"><span class="muted">2편씩 동시에 만듭니다. 10편이면 약 1시간.</span><button id="ev-start" class="primary">평가 실행</button></div>
    </div>
    <div class="section"><h3>실행 기록</h3>
      <table class="evtable"><thead><tr><th>실행</th><th>완료</th>${EVAL_COLS.map(([, l]) => `<th>${l}</th>`).join('')}</tr></thead><tbody>
      ${evals.map(e => `<tr data-eval="${esc(e.id)}"><td><b>${esc(e.name)}</b><br><small class="muted">${esc(e.createdAt.slice(0, 16).replace('T', ' '))} · ${esc(e.sha || '')}${e.note ? ` · ${esc(e.note)}` : ''}</small></td>
        <td>${e.agg.done}/${e.agg.total}${e.agg.failed ? ` <small style="color:var(--accent)">실패 ${e.agg.failed}</small>` : ''}${e.agg.running ? ' <small class="muted">진행 중</small>' : ''}</td>
        ${EVAL_COLS.map(([k]) => `<td>${e.agg[k] ?? '-'}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${EVAL_COLS.length + 2}" class="muted">아직 실행이 없습니다.</td></tr>`}
      </tbody></table></div>`;
  state.evalsList = evals;
}

async function renderEval(id, baseId = state.evalBase?.[id] || '') {
  state.view = 'eval'; state.current = null; renderList();
  const ev = await api(`/evals/${id}`);
  const base = baseId ? state.evalsList?.find(e => e.id === baseId) : null;
  $('#main').innerHTML = `
    <div class="row" style="justify-content:space-between"><h2>${esc(ev.name)}</h2><button class="small" id="ev-back">← 평가 목록</button></div>
    <div class="sub">${esc(ev.createdAt.slice(0, 16).replace('T', ' '))} · 코드 ${esc(ev.sha || '-')} · ${esc(ev.templateId)} ${ev.format === 'short' ? '숏폼' : '롱폼'}${ev.note ? ` · ${esc(ev.note)}` : ''}</div>
    <div class="row"><span class="muted">비교 기준</span><select id="ev-base" style="width:auto"><option value="">없음</option>${(state.evalsList || []).filter(e => e.id !== id).map(e => `<option value="${esc(e.id)}" ${e.id === baseId ? 'selected' : ''}>${esc(e.name)} (${esc(e.sha || '')})</option>`).join('')}</select></div>
    <table class="evtable" style="margin-top:10px"><thead><tr><th></th><th>완료</th>${EVAL_COLS.map(([, l]) => `<th>${l}</th>`).join('')}</tr></thead><tbody>
      <tr><td><b>평균</b></td><td>${ev.agg.done}/${ev.agg.total}</td>${EVAL_COLS.map(([k]) => `<td>${ev.agg[k] ?? '-'}${base ? fmtDelta(k, ev.agg[k], base.agg[k]) : ''}</td>`).join('')}</tr>
      ${base ? `<tr class="muted"><td>기준: ${esc(base.name)}</td><td>${base.agg.done}/${base.agg.total}</td>${EVAL_COLS.map(([k]) => `<td>${base.agg[k] ?? '-'}</td>`).join('')}</tr>` : ''}
    </tbody></table>
    <div class="section"><h3>영상별</h3>${ev.items.map(it => { const m = it.metrics || {}; return `
      <div class="evitem">
        <div class="row" style="justify-content:space-between"><div><b>${esc(it.topic)}</b> <span class="muted">${esc(m.title || '')}</span></div>
          <div class="row"><span class="badge">${it.running ? '진행 중' : esc(STATUS_LABELS[m.status] || m.status || '')}</span><button class="small" data-open="${it.projectId}">열기</button></div></div>
        ${m.error ? `<div class="alert">${esc(m.error)}</div>` : ''}
        <div class="muted" style="margin:4px 0">${m.hook ? `훅: “${esc(m.hook)}” · ` : ''}${EVAL_COLS.map(([k, l]) => { const v = ['hook', 'curiosity', 'payoff', 'accuracy'].includes(k) ? m.scores?.[k] : m[k]; return `${l} ${v ?? '-'}`; }).join(' · ')} · 조사 ${m.research ?? 0}</div>
        ${it.sheetUrl ? `<a href="${esc(it.videoUrl)}" target="_blank" rel="noopener"><img class="evsheet" src="${esc(it.sheetUrl)}" alt="모아보기" loading="lazy"></a>` : ''}
      </div>`; }).join('')}</div>`;
  $('#ev-base').addEventListener('change', e => { state.evalBase = { ...(state.evalBase || {}), [id]: e.target.value }; renderEval(id, e.target.value); });
  clearTimeout(state.poll);
  if (ev.agg.running || ev.agg.done + ev.agg.failed < ev.agg.total) state.poll = setTimeout(() => state.view === 'eval' && renderEval(id), 15000);
}

/* ---------- 샘플 비교 ---------- */
/** 나란히 비교: 두 개씩 한 줄, 같이 재생·같은 시점으로 이동. */
function pairsHtml(g) {
  const rows = [];
  for (let i = 0; i < g.items.length; i += 2) rows.push(g.items.slice(i, i + 2));
  return rows.map((row, r) => `
    <div class="pair" data-pair="${r}">
      <div class="row" style="justify-content:space-between;margin-bottom:6px"><b>${esc(row[0].pair || '')}</b>
        <div class="row"><button class="small primary" data-sync="${r}" data-at="0" data-sound="0">같이 재생 (왼쪽 소리)</button><button class="small primary" data-sync="${r}" data-at="0" data-sound="1">같이 재생 (오른쪽 소리)</button>
        ${(row[0].marks || []).map(t => `<button class="small" data-sync="${r}" data-at="${t}" data-sound="0">영상 샷 ${t}초</button>`).join('')}
        <button class="small" data-pause="${r}">정지</button></div></div>
      <div class="pair-grid">${row.map((it, k) => `
        <figure class="sample"><figcaption><b>${esc(it.label)}</b></figcaption>
          <video playsinline preload="auto" src="${esc(it.url)}"${it.poster ? ` poster="${esc(it.poster)}"` : ''} controls></video></figure>`).join('')}</div>
    </div>`).join('');
}

function syncPair(r, at, sound = 0) {
  const vids = [...document.querySelectorAll(`[data-pair="${r}"] video`)];
  for (const o of document.querySelectorAll('.sample video')) if (!vids.includes(o)) o.pause();
  state.syncing = true; setTimeout(() => { state.syncing = false; }, 500);
  vids.forEach((v, k) => { v.muted = k !== sound; v.currentTime = Math.max(0, at - (at ? 0.5 : 0)); v.play().catch(() => {}); });
}

async function renderSamples(groupId = '') {
  state.view = 'samples';
  state.current = null;
  renderList();
  $('#main').innerHTML = '<h2>샘플 비교</h2><div class="muted">불러오는 중…</div>';
  const groups = await api('/samples');
  $('#main').innerHTML = `
    <h2>샘플 비교</h2>
    <div class="sub">같은 장면을 설정만 바꿔 만든 버전입니다. 소리를 켜고 비교해 보세요.</div>
    ${groups.map(g => `
      <div class="section" id="sample-${esc(g.id)}">
        <h3>${esc(g.title)} <a class="muted" href="#samples/${esc(g.id)}" title="이 비교로 바로 가는 링크">#</a></h3>
        ${g.description ? `<div class="muted" style="margin-bottom:10px;white-space:pre-line">${esc(g.description)}</div>` : ''}
        ${g.layout === 'pairs' ? pairsHtml(g) : `<div class="sample-grid">${g.items.map(it => `
          <figure class="sample">
            <figcaption><b>${esc(it.label)}</b>${it.note ? `<small>${esc(it.note)}</small>` : ''}</figcaption>
            <video controls playsinline preload="metadata" src="${esc(it.url)}"${it.poster ? ` poster="${esc(it.poster)}"` : ''}></video>
          </figure>`).join('')}</div>`}
      </div>`).join('') || '<div class="muted">아직 샘플이 없습니다.</div>'}`;
  if (groupId) document.getElementById(`sample-${groupId}`)?.scrollIntoView({ block: 'start' });
  // 한쪽을 재생하면 다른 쪽은 멈춘다(소리가 겹치지 않게)
  for (const v of document.querySelectorAll('.sample video')) v.addEventListener('play', () => {
    if (state.syncing) return; // 같이 재생 중에는 짝을 멈추지 않는다
    v.muted = false; // 따로 재생하면 그 영상 소리로 듣고, 나머지는 모두 멈춘다
    for (const o of document.querySelectorAll('.sample video')) if (o !== v) o.pause();
  });
}

/* ---------- 레퍼런스 ---------- */
const BEAT_LABELS = { hook: '훅', question: '궁금증', reveal: '전개', twist: '반전', payoff: '결말', cta: '행동 요청' };
async function renderReferences(category = state.refCategory || 'all', period = state.refPeriod || 'weekly') {
  state.view = 'references'; state.current = null; state.refCategory = category; state.refPeriod = period; renderList();
  if (location.hash !== '#references') history.replaceState(null, '', '#references');
  $('#main').innerHTML = '<h2>레퍼런스</h2><div class="muted">쇼츠 차트를 불러오는 중…</div>';
  let d;
  try { d = await api(`/references/chart?category=${category}&period=${period}`); } catch (e) { $('#main').innerHTML = `<h2>레퍼런스</h2><div class="alert">${esc(e.message)}</div>`; return; }
  const done = new Map(d.analyzed.map(a => [a.id, a]));
  $('#main').innerHTML = `
    <h2>레퍼런스</h2>
    <div class="sub">한국 쇼츠 조회수 차트(플레이보드)입니다. 영상을 분석하면 구조(몇 초에 훅·반전, 컷 수, 화면 방식)를 뽑고, 그 구조로 우리 대본·화면을 새로 만들 수 있습니다. 문장과 화면은 따라 하지 않습니다.</div>
    <div class="row" style="margin:8px 0 14px">
      <select id="ref-cat">${Object.entries(d.categories).map(([k, v]) => `<option value="${k}" ${k === category ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
      <select id="ref-period">${Object.entries(d.periods).map(([k, v]) => `<option value="${k}" ${k === period ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
      <span class="muted">${esc(new Date(d.fetchedAt).toLocaleString('ko-KR'))} 기준</span>
    </div>
    ${d.analyzed.length ? `<div class="section"><h3>분석한 영상</h3><div class="row" style="flex-wrap:wrap;gap:6px">${d.analyzed.map(a => `<button class="small" data-ref-open="${esc(a.id)}">${esc((a.title || a.id).slice(0, 30))} · ${a.status === 'done' ? esc(a.format || '완료') : a.status === 'running' ? '분석 중' : '실패'}</button>`).join('')}</div></div>` : ''}
    <div class="ref-grid">${d.items.map((v, i) => `
      <figure class="ref-card">
        <a href="${esc(v.url)}" target="_blank" rel="noopener"><img src="${esc(v.thumbnail)}" alt="" loading="lazy"></a>
        <figcaption><b>${i + 1}. ${esc(v.title.slice(0, 60))}</b><small>${esc(v.channel)} · 조회 ${fmtViews(v.views)}</small>
          ${done.get(v.id)?.status === 'done' ? `<button class="small" data-ref-open="${esc(v.id)}">분석 보기</button>` : `<button class="small primary" data-ref-analyze="${esc(v.id)}" data-title="${esc(v.title)}" data-channel="${esc(v.channel)}" data-views="${v.views}">${done.get(v.id)?.status === 'running' ? '분석 중…' : '분석'}</button>`}
        </figcaption>
      </figure>`).join('')}</div>`;
  $('#ref-cat').addEventListener('change', e => renderReferences(e.target.value, period));
  $('#ref-period').addEventListener('change', e => renderReferences(category, e.target.value));
}

async function renderReference(id) {
  state.view = 'reference'; state.current = null; renderList();
  history.replaceState(null, '', `#references/${id}`);
  const r = await api(`/references/${id}`);
  clearTimeout(state.poll);
  if (r.status === 'running') {
    $('#main').innerHTML = `<h2>레퍼런스 분석</h2><div class="muted">${esc(r.step || '분석 중')}… (1~2분)</div>`;
    state.poll = setTimeout(() => state.view === 'reference' && renderReference(id), 4000);
    return;
  }
  if (r.status === 'error') { $('#main').innerHTML = `<h2>레퍼런스 분석</h2><div class="alert">실패: ${esc(r.error)}</div><button class="small" data-ref-analyze="${esc(id)}" data-force="1" data-title="${esc(r.meta?.title || '')}">다시 분석</button>`; return; }
  const tpl = state.templates.filter(t => t.formats.short);
  $('#main').innerHTML = `
    <h2>${esc(r.meta?.title || id)}</h2>
    <div class="sub">${esc(r.meta?.channel || '')} · 조회 ${fmtViews(r.meta?.views || 0)} · <a href="${esc(r.meta?.url || '')}" target="_blank" rel="noopener">유튜브에서 보기</a> · <a href="#references">목록으로</a></div>
    ${r.sheetUrl ? `<img class="evsheet" src="${esc(r.sheetUrl)}" alt="샷 모아보기">` : ''}
    <div class="section"><h3>${esc(r.format)} — ${esc(r.summary)}</h3>
      <div class="muted">길이 ${r.durationSec}초 · 컷 ${r.cuts}번(샷당 ${r.avgShotSec}초) · 초당 ${r.charsPerSec}글자</div>
      <ul><li>첫 문장 유형: ${esc(r.hookType)}</li>${r.whyItWorks.map(w => `<li>${esc(w)}</li>`).join('')}<li>화면: ${esc(r.visualStyle)}</li><li>목소리: ${esc(r.voice)}</li></ul></div>
    <div class="section"><h3>박자표</h3><table class="beats"><tr><th>시작</th><th>역할</th><th>길이</th><th>컷</th><th>하는 일</th><th>화면</th></tr>
      ${r.beats.map(b => `<tr><td>${b.start}초</td><td>${esc(BEAT_LABELS[b.role] || b.role)}</td><td>${b.sec}초</td><td>${b.shots}</td><td>${esc(b.technique)}</td><td>${esc(b.visual)}</td></tr>`).join('')}</table></div>
    <div class="section"><h3>이 구조로 만들기</h3>
      <div class="muted">구조(박자·컷 수)만 따르고 대본·화면은 새로 만듭니다. 레퍼런스와 12자 넘게 같은 구절이 나오면 고쳐 씁니다.</div>
      <label for="ref-topic">주제</label><input id="ref-topic" placeholder="새 주제" value="${esc(r.topicIdeas[0] || '')}">
      <div class="row" style="margin-top:6px;flex-wrap:wrap;gap:6px">${r.topicIdeas.map(t => `<button class="small" data-ref-idea="${esc(t)}">${esc(t)}</button>`).join('')}</div>
      <label for="ref-tpl">템플릿</label><select id="ref-tpl">${tpl.map(t => `<option value="${esc(t.id)}" ${t.id === 'world-doc' ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
      <div class="row end" style="margin-top:10px"><button class="primary" data-ref-make="${esc(id)}">이 구조로 만들기</button></div></div>`;
}

/* ---------- 주제 찾기 ---------- */
const fmtViews = n => (n >= 1e8 ? `${(n / 1e8).toFixed(1)}억` : n >= 1e4 ? `${Math.round(n / 1e4)}만` : `${n}`);
const ago = iso => { if (!iso) return ''; const h = Math.round((Date.now() - new Date(iso)) / 3600e3); return h < 1 ? '방금' : h < 24 ? `${h}시간 전` : `${Math.round(h / 24)}일 전`; };

async function renderDiscover(refresh = false) {
  state.view = 'discover';
  state.current = null;
  renderList();
  const d = state.discover;
  if (!d.data || refresh) {
    d.loading = true; drawDiscover();
    try { d.data = await api(`/trends${d.category ? `?category=${d.category}` : ''}`); } catch (e) { d.data = { google: { items: [], error: e.message }, youtube: { enabled: false, items: [] }, categories: {} }; }
    d.loading = false;
  }
  drawDiscover();
}

function drawDiscover() {
  if (state.view !== 'discover') return;
  const d = state.discover, data = d.data;
  const g = data?.google || { items: [] }, y = data?.youtube || { enabled: false, items: [] };
  $('#main').innerHTML = `
    <h2>주제 찾기</h2>
    <div class="sub">지금 뜨는 검색어와 인기 영상에서 만들 만한 주제를 추천받습니다. 고르지 않으면 상위 트렌드 전체를 봅니다.</div>
    <div class="form" style="margin-top:0">
      <div class="row">
        <div class="seg">${['short', 'long'].map(f => `<button data-dformat="${f}" class="${d.format === f ? 'sel' : ''}">${f === 'short' ? '숏폼' : '롱폼'}</button>`).join('')}</div>
        <select id="d-template" style="width:auto"><option value="">템플릿 자동</option>${state.templates.map(t => `<option value="${t.id}" ${d.templateId === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
        <input id="d-focus" placeholder="채널 방향 (예: 생활 과학, 재테크)" value="${esc(d.focus)}" style="flex:1;min-width:200px">
        <button id="suggest" class="primary" ${d.suggesting ? 'disabled' : ''}>${d.suggesting ? '추천 중…' : `주제 추천받기${d.selected.size ? ` (${d.selected.size}개 선택)` : ''}`}</button>
      </div>
    </div>
    ${d.suggestions.length ? `<div class="section"><h3>추천 주제</h3><div class="angles">${d.suggestions.map((x, i) => `
      <div class="angle">
        <div class="row" style="justify-content:space-between"><span class="badge">${esc(templateName(x.templateId))} · ${x.format === 'long' ? '롱폼' : '숏폼'}</span><button class="small primary" data-use="${i}">이걸로 만들기</button></div>
        <b>${esc(x.topic)}</b>
        <div class="hookline" style="font-weight:400">“${esc(x.hook)}”</div>
        <small>지금 만들 이유: ${esc(x.whyNow)}</small>${x.storyFit ? `<small>이야기 적합도 ${x.storyFit}/10${x.storyWhy ? ` · ${esc(x.storyWhy)}` : ""}</small>` : ""}
        ${x.basedOn ? `<small class="muted">근거: ${esc(x.basedOn)}</small>` : ''}
      </div>`).join('')}</div></div>` : ''}
    <div class="discover">
      <div class="section"><h3>Google 검색 트렌드 (한국) <button class="small" id="d-refresh">새로고침</button></h3>
        ${d.loading ? '<div class="muted">불러오는 중…</div>' : g.error ? `<div class="alert">${esc(g.error)}</div>` : ''}
        <ul class="trend-list">${g.items.map((t, i) => `
          <li class="${d.selected.has(`g${i}`) ? 'sel' : ''}" data-pick="g${i}">
            <div class="row" style="justify-content:space-between"><b>${esc(t.title)}</b><span class="badge">${esc(t.traffic || '')}</span></div>
            ${t.news[0] ? `<a href="${esc(t.news[0].url)}" target="_blank" rel="noopener noreferrer" class="muted">${esc(t.news[0].title)} · ${esc(t.news[0].source)}</a>` : ''}
            <small class="muted">${ago(t.publishedAt)}</small>
          </li>`).join('')}</ul>
      </div>
      <div class="section"><h3>YouTube 인기 동영상 ${y.enabled ? `<select id="d-category" style="width:auto">${Object.entries(data?.categories || {}).map(([k, v]) => `<option value="${k}" ${String(d.category) === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>` : ''}</h3>
        ${!y.enabled ? '<div class="note">YouTube 인기 동영상을 보려면 YouTube Data API 키가 필요합니다. 키를 서버에 설정하면 여기에 조회수와 함께 나옵니다.</div>' : y.error ? `<div class="alert">${esc(y.error)}</div>` : ''}
        <div class="yt-grid">${y.items.map((v, i) => `
          <div class="yt ${d.selected.has(`y${i}`) ? 'sel' : ''}" data-pick="y${i}">
            <img src="${esc(v.thumbnail)}" alt="" loading="lazy">
            <b>${esc(v.title)}</b>
            <small class="muted">${esc(v.channel)} · 조회 ${fmtViews(v.views)} · ${ago(v.publishedAt)}${v.durationSec && v.durationSec <= 60 ? ' · 쇼츠' : ''}</small>
            <a href="${esc(v.url)}" target="_blank" rel="noopener noreferrer" class="small muted">열기</a>
          </div>`).join('')}</div>
      </div>
    </div>`;
  $('#d-focus')?.addEventListener('input', e => { d.focus = e.target.value; });
  $('#d-template')?.addEventListener('change', e => { d.templateId = e.target.value; });
  $('#d-category')?.addEventListener('change', e => { d.category = e.target.value; renderDiscover(true); });
}

async function suggest() {
  const d = state.discover, data = d.data || {};
  const g = data.google?.items || [], y = data.youtube?.items || [];
  const pickedG = [...d.selected].filter(k => k[0] === 'g').map(k => g[+k.slice(1)]).filter(Boolean);
  const pickedY = [...d.selected].filter(k => k[0] === 'y').map(k => y[+k.slice(1)]).filter(Boolean);
  const none = !pickedG.length && !pickedY.length;
  d.suggesting = true; drawDiscover();
  try {
    const body = { format: d.format, templateId: d.templateId, focus: d.focus, trends: none ? g.slice(0, 12) : pickedG, videos: none ? y.slice(0, 10) : pickedY };
    let r = await api('/topics', { method: 'POST', body });
    // 웹 검색 주제 찾기(혜택 등)는 오래 걸려 서버가 뒤에서 찾는다: 끝날 때까지 다시 묻는다
    for (let i = 0; r?.pending && i < 60; i++) { await new Promise(res => setTimeout(res, 5000)); r = await api('/topics', { method: 'POST', body }); }
    d.suggestions = Array.isArray(r) ? r : [];
  } catch (e) { toast(e.message); }
  d.suggesting = false; drawDiscover();
}

function useSuggestion(i) {
  const x = state.discover.suggestions[i];
  const trend = (state.discover.data?.google?.items || []).find(t => x.basedOn && (x.basedOn.includes(t.title) || t.title.includes(x.basedOn)));
  const source = trend?.news?.length ? trend.news.map(n => `- ${n.title} (${n.source}) ${n.url}`).join('\n') : '';
  state.draft = { templateId: x.templateId, format: x.format, topic: x.topic, notes: [x.notes, x.hook ? `훅 아이디어: ${x.hook}` : ''].filter(Boolean).join(' / '), source };
  renderNew();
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
  if (!state.current?.running && state.current?.data?.youtube?.status !== 'uploading') return;
  state.poll = setTimeout(async () => {
    if (state.view !== 'project' || !state.current) return;
    const p = await api(`/projects/${state.current.id}`).catch(() => null);
    if (!p) return;
    const changed = p.updatedAt !== state.current.updatedAt || p.running !== state.current.running || JSON.stringify(p.data.youtube) !== JSON.stringify(state.current.data.youtube);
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
  const warnings = [...new Set(scenes.flatMap(s => [...(s.visual?.warnings || []), ...(s.shots || []).flatMap(sh => [...(sh.visual?.warnings || []), ...(sh.photo?.warnings || [])])]))];
  $('#main').innerHTML = `
    <div class="row" style="justify-content:space-between">
      <div style="flex:1;min-width:240px">
        <input id="title" value="${esc(p.data.title || p.topic)}" ${busy ? 'disabled' : ''} style="font-size:18px;font-weight:600">
      </div>
      <button id="delete" class="small" ${busy ? 'disabled' : ''}>삭제</button>
    </div>
    ${p.format === 'short' ? `<div class="pinned-edit">
      <span class="muted">상단 고정 제목</span>
      <input id="pin1" maxlength="16" placeholder="첫 줄" value="${esc(p.data.pinned?.lines?.[0] || '')}" ${busy ? 'disabled' : ''}>
      <input id="pin2" maxlength="16" placeholder="둘째 줄" value="${esc(p.data.pinned?.lines?.[1] || '')}" ${busy ? 'disabled' : ''}>
      <input id="pinhl" maxlength="12" placeholder="노란 강조어" value="${esc(p.data.pinned?.highlight || '')}" ${busy ? 'disabled' : ''}>
    </div>` : ''}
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
    ${qaHtml(p)}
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
        <div class="row" style="justify-content:space-between"><b>${i === plan.chosen ? '✓ 선택' : `후보 ${i + 1}`}${a.hookScore ? ` <span class="badge">훅 ${a.hookScore}/10</span>` : ''}</b>
          ${i === plan.chosen ? '' : `<button class="small" data-angle="${i}" ${busy ? 'disabled' : ''}>이 각도로</button>`}</div>
        <div class="hookline">“${esc(a.hook)}”</div>
        <small>약속: ${esc(a.promise)}</small><small>제목: ${esc(a.titleIdea)} · 썸네일: ${esc(a.thumbnailIdea)}</small>
        ${a.why ? `<small class="muted">${esc(a.why)}</small>` : ''}
      </div>`).join('')}</div>
    ${plan.pickReason ? `<div class="muted" style="margin-top:6px">자동 선택 이유: ${esc(plan.pickReason)}</div>` : ''}
    ${p.data.research?.facts?.length ? `<details style="margin-top:10px"><summary>조사 자료 ${p.data.research.facts.length}개 (웹 검색)</summary><ul>${p.data.research.facts.map(f => `<li>${esc(f.fact)} ${f.url ? `<a href="${esc(f.url)}" target="_blank" rel="noopener noreferrer" class="muted">${esc(f.source || '출처')}</a>` : ''}</li>`).join('')}</ul></details>` : ''}
    ${p.data.researchWarning ? `<div class="note">${esc(p.data.researchWarning)}</div>` : ''}
  </div>`;
}

function qaHtml(p) {
  const q = p.data.qa;
  if (!q?.rounds?.length) return '';
  return `<div class="section"><h3>화면 검수</h3>${q.rounds.map((r, i) => `
    <div class="note" style="background:var(--panel);color:var(--fg);border-color:var(--line)"><b>${i + 1}회차 · ${r.score}/10</b> · 샷 ${r.checked}개 확인 · 문제 ${r.issues.length}개 · 다시 만든 샷 ${r.fixed}개${r.overall ? `<br>${esc(r.overall)}` : ''}
      ${r.issues.map(x => `<div class="muted" style="margin-top:4px">${esc(x.shotId)} — ${esc(x.note)}</div>`).join('')}</div>`).join('')}</div>`;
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
          ${sh.photo?.url ? `<img src="${esc(sh.photo.url)}" alt="" title="${esc(sh.photo.credit ? `${sh.photo.credit.title} (${sh.photo.credit.license})` : sh.photo.source)}">` : sh.block === 'map' ? '<div class="ph map">🗺️</div>' : sh.visual?.clipUrl ? `<video src="${esc(sh.visual.clipUrl)}" poster="${esc(sh.visual.url)}" muted loop playsinline preload="none" onmouseenter="this.play()" onmouseleave="this.pause()"></video>` : sh.visual?.url ? `<img src="${esc(sh.visual.url)}" alt="">` : '<div class="ph"></div>'}
          <small>${sh.clip ? '🎬 ' : ''}${sh.block ? `${sh.block === 'map' ? `지도 ${esc(sh.map?.label || '')}` : { ai: 'AI', commons: '위키', upload: '올림', plain: '단색' }[sh.photo?.source] || '사진'}${sh.overlay ? ` · ${esc(OVERLAY_LABELS[sh.overlay.type] || sh.overlay.type)}` : ''}` : sh.kind === 'card' ? `카드 ${esc(sh.text)}` : sh.kind === 'motion' ? `모션 ${esc(MOTION_LABELS[sh.layout] || sh.layout || '')}` : '그림'}${sh.durationSec ? ` · ${sh.durationSec.toFixed(1)}초` : ''}</small>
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
    <div>${r?.url ? `<video controls src="${esc(r.url)}"></video><div class="row" style="margin-top:6px"><a href="${esc(r.url)}" download="ytstudio-${p.id}.mp4"><button class="small">MP4 내려받기</button></a><button class="small" data-to-sample>샘플 비교에 올리기</button>${state.templates.find(x => x.id === p.templateId)?.series ? '<button class="small primary" data-next-episode>다음 화 만들기</button>' : ''}<span class="muted">${r.width}×${r.height} · ${fmtSec(r.durationSec)}${r.music ? ' · BGM' : ''}</span></div>` : '<div class="muted">렌더 전입니다.</div>'}</div>
    <div class="pkg">${k ? `
      <h3>제목 후보</h3><ul>${k.titles.map(t => `<li>${esc(t)} <button class="small" data-copy="${esc(t)}">복사</button></li>`).join('')}</ul>
      <h3>설명</h3><textarea rows="4" readonly>${esc(k.description)}</textarea>
      <h3>태그</h3><div class="muted">${k.tags.map(esc).join(', ')}</div>
      ${r?.url ? youtubeHtml(p) : ''}
      ${k.thumbnailUrl ? `<h3 style="margin-top:10px">썸네일</h3><img src="${esc(k.thumbnailUrl)}" alt="썸네일">` : ''}` : '<div class="muted">패키징 전입니다.</div>'}
    </div>
  </div>`;
}

function youtubeHtml(p) {
  const y = p.data.youtube, k = p.data.package || {};
  const PRIV = { private: '비공개', unlisted: '일부 공개', public: '공개' };
  if (y?.status === 'uploading') return `<h3 style="margin-top:10px">유튜브</h3><div class="muted">올리는 중… ${y.progress ?? 0}%</div>`;
  return `<h3 style="margin-top:10px">유튜브에 올리기</h3>
    ${y?.status === 'done' ? `<div class="note">올렸습니다: <a href="${esc(y.url)}" target="_blank" rel="noopener">${esc(y.url)}</a> · ${PRIV[y.privacy] || esc(y.privacy)}${y.thumbnailError ? ` · 썸네일은 못 올림(${esc(y.thumbnailError)})` : ''}</div>` : ''}
    ${y?.status === 'error' ? `<div class="note" style="color:var(--err, #f66)">실패: ${esc(y.error)}</div>` : ''}
    <label for="yt-title">제목</label>
    <input id="yt-title" maxlength="100" value="${esc(k.titles?.[0] || p.data.title || p.topic)}">
    <div class="row" style="margin-top:6px"><select id="yt-privacy">${Object.entries(PRIV).map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select>
    <button class="small" data-yt-upload>${y?.status === 'done' ? '한 번 더 올리기' : '유튜브에 올리기'}</button></div>
    <div class="muted" style="margin-top:4px">설명·태그는 위 내용 그대로 올라가고, AI 합성 콘텐츠 표시가 켜집니다.</div>`;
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
  const body = { title: $('#title').value, scenes: collectEdits() };
  if ($('#pin1')) body.pinned = { lines: [$('#pin1').value, $('#pin2').value], highlight: $('#pinhl').value };
  state.current = await api(`/projects/${p.id}`, { method: 'PATCH', body });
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
  if (e.target.closest('a')) return;
  const evRow = e.target.closest('tr[data-eval]');
  if (evRow) return renderEval(evRow.dataset.eval);
  const pick = e.target.closest('[data-pick]');
  if (pick && !e.target.closest('button')) {
    const set = state.discover.selected;
    set.has(pick.dataset.pick) ? set.delete(pick.dataset.pick) : set.add(pick.dataset.pick);
    return drawDiscover();
  }
  const el = e.target.closest('button, li[data-id]');
  if (!el) return;
  try {
    if (el.id === 'new-btn') return renderNew();
    if (el.id === 'discover-btn') return renderDiscover();
    if (el.id === 'samples-btn') return renderSamples();
    if (el.id === 'references-btn') return renderReferences();
    if (el.dataset.refOpen) return renderReference(el.dataset.refOpen);
    if (el.dataset.refIdea) { $('#ref-topic').value = el.dataset.refIdea; return; }
    if (el.dataset.refAnalyze) {
      el.disabled = true; el.textContent = '분석 중…';
      await api(`/references/${el.dataset.refAnalyze}/analyze`, { method: 'POST', body: { force: Boolean(el.dataset.force), meta: { title: el.dataset.title, channel: el.dataset.channel, views: Number(el.dataset.views) } } });
      return renderReference(el.dataset.refAnalyze);
    }
    if (el.dataset.refMake) {
      const topic = $('#ref-topic').value.trim();
      if (!topic) return toast('주제를 입력하세요.');
      const p = await api('/projects', { method: 'POST', body: { templateId: $('#ref-tpl').value, format: 'short', topic, referenceId: el.dataset.refMake } });
      await loadProjects();
      return openProject(p.id);
    }
    if (el.dataset.sync !== undefined) return syncPair(el.dataset.sync, Number(el.dataset.at), Number(el.dataset.sound || 0));
    if (el.dataset.pause !== undefined) { document.querySelectorAll(`[data-pair="${el.dataset.pause}"] video`).forEach(v => v.pause()); return; }
    if (el.id === 'evals-btn' || el.id === 'ev-back') return renderEvals();
    if (el.id === 'settings-btn') return renderSettings();
    if (el.id === 'set-save') return saveSettings();
    if (el.dataset.clear) { if (!confirm('이 키를 지울까요?')) return; await api('/settings', { method: 'PUT', body: { [el.dataset.clear]: '' } }); return renderSettings('지웠습니다.'); }
    if (el.id === 'ev-start') {
      if (!confirm('평가를 실행할까요? 주제마다 영상을 하나씩 만듭니다.')) return;
      const topics = $('#ev-topics').value.split('\n').map(x => x.trim()).filter(Boolean);
      const ev = await api('/evals', { method: 'POST', body: { name: $('#ev-name').value, note: $('#ev-note').value, topics } });
      await loadProjects(); return renderEval(ev.id);
    }
    if (el.dataset.open) return openProject(Number(el.dataset.open));
    if (el.id === 'd-refresh') return renderDiscover(true);
    if (el.id === 'suggest') return suggest();
    if (el.dataset.dformat) { state.discover.format = el.dataset.dformat; return drawDiscover(); }
    if (el.dataset.use !== undefined) return useSuggestion(Number(el.dataset.use));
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
    if (el.id === 'comfy-check') { const r = await api('/video/comfy-check', { method: 'POST', body: { url: $('#set-comfy').value.trim() } }); $('#comfy-status').textContent = r.ok ? `연결됨 · ComfyUI ${r.comfy} · ${r.gpu}` : `연결 안 됨: ${r.error}`; return; }
    if (el.id === 'yt-connect') { const { url } = await api('/youtube/connect', { method: 'POST' }); location.href = url; return; }
    if (el.id === 'yt-disconnect') { if (!confirm('유튜브 채널 연결을 해제할까요?')) return; await api('/youtube/disconnect', { method: 'POST' }); return renderSettings('연결을 해제했습니다.'); }
    if (el.hasAttribute('data-clear-yt')) { if (!confirm('OAuth 클라이언트 정보를 지울까요?')) return; await api('/settings', { method: 'PUT', body: { youtubeClientId: '', youtubeClientSecret: '' } }); return renderSettings('지웠습니다.'); }
    if (el.hasAttribute('data-yt-upload')) {
      const privacy = $('#yt-privacy').value;
      if (privacy === 'public' && !confirm('바로 공개로 올릴까요?')) return;
      el.disabled = true;
      state.current = await api(`/projects/${state.current.id}/youtube`, { method: 'POST', body: { title: $('#yt-title').value, privacy } });
      renderProject(); return schedulePoll();
    }
    if (el.hasAttribute('data-next-episode')) {
      const n = await api(`/projects/${state.current.id}/next`, { method: 'POST', body: {} });
      await loadProjects();
      return openProject(n.id);
    }
    if (el.hasAttribute('data-to-sample')) {
      const r = await api(`/projects/${state.current.id}/sample`, { method: 'POST', body: { group: 'auto', title: '자동 생성 영상 (손 샘플과 비교)' } });
      el.textContent = '올렸습니다'; el.disabled = true;
      return r;
    }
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

document.addEventListener('input', e => { if (state.view === 'project' && e.target.closest('[data-scene], #title, .pinned-edit')) state.dirty = true; });

(async function init() {
  [state.status, state.templates] = await Promise.all([api('/status'), api('/templates')]);
  state.draft.templateId = state.templates[0]?.id || null;
  renderStatus();
  await loadProjects();
  const id = Number(new URLSearchParams(location.search).get('p'));
  const yt = new URLSearchParams(location.search).get('youtube');
  if (yt) { history.replaceState(null, '', '/'); return renderSettings(yt === 'connected' ? '유튜브 채널을 연결했습니다.' : `연결 실패: ${yt.replace(/^error:/, '')}`); }
  if (location.hash.startsWith('#references/')) return renderReference(decodeURIComponent(location.hash.split('/')[1]));
  if (location.hash === '#references') return renderReferences();
  if (location.hash.startsWith('#samples')) renderSamples(decodeURIComponent(location.hash.split('/')[1] || '')); else if (id) openProject(id); else renderNew();
})();

window.addEventListener('hashchange', () => { if (location.hash.startsWith('#samples')) renderSamples(decodeURIComponent(location.hash.split('/')[1] || '')); });
