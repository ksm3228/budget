import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut as fbSignOut }
  from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { getDatabase, ref, push, set, update, remove, onValue, get }
  from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";

const firebaseConfig = {
  apiKey: "AIzaSyC9k6iGUcNObjxQGtlVOuP5_YSpErT9DtA",
  authDomain: "ward-app-257c4.firebaseapp.com",
  databaseURL: "https://ward-app-257c4-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "ward-app-257c4",
  storageBucket: "ward-app-257c4.firebasestorage.app",
  messagingSenderId: "261869081149",
  appId: "1:261869081149:web:6f17dcd81b194ee5861054"
};

const ALLOWED_EMAIL = "kimsungmin83@gmail.com";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);
const ROOT = "budget_app/months";

let currentYm = null;
let availableMonths = [];
let monthListener = null;
let currentData = {};
let activeTab = 'fixed';
let editMode = false;
let dragItemId = null;
let selectedIds = new Set();
let activeDashboard = null; // null | 'card' | 'samsung'
let samsungListener = null;
let condolenceListener = null;
let memoListener = null;
let investListener = null;
let memoNotes = {};
let memoEditMode = false;
let memoQuery = '';
window.setMemoQuery = (v) => {
  memoQuery = v || '';
  const c = document.getElementById('memo-search-clear');
  if(c) c.style.display = memoQuery ? 'block' : 'none';
  renderMemo();
};
window.clearMemoSearch = () => {
  const i = document.getElementById('memo-search');
  if(i){ i.value = ''; }
  window.setMemoQuery('');
};
let memoDrafts = {};
let memoAddOpen = {};
let memoFocusAddId = null;
let memoEntryDrafts = {};
let memoRendering = false;
let condolenceEntries = {};
let condolenceEditMode = false;
let samsungEntries = {};
let tabLabels = { income:'수입', fixed:'고정지출', variable:'변동지출', expected:'향후예상수입', asset:'자산현황', net:'순이익' };
let tabOrder = ['income','fixed','variable','expected','asset','net'];
let currentVisibleIds = [];

const CAT_PALETTE = ["#6E8B5C","#5B7FA6","#B98A4E","#A15C7A","#4E9E93","#8D6EA6","#B15C4E","#6E8B8B"];

function pad(n){ return String(n).padStart(2,'0'); }
function ymOf(date){ return `${date.getFullYear()}-${pad(date.getMonth()+1)}`; }
function ymAdd(ym, delta){
  const [y,m] = ym.split('-').map(Number);
  const d = new Date(y, m-1+delta, 1);
  return ymOf(d);
}
function ymLabel(ym){
  const [y,m] = ym.split('-').map(Number);
  return `${y}년 ${m}월`;
}
function won(n){ return (Number(n)||0).toLocaleString('ko-KR') + '원'; }
function catColor(cat){
  let h=0; for(let i=0;i<cat.length;i++) h = (h*31 + cat.charCodeAt(i)) >>> 0;
  return CAT_PALETTE[h % CAT_PALETTE.length];
}
function showToast(msg){
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(()=>t.classList.remove('show'), 1600);
}

window.signInWithGoogle = async () => {
  try { await signInWithPopup(auth, new GoogleAuthProvider()); }
  catch(e){ alert("로그인 오류: " + e.message); }
};
window.doSignOut = async () => {
  if(monthListener) monthListener();
  await fbSignOut(auth);
};

onAuthStateChanged(auth, async (user) => {
  if(user){
    if(user.email !== ALLOWED_EMAIL){
      alert("접근 권한이 없는 계정입니다.");
      await fbSignOut(auth);
      return;
    }
    document.getElementById('login-screen').style.display = 'none';
    document.getElementById('app-screen').style.display = 'block';
    document.getElementById('user-avatar').src = user.photoURL || '';
    await loadTabLabels();
    await loadTabOrder();
    await loadAvailableMonths();
    currentYm = availableMonths.length ? availableMonths[availableMonths.length-1] : ymOf(new Date());
    subscribeMonth(currentYm);
    refreshDashButtonLabel();
    startAssetInvestSync();
    // 첫 접속 시 메모장을 첫 화면으로 (로그인 상태 변화로 다시 호출돼도 한 번만)
    if(!initialViewShown){ initialViewShown = true; window.toggleDashboard('memo'); }
  } else {
    document.getElementById('login-screen').style.display = 'flex';
    document.getElementById('app-screen').style.display = 'none';
  }
});

async function loadAvailableMonths(){
  const snap = await get(ref(db, ROOT));
  availableMonths = snap.exists() ? Object.keys(snap.val()).sort() : [];
}

async function loadTabLabels(){
  try{
    const snap = await get(ref(db, 'budget_app/tabLabels'));
    if(snap.exists()){
      tabLabels = { ...tabLabels, ...snap.val() };
    }
  } catch(e){ /* ignore, defaults are fine */ }
  Object.keys(tabLabels).forEach(key => {
    const el = document.getElementById(`tn-${key}`);
    if(el) el.textContent = tabLabels[key];
  });
}

window.renameTab = (key) => {
  const current = tabLabels[key] || '';
  const newName = prompt('탭 이름을 입력해주세요', current);
  if(newName === null) return;
  const trimmed = newName.trim();
  if(!trimmed) return;
  tabLabels[key] = trimmed;
  const el = document.getElementById(`tn-${key}`);
  if(el) el.textContent = trimmed;
  set(ref(db, `budget_app/tabLabels/${key}`), trimmed)
    .then(() => showToast('탭 이름을 바꿨어요'))
    .catch(e => alert("저장 실패: " + e.message));
};

const TAB_KEYS_DEFAULT = ['income','fixed','variable','expected','asset','net'];

function applyTabOrder(){
  const row = document.querySelector('.tabs-row');
  if(!row) return;
  tabOrder.forEach(key => {
    const btn = document.getElementById(`tab-${key}`);
    if(btn) row.appendChild(btn);
  });
}

async function loadTabOrder(){
  try{
    const snap = await get(ref(db, 'budget_app/tabOrder'));
    if(snap.exists()){
      const saved = snap.val().filter(k => TAB_KEYS_DEFAULT.includes(k));
      TAB_KEYS_DEFAULT.forEach(k => { if(!saved.includes(k)) saved.push(k); });
      tabOrder = saved;
    }
  } catch(e){ /* ignore, defaults are fine */ }
  applyTabOrder();
}

window.moveTabOrder = (key, direction) => {
  const idx = tabOrder.indexOf(key);
  const newIdx = idx + direction;
  if(newIdx < 0 || newIdx >= tabOrder.length) return;
  [tabOrder[idx], tabOrder[newIdx]] = [tabOrder[newIdx], tabOrder[idx]];
  applyTabOrder();
  set(ref(db, 'budget_app/tabOrder'), tabOrder).catch(e => alert("저장 실패: " + e.message));
};

window.navMonth = (delta) => {
  const target = ymAdd(currentYm, delta);
  currentYm = target;
  selectedIds.clear();
  subscribeMonth(currentYm);
};

let monthPickerYear = null;
function renderMonthPicker(){
  const el = document.getElementById('month-picker');
  const [cy, cm] = currentYm.split('-').map(Number);
  let html = `<div class="mp-year"><button type="button" onclick="mpYear(-1)">‹</button><span>${monthPickerYear}년</span><button type="button" onclick="mpYear(1)">›</button></div><div class="mp-grid">`;
  for(let m = 1; m <= 12; m++){
    const on = (monthPickerYear === cy && m === cm);
    html += `<button type="button" class="${on ? 'on' : ''}" onclick="pickMonth(${m})">${m}월</button>`;
  }
  el.innerHTML = html + '</div>';
}
window.toggleMonthPicker = () => {
  const el = document.getElementById('month-picker');
  if(el.style.display !== 'none'){ el.style.display = 'none'; return; }
  monthPickerYear = Number(currentYm.split('-')[0]);
  renderMonthPicker();
  el.style.display = 'block';
};
window.mpYear = (d) => { monthPickerYear += d; renderMonthPicker(); };
window.pickMonth = (m) => {
  document.getElementById('month-picker').style.display = 'none';
  const target = `${monthPickerYear}-${String(m).padStart(2, '0')}`;
  if(target === currentYm) return;
  currentYm = target;
  selectedIds.clear();
  subscribeMonth(currentYm);
};
document.addEventListener('click', (e) => {
  const el = document.getElementById('month-picker');
  if(!el || el.style.display === 'none') return;
  if(!e.target.closest('.month-nav')) el.style.display = 'none';
});

window.setTab = (tab) => {
  activeTab = tab;
  selectedIds.clear();
  renderMonth();
};

window.toggleEditMode = () => {
  editMode = !editMode;
  selectedIds.clear();
  const btn = document.getElementById('edit-toggle-btn');
  btn.textContent = editMode ? '완료' : '편집';
  btn.classList.toggle('on', editMode);
  document.getElementById('bulk-bar').classList.toggle('show', editMode);
  renderMonth();
};

function subscribeMonth(ym){
  if(monthListener) monthListener();
  document.getElementById('month-label').textContent = ymLabel(ym);
  monthListener = onValue(ref(db, `${ROOT}/${ym}`), (snap) => {
    if(!availableMonths.includes(ym)) availableMonths.push(ym);
    availableMonths = [...new Set(availableMonths)].sort();
    if(snap.exists()){
      currentData = snap.val();
      if(!activeDashboard) renderMonth();
    } else {
      currentData = {};
      if(!activeDashboard) renderEmpty(ym);
    }
  });
}

async function getCardStats(){
  const snap = await get(ref(db, ROOT));
  const allMonths = snap.exists() ? snap.val() : {};
  const months = Object.keys(allMonths).sort();
  const byCard = {};
  const results = months.map(ym => {
    const data = allMonths[ym] || {};
    let total = 0;
    Object.values(data).forEach(it => {
      if(it.category === '카드비' && it.type === 'variable'){
        const amt = Number(it.amount)||0;
        total += amt;
        let nm = String(it.name || '').trim() || '(이름 없음)';
        if(nm.includes('현대카드')) nm = 'naver 현대카드';
        (byCard[nm] = byCard[nm] || {})[ym] = ((byCard[nm][ym]) || 0) + amt;
      }
    });
    return { ym, total };
  });
  const withData = results.filter(r => r.total > 0);
  const avg = withData.length ? Math.round(withData.reduce((s,r) => s+r.total, 0) / withData.length) : 0;
  const max = Math.max(...results.map(r => r.total), 1);
  return { results, avg, max, byCard };
}

async function refreshDashButtonLabel(){
  const btn = document.getElementById('dash-toggle-btn');
  if(activeDashboard) return;
  const { avg } = await getCardStats();
  btn.innerHTML = avg > 0
    ? `📊 카드평균사용액 <span style="font-weight:800;">· 평균 ${won(avg)}</span>`
    : '📊 카드평균사용액';
}

window.toggleDashboard = async (which) => {
  activeDashboard = (activeDashboard === which) ? null : which;

  document.getElementById('dash-toggle-btn').classList.toggle('active', activeDashboard === 'card');
  document.getElementById('samsung-toggle-btn').classList.toggle('active', activeDashboard === 'samsung');
  document.getElementById('donation-toggle-btn').classList.toggle('active', activeDashboard === 'donation');
  document.getElementById('condolence-toggle-btn').classList.toggle('active', activeDashboard === 'condolence');
  document.getElementById('invest-toggle-btn').classList.toggle('active', activeDashboard === 'invest');
  document.getElementById('memo-toggle-btn').classList.toggle('active', activeDashboard === 'memo');
  document.getElementById('dashboard-view').style.display = activeDashboard === 'card' ? 'block' : 'none';
  document.getElementById('samsung-view').style.display = activeDashboard === 'samsung' ? 'block' : 'none';
  document.getElementById('donation-view').style.display = activeDashboard === 'donation' ? 'block' : 'none';
  document.getElementById('condolence-view').style.display = activeDashboard === 'condolence' ? 'block' : 'none';
  document.getElementById('invest-view').style.display = activeDashboard === 'invest' ? 'block' : 'none';
  document.getElementById('memo-view').style.display = activeDashboard === 'memo' ? 'block' : 'none';
  document.getElementById('tabs-area').style.display = activeDashboard ? 'none' : 'block';
  document.getElementById('categories-container').style.display = activeDashboard ? 'none' : 'block';
  document.getElementById('new-cat-btn').style.display = activeDashboard ? 'none' : 'block';
  document.getElementById('empty-state').style.display = 'none';

  if(samsungListener){ samsungListener(); samsungListener = null; }
  if(condolenceListener){ condolenceListener(); condolenceListener = null; }
  if(memoListener){ memoListener(); memoListener = null; }
  if(investListener){ investListener(); investListener = null; }

  if(activeDashboard === 'card'){
    await renderDashboard();
  } else if(activeDashboard === 'samsung'){
    subscribeSamsungList();
  } else if(activeDashboard === 'donation'){
    await renderDonationDashboard();
  } else if(activeDashboard === 'condolence'){
    subscribeCondolenceList();
  } else if(activeDashboard === 'invest'){
    subscribeInvest();
  } else if(activeDashboard === 'memo'){
    subscribeMemo();
  } else {
    if(Object.keys(currentData).length) renderMonth(); else renderEmpty(currentYm);
    refreshDashButtonLabel();
  }
};

async function renderDashboard(){
  const chartEl = document.getElementById('dash-chart');
  const statsEl = document.getElementById('dash-stats');
  chartEl.innerHTML = '<div class="dash-loading">불러오는 중...</div>';
  statsEl.innerHTML = '';

  const { results, avg, max, byCard } = await getCardStats();
  const cardsEl = document.getElementById('dash-cards');
  cardsEl.innerHTML = '';

  if(results.length === 0){
    chartEl.innerHTML = '<div class="dash-loading">"카드비" 카테고리(변동지출) 데이터가 없어요. 카테고리명이 정확히 "카드비"여야 집계돼요.</div>';
    return;
  }

  const barW = 30, gap = 12, chartH = 190;
  const svgW = results.length * (barW+gap) + gap;
  let bars = '';
  results.forEach((r, i) => {
    const x = gap + i*(barW+gap);
    const h = Math.round((r.total/max) * (chartH-36));
    const y = chartH - h - 24;
    const label = r.ym.slice(2).replace('-','.');
    bars += `
      <rect x="${x}" y="${y}" width="${barW}" height="${Math.max(h,2)}" rx="6" fill="${r.total>0?'#5B7FA6':'#E7E4DD'}"></rect>
      <text x="${x+barW/2}" y="${y-6}" font-size="10" text-anchor="middle" fill="#2B2A28">${r.total? Math.round(r.total/10000).toLocaleString('ko-KR')+'만':'-'}</text>
      <text x="${x+barW/2}" y="${chartH-6}" font-size="10" text-anchor="middle" fill="#8A8680">${label}</text>
    `;
  });
  let avgLine = '';
  if(avg > 0){
    const avgY = chartH - Math.round((avg/max) * (chartH-36)) - 24;
    avgLine = `<line x1="0" y1="${avgY}" x2="${svgW}" y2="${avgY}" stroke="#C4622D" stroke-width="1.5" stroke-dasharray="4,3"></line>
      <text x="4" y="${avgY-4}" font-size="10" fill="#C4622D">평균 ${avg.toLocaleString('ko-KR')}원</text>`;
  }

  chartEl.innerHTML = `<svg viewBox="0 0 ${svgW} ${chartH}" width="${Math.max(svgW, 320)}" height="200" style="display:block;">${bars}${avgLine}</svg>`;
  // 가장 최근 달이 보이도록 오른쪽 끝으로 스크롤
  requestAnimationFrame(() => { chartEl.scrollLeft = chartEl.scrollWidth; });

  const withData = results.filter(r => r.total > 0);
  const last = results[results.length-1];
  const trendDiff = (withData.length >= 2) ? (withData[withData.length-1].total - withData[withData.length-2].total) : 0;
  const trendText = trendDiff === 0 ? '변동 없음' : (trendDiff > 0 ? `▲ ${won(trendDiff)} 증가` : `▼ ${won(Math.abs(trendDiff))} 감소`);

  statsEl.innerHTML = `
    <div class="dash-stat"><div class="t">${last.ym} 사용액</div><div class="v">${won(last.total)}</div></div>
    <div class="dash-stat"><div class="t">평균 (데이터 있는 달)</div><div class="v">${won(avg)}</div></div>
    <div class="dash-stat"><div class="t">전월 대비</div><div class="v">${trendText}</div></div>
  `;
  let discounts = {};
  try{ const ds = await get(ref(db, CARD_DISCOUNT_PATH)); discounts = ds.exists() ? ds.val() : {}; }catch(e){}
  renderCardByCard(results.map(r => r.ym), byCard, discounts);
}

const CARD_DISCOUNT_PATH = 'budget_app/cardDiscounts';

// 삼성카드 할인금액(혜택) 캡처 → 월·금액 추출 후 등록
async function extractCardDiscountFromImage(file, apiKey){
  const { data, mediaType } = await investImageToBase64(file);
  const prompt = '이 이미지는 삼성카드 앱의 "아낀금액/혜택" 화면 캡처입니다. 상단에 보이는 연월(예: 2026년 9월)과 "아낀금액 합계"(또는 혜택 합계) 금액을 읽어 JSON으로만 응답하세요. 혜택별 금액 목록이 아니라 합계 숫자를 쓰세요. 형식: {"month":"YYYY-MM","discount":숫자(원, 쉼표 없이)}. 연월이 안 보이면 month는 null.';
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify({ model: 'claude-sonnet-5', max_tokens: 300, messages: [{ role: 'user', content: [
      { type: 'image', source: { type: 'base64', media_type: mediaType, data } },
      { type: 'text', text: prompt }
    ]}]})
  });
  const body = await res.json();
  if(body.error) throw new Error(body.error.message || 'API 오류');
  const txt = ((body.content || []).find(c => c.type === 'text') || {}).text || '';
  const s = txt.indexOf('{'), e = txt.lastIndexOf('}');
  if(s < 0 || e < s) throw new Error('금액을 읽지 못했어요');
  return JSON.parse(txt.slice(s, e + 1));
}

window.uploadCardDiscount = async (input) => {
  const files = [...(input.files || [])];
  input.value = '';
  if(!files.length) return;
  let apiKey = (localStorage.getItem('anthropic_api_key') || '').trim();
  if(!apiKey){
    apiKey = (prompt('Anthropic API 키를 입력해주세요 (sk-ant-로 시작, 사진 인식에 사용, 이 기기에만 저장돼요)') || '').replace(/\s+/g, '');
    if(!apiKey) return;
    localStorage.setItem('anthropic_api_key', apiKey);
  }
  const note = document.getElementById('card-discount-note');
  for(const f of files){
    try{
      note.textContent = '캡처 읽는 중…';
      const r = await extractCardDiscountFromImage(f, apiKey);
      const ym = /^\d{4}-\d{2}$/.test(String(r.month || '')) ? r.month : (prompt('연월을 읽지 못했어요. YYYY-MM 형식으로 입력해주세요 (예: 2026-09)') || '').trim();
      const amt = Math.round(Number(String(r.discount).replace(/[^0-9.]/g, '')) || 0);
      if(!/^\d{4}-\d{2}$/.test(ym) || amt <= 0){ alert('연월 또는 금액을 확인하지 못했어요.'); continue; }
      if(!confirm(`${ym} 삼성카드 할인금액 ${amt.toLocaleString('ko-KR')}원으로 등록할까요?`)) continue;
      await set(ref(db, `${CARD_DISCOUNT_PATH}/${ym}`), amt);
    }catch(er){
      if(/x-api-key|api key|authentication/i.test(er.message)){
        localStorage.removeItem('anthropic_api_key');
        alert('API 키가 올바르지 않아요. 저장된 키를 지웠으니, 캡처를 다시 올릴 때 올바른 키(sk-ant-로 시작)를 입력해주세요.');
        break;
      }
      alert('등록 실패: ' + er.message);
    }
  }
  note.textContent = '';
  await renderDashboard();
};

window.deleteCardDiscount = async (ym) => {
  if(!confirm(`${ym} 할인금액 기록을 삭제할까요?`)) return;
  await remove(ref(db, `${CARD_DISCOUNT_PATH}/${ym}`)).catch(er => alert('삭제 실패: ' + er.message));
  await renderDashboard();
};

// 카드별(항목 이름별) 월별 사용액 추이
function renderCardByCard(months, byCard, discounts = {}){
  const el = document.getElementById('dash-cards');
  const names = Object.keys(byCard)
    .map(n => ({ n, tot: Object.values(byCard[n]).reduce((s, v) => s + v, 0) }))
    .filter(x => x.tot > 0 && !x.n.includes('통합'))
    .sort((x, y) => y.tot - x.tot);
  if(!names.length){ el.innerHTML = ''; return; }
  const dMonths = Object.keys(discounts).sort();
  const uploadHtml = `<div class="card-discount-box"><div class="card-discount-head"><b>삼성카드 할인금액 등록</b><label class="card-discount-btn">📷 캡처 올리기<input type="file" accept="image/*" multiple style="display:none" onchange="uploadCardDiscount(this)"></label></div><div class="n" id="card-discount-note">삼성카드 앱 \"아낀금액\" 화면 캡처를 올리면 월과 금액을 읽어요. 캡처의 N월(이용월) 할인금액은 가계부 N+1월 막대에 할인율로 표시돼요.</div>${dMonths.length ? '<div class="card-discount-list">' + dMonths.map(m => `<span>${m.slice(2).replace('-', '.')} ${Number(discounts[m]).toLocaleString('ko-KR')}원 <button onclick="deleteCardDiscount('${m}')">✕</button></span>`).join('') + '</div>' : ''}</div>`;
  const barW = 30, gap = 12, chartH = 130;
  // 모든 카드가 같은 눈금(금액 대비 높이 동일)을 쓰도록 전체 최대값 기준
  const globalMax = Math.max(1, ...names.flatMap(({ n }) => months.map(ym => byCard[n][ym] || 0)));
  el.innerHTML = '<div class="dash-title" style="margin-top:20px; border-top:1px solid var(--line); padding-top:16px;">카드별 월별 사용액 추이</div>' + uploadHtml + names.map(({ n }) => {
    const vals = months.map(ym => ({ ym, total: byCard[n][ym] || 0 }));
    const max = globalMax;
    const nz = vals.filter(v => v.total > 0);
    const avg = nz.length ? Math.round(nz.reduce((s, v) => s + v.total, 0) / nz.length) : 0;
    const last = nz.length ? nz[nz.length - 1] : null;
    const svgW = vals.length * (barW + gap) + gap;
    let bars = '';
    vals.forEach((v, i) => {
      const x = gap + i * (barW + gap);
      const h = Math.round((v.total / max) * (chartH - 36));
      const y = chartH - h - 22;
      bars += `<rect x="${x}" y="${y}" width="${barW}" height="${Math.max(h, 2)}" rx="5" fill="${v.total > 0 ? '#5B7FA6' : '#E7E4DD'}"></rect>
        <text x="${x + barW / 2}" y="${y - 5}" font-size="9.5" text-anchor="middle" fill="#2B2A28">${v.total ? Math.round(v.total / 10000).toLocaleString('ko-KR') + '만' : '-'}</text>
        <text x="${x + barW / 2}" y="${chartH - 6}" font-size="9.5" text-anchor="middle" fill="#8A8680">${v.ym.slice(2).replace('-', '.')}</text>`;
    });
    // 삼성카드: 월별 할인율(할인금액 ÷ 그 달 사용액) 표시
    let rateRow = '', svgH = chartH;
    if(n.includes('삼성카드') && dMonths.length){
      svgH = chartH + 16;
      vals.forEach((v, i) => {
        // 가계부 N월 금액 = (N-1)월 사용분 → 캡처의 (N-1)월 할인금액과 짝지음
        const [yy, mm] = v.ym.split('-').map(Number);
        const prevYm = mm === 1 ? `${yy - 1}-12` : `${yy}-${String(mm - 1).padStart(2, '0')}`;
        const d = Number(discounts[prevYm]) || 0;
        const x = gap + i * (barW + gap) + barW / 2;
        if(d > 0 && v.total > 0) rateRow += `<text x="${x}" y="${chartH + 11}" font-size="10" font-weight="700" text-anchor="middle" fill="#C4622D">${(d / v.total * 100).toFixed(1)}%</text>`;
      });
    }
    const rateNote = (n.includes('삼성카드') && dMonths.length) ? '<div class="n" style="padding:0 6px 4px;font-size:11px;color:#C4622D;">아래 주황색 숫자 = 할인율 (전월 사용분 할인금액 ÷ 그 달 카드 금액)</div>' : '';
    return `<div class="dash-card-sub">
      <div class="dash-card-sub-head"><b>${escapeHtml(n)}</b><span>평균 ${won(avg)}${last ? ` · 최근 ${won(last.total)}` : ''}</span></div>
      ${rateNote}<div class="dash-chart-wrap dash-card-chart"><svg viewBox="0 0 ${svgW} ${svgH}" width="${Math.max(svgW, 300)}" height="${svgH}" style="display:block;">${bars}${rateRow}</svg></div>
    </div>`;
  }).join('');
  requestAnimationFrame(() => el.querySelectorAll('.dash-card-chart').forEach(c => { c.scrollLeft = c.scrollWidth; }));
}

let donationItemsByMonth = {};
let coffeeItemsByMonth = {};
let lectureItemsByMonth = {};

async function getCategoryItemStats(matchFn){
  const snap = await get(ref(db, ROOT));
  const allMonths = snap.exists() ? snap.val() : {};
  const months = Object.keys(allMonths).sort();
  const itemsByMonth = {};
  const results = months.map(ym => {
    const data = allMonths[ym] || {};
    let total = 0;
    const items = [];
    Object.values(data).forEach(it => {
      if(matchFn(it)){
        total += Number(it.amount)||0;
        items.push({ name: it.name || '(이름 없음)', amount: Number(it.amount)||0 });
      }
    });
    itemsByMonth[ym] = items;
    return { ym, total };
  });
  const total = results.reduce((s,r) => s+r.total, 0);
  return { results, total, itemsByMonth };
}

async function getDonationStats(){
  const { results, total, itemsByMonth } = await getCategoryItemStats(
    it => (it.category||'').includes('후원') && it.type === 'variable'
  );
  donationItemsByMonth = itemsByMonth;
  return { results, total };
}

async function getCoffeeStats(){
  const { results, total, itemsByMonth } = await getCategoryItemStats(
    it => (it.category||'').includes('커피') && it.type === 'variable'
  );
  coffeeItemsByMonth = itemsByMonth;
  return { results, total };
}

function renderMonthlyBreakdown(itemsByMonth, listElId, idPrefix, emptyMsg){
  const listEl = document.getElementById(listElId);
  const months = Object.keys(itemsByMonth)
    .filter(ym => (itemsByMonth[ym] || []).length > 0)
    .sort()
    .reverse();

  if(months.length === 0){
    listEl.innerHTML = `<div class="donation-breakdown-empty">${emptyMsg}</div>`;
    return;
  }

  listEl.innerHTML = months.map(ym => {
    const items = (itemsByMonth[ym] || []).slice().sort((a,b) => b.amount-a.amount);
    const monthTotal = items.reduce((s,it) => s+it.amount, 0);
    const rows = items.map(it => `
      <div class="donation-breakdown-row">
        <span class="n">${escapeHtml(it.name)}</span>
        <span class="a">${won(it.amount)}</span>
      </div>
    `).join('');
    return `
      <div class="donation-month-group" id="${idPrefix}-month-${ym}">
        <div class="donation-month-head">${ymLabel(ym)} <span>${won(monthTotal)}</span></div>
        ${rows}
      </div>
    `;
  }).join('');
}

window.toggleBreakdown = (titleId, listId) => {
  const t = document.getElementById(titleId), l = document.getElementById(listId);
  const open = l.style.display === 'none';
  l.style.display = open ? 'block' : 'none';
  t.classList.toggle('open', open);
};

function renderDonationBreakdown(){
  renderMonthlyBreakdown(donationItemsByMonth, 'donation-breakdown', 'donation', '후원 내역이 없어요.');
}

function renderCoffeeBreakdown(){
  renderMonthlyBreakdown(coffeeItemsByMonth, 'coffee-breakdown', 'coffee', '커피 지출 내역이 없어요.');
}

async function renderDonationDashboard(){
  document.getElementById('donation-breakdown').innerHTML = '<div class="dash-loading">불러오는 중...</div>';

  const { results } = await getDonationStats();

  if(results.length === 0){
    document.getElementById('donation-breakdown-title').style.display = 'none';
    document.getElementById('donation-breakdown').innerHTML = '<div class="donation-breakdown-empty">변동지출 탭에 카테고리명에 "후원"이 들어간 데이터가 없어요.</div>';
    document.getElementById('donation-yearly').innerHTML = '';
  } else {
    document.getElementById('donation-breakdown-title').style.display = 'flex';
    renderDonationBreakdown();
    renderYearlyBoxes('donation-yearly', computeYearlyTotals(results));
  }

  await renderLectureFeeDashboard();
  await renderCoffeeDashboard();
}

async function renderCoffeeDashboard(){
  document.getElementById('coffee-breakdown').innerHTML = '<div class="dash-loading">불러오는 중...</div>';
  const { results } = await getCoffeeStats();

  if(results.length === 0){
    document.getElementById('coffee-breakdown-title').style.display = 'none';
    document.getElementById('coffee-breakdown').innerHTML = '<div class="donation-breakdown-empty">변동지출 탭에 카테고리명에 "커피"가 들어간 항목이 없어요.</div>';
    document.getElementById('coffee-yearly').innerHTML = '';
    return;
  }
  document.getElementById('coffee-breakdown-title').style.display = 'flex';
  renderCoffeeBreakdown();
  renderYearlyBoxes('coffee-yearly', computeYearlyTotals(results));
}

function computeYearlyTotals(results){
  const years = {};
  results.forEach(r => {
    const y = r.ym.slice(0,4);
    years[y] = (years[y]||0) + r.total;
  });
  return Object.keys(years).sort().map(y => ({ year: y, total: years[y] }));
}

function renderYearlyBoxes(containerId, yearlyData){
  const el = document.getElementById(containerId);
  if(!el) return;
  if(yearlyData.length === 0){ el.innerHTML = ''; return; }
  el.innerHTML = yearlyData.map(y => `
    <div class="samsung-total-box"><div class="t">${y.year}년</div><div class="v">${won(y.total)}</div></div>
  `).join('');
}

async function getLectureFeeStats(){
  const { results, total, itemsByMonth } = await getCategoryItemStats(
    it => it.type === 'income' && (it.name||'').includes('강의비')
  );
  lectureItemsByMonth = itemsByMonth;
  return { results, total };
}

async function renderLectureFeeDashboard(){
  const { results } = await getLectureFeeStats();
  const latestTag = document.getElementById('lecture-latest');
  if(results.length === 0 || results.every(r => r.total === 0)){
    document.getElementById('lecture-yearly').innerHTML = '';
    document.getElementById('lecture-breakdown-title').style.display = 'none';
    document.getElementById('lecture-breakdown').style.display = 'none';
    if(latestTag) latestTag.textContent = '';
    return;
  }
  renderYearlyBoxes('lecture-yearly', computeYearlyTotals(results));
  document.getElementById('lecture-breakdown-title').style.display = 'flex';
  renderMonthlyBreakdown(lectureItemsByMonth, 'lecture-breakdown', 'lecture', '강의비 내역이 없어요.');

  const withData = results.filter(r => r.total > 0);
  const latest = withData[withData.length - 1];
  if(latestTag && latest){
    latestTag.innerHTML = `· 최근 반영 ${ymLabel(latest.ym)} <b>${won(latest.total)}</b>`;
  }
}

const SAMSUNG_PATH = 'budget_app/samsungCardUsage';

let samsungEditMode = false;

const API_EXPIRY_PATH = 'budget_app/apiKeyExpiry';
const API_NAME_PATH = 'budget_app/apiKeyName';
function renderApiExpiryNote(v){
  const note = document.getElementById('api-expiry-note');
  if(!v){ note.textContent = ''; note.className = ''; return; }
  const days = Math.round((new Date(v + 'T00:00:00') - new Date(new Date().toDateString())) / 86400000);
  note.textContent = days > 0 ? `D-${days}` : days === 0 ? '오늘 만료' : `만료됨 (${-days}일 지남)`;
  note.className = days <= 14 ? 'api-expiry-warn' : '';
}
async function setupApiExpiry(){
  const inp = document.getElementById('api-expiry');
  inp.onchange = async () => {
    renderApiExpiryNote(inp.value);
    try{ await set(ref(db, API_EXPIRY_PATH), inp.value || null); }catch(e){ alert('만료일 저장 실패: ' + e.message); }
  };
  const nameInp = document.getElementById('api-key-name');
  nameInp.onchange = async () => {
    try{ await set(ref(db, API_NAME_PATH), nameInp.value.trim() || null); }catch(e){ alert('키 이름 저장 실패: ' + e.message); }
  };
  try{
    const ns = await get(ref(db, API_NAME_PATH));
    nameInp.value = ns.exists() ? ns.val() : '';
  }catch(e){}
  try{
    const s = await get(ref(db, API_EXPIRY_PATH));
    inp.value = s.exists() ? s.val() : '';
    renderApiExpiryNote(inp.value);
  }catch(e){}
}

function subscribeSamsungList(){
  const keyInput = document.getElementById('samsung-api-key');
  const savedKey = localStorage.getItem('anthropic_api_key');
  if(savedKey) keyInput.value = savedKey;
  keyInput.onchange = () => localStorage.setItem('anthropic_api_key', keyInput.value.trim());
  setupApiExpiry();

  samsungListener = onValue(ref(db, SAMSUNG_PATH), (snap) => {
    samsungEntries = snap.exists() ? snap.val() : {};
    renderSamsungList();
  });
}

window.toggleSamsungEdit = () => {
  samsungEditMode = !samsungEditMode;
  const btn = document.getElementById('samsung-edit-btn');
  btn.textContent = samsungEditMode ? '완료' : '편집';
  btn.classList.toggle('on', samsungEditMode);
  renderSamsungList();
};

const samsungMonthOpen = {};
function renderSamsungList(){
  const listEl = document.getElementById('samsung-list');
  const totalEl = document.getElementById('samsung-total');
  const discountTotalEl = document.getElementById('samsung-discount-total');
  const discountRateEl = document.getElementById('samsung-discount-rate');
  const entries = Object.entries(samsungEntries).sort((a,b) => (b[1].ts||0)-(a[1].ts||0));

  const totalAmount = entries.reduce((s,[id,e]) => s + (Number(e.amount)||0), 0);
  const totalDiscount = entries.reduce((s,[id,e]) => s + (Number(e.discount)||0), 0);
  const overallRate = totalAmount > 0 ? Math.round((totalDiscount/totalAmount)*1000)/10 : 0;

  totalEl.textContent = won(totalAmount);
  discountTotalEl.textContent = won(totalDiscount);
  discountRateEl.textContent = `${overallRate}%`;

  renderSamsungTrends();

  if(entries.length === 0){
    listEl.innerHTML = '<div class="samsung-empty">아직 등록된 사용내역이 없어요. 아래에서 사진을 업로드해보세요.</div>';
    return;
  }

  listEl.innerHTML = '';
  // 월별 묶음(테두리 박스): 항목의 월 = 직접 지정한 ym → 내역 날짜 → 등록 시각 순
  const monthOf = (e) => e.ym || (e.date && /^\d{4}-\d{2}/.test(e.date) ? e.date.slice(0, 7) : (e.ts ? `${new Date(e.ts).getFullYear()}-${pad(new Date(e.ts).getMonth()+1)}` : '기타'));
  const groupMap = {};
  entries.forEach(([id, e]) => { (groupMap[monthOf(e)] = groupMap[monthOf(e)] || []).push(e); });
  const groupEls = {};
  const sortedMonths = Object.keys(groupMap).sort().reverse();
  sortedMonths.forEach((m, mi) => {
    const arr = groupMap[m];
    const sumA = arr.reduce((s, e) => s + (Number(e.amount) || 0), 0);
    const sumD = arr.reduce((s, e) => s + (Number(e.discount) || 0), 0);
    const g = document.createElement('div');
    g.className = 'samsung-month-group';
    const isOpen = samsungMonthOpen[m] !== undefined ? samsungMonthOpen[m] : mi === 0;
    if(!isOpen) g.classList.add('collapsed');
    g.innerHTML = `<div class="smg-head"><b><i class="smg-arrow"></i>${m === '기타' ? m : m.replace('-', '년 ') + '월'}</b><span>${arr.length}건 · ${won(sumA)}${sumD > 0 ? ` · 할인 ${won(sumD)}` : ''}</span></div>`;
    g.querySelector('.smg-head').onclick = () => {
      const nowCollapsed = g.classList.toggle('collapsed');
      samsungMonthOpen[m] = !nowCollapsed;
    };
    listEl.appendChild(g);
    groupEls[m] = g;
  });
  entries.forEach(([id, e]) => {
    const row = document.createElement('div');
    row.className = 'samsung-entry';
    const rateText = e.discount > 0 ? ` · <span class="se-rate">할인율 ${e.discountRate}%</span>` : '';
    const monthKey = e.ym || (e.ts ? `${new Date(e.ts).getFullYear()}-${pad(new Date(e.ts).getMonth()+1)}` : '');
    let fullDate = e.date;
    if(!fullDate && e.ts){
      const d = new Date(e.ts);
      fullDate = `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
    }
    row.innerHTML = `
      <div class="se-main">
        <div class="se-label">${escapeHtml(e.label || '사용내역')} — ${won(e.amount)} <span class="se-month">${fullDate || monthKey}</span></div>
        <div class="se-sub">할인액 ${won(e.discount||0)}${rateText}</div>
      </div>
      ${samsungEditMode ? '<button class="se-move">📅</button><button class="se-del">✕</button>' : ''}
    `;
    if(samsungEditMode){
      row.querySelector('.se-move').onclick = () => {
        const input = prompt('이 내역을 옮길 달을 입력해주세요 (예: 2026-06)', monthKey || currentYm);
        if(input === null) return;
        const trimmed = input.trim();
        if(!/^\d{4}-\d{2}$/.test(trimmed)){ alert('YYYY-MM 형식으로 입력해주세요 (예: 2026-06)'); return; }
        update(ref(db, `${SAMSUNG_PATH}/${id}`), { ym: trimmed }).catch(er => alert('이동 실패: '+er.message));
      };
      row.querySelector('.se-del').onclick = () => {
        if(confirm('이 내역을 삭제할까요?')) remove(ref(db, `${SAMSUNG_PATH}/${id}`)).catch(er => alert('삭제 실패: '+er.message));
      };
    }
    groupEls[monthOf(e)].appendChild(row);
  });
}

function computeSamsungMonthly(){
  const months = {};
  Object.values(samsungEntries).forEach(e => {
    let key = e.ym;
    if(!key){
      const d = new Date(e.ts || Date.now());
      key = `${d.getFullYear()}-${pad(d.getMonth()+1)}`;
    }
    if(!months[key]) months[key] = { amount:0, discount:0 };
    months[key].amount += Number(e.amount)||0;
    months[key].discount += Number(e.discount)||0;
  });
  return Object.keys(months).sort().map(key => {
    const m = months[key];
    const rate = m.amount > 0 ? Math.round((m.discount/m.amount)*1000)/10 : 0;
    return { ym: key, amount: m.amount, discount: m.discount, rate };
  });
}

const SAMSUNG_DISCOUNT_CAP = 15000;

const CONDOLENCE_PATH = 'budget_app/condolenceRecords';

function subscribeCondolenceList(){
  condolenceListener = onValue(ref(db, CONDOLENCE_PATH), (snap) => {
    condolenceEntries = snap.exists() ? snap.val() : {};
    Object.values(condolenceEntries).forEach(e => { if(e && e.sender === '전공의') e.sender = '계대FM'; });
    renderCondolenceList();
  });
}

window.toggleCondolenceEdit = () => {
  condolenceEditMode = !condolenceEditMode;
  const btn = document.getElementById('condolence-edit-btn');
  btn.textContent = condolenceEditMode ? '완료' : '편집';
  btn.classList.toggle('on', condolenceEditMode);
  renderCondolenceList();
};

window.addCondolenceAmount = (delta) => {
  const input = document.getElementById('condolence-amount');
  const cur = Number(String(input.value).replace(/[^0-9]/g,'')) || 0;
  input.value = (cur + delta).toLocaleString('ko-KR');
};
window.resetCondolenceAmount = () => { document.getElementById('condolence-amount').value = ''; };
window.formatCondolenceAmount = () => {
  const input = document.getElementById('condolence-amount');
  const n = Number(String(input.value).replace(/[^0-9]/g,'')) || 0;
  input.value = n ? n.toLocaleString('ko-KR') : '';
};

window.addCondolenceEntry = () => {
  const nameInput = document.getElementById('condolence-name');
  const recipientInput = document.getElementById('condolence-recipient');
  const senderInput = document.getElementById('condolence-sender');
  const methodInput = document.getElementById('condolence-method');
  const amountInput = document.getElementById('condolence-amount');

  const name = nameInput.value.trim();
  const recipient = recipientInput.value;
  const sender = senderInput.value;
  const method = methodInput.value;
  const digits = String(amountInput.value).replace(/[^0-9]/g,'');
  const amount = Number(digits) || 0;

  if(!name){ alert('이름/관계를 입력해주세요.'); return; }
  if(amount <= 0){ alert('금액을 입력해주세요.'); return; }

  push(ref(db, CONDOLENCE_PATH), { name, recipient, sender, method, amount, ts: Date.now() })
    .then(() => {
      nameInput.value = '';
      amountInput.value = '';
      nameInput.focus();
    })
    .catch(er => alert('저장 실패: '+er.message));
};


let condolenceSearchQuery = '';
window.setCondolenceSearch = (v) => { condolenceSearchQuery = String(v || '').trim().toLowerCase(); renderCondolenceList(); };
window.clearCondolenceSearch = () => {
  document.getElementById('condolence-search').value = '';
  condolenceSearchQuery = '';
  renderCondolenceList();
};

function buildCondolenceText(who, entryMap){
  const all = Object.values(entryMap).sort((a,b) => (a.ts||0)-(b.ts||0));
  const recipientOrder = ['나','아내','어머니'];
  const senderOrder = ['대구동산','동신교회','계대FM','베데스다','경대의전','지인','기타'];
  const methodOrder = ['부의함','계좌이체'];
  const sum = (arr) => arr.reduce((t,e) => t + (Number(e.amount)||0), 0);
  const groupBy = (arr, keyFn, order) => {
    const g = {};
    arr.forEach(e => { const k = keyFn(e); (g[k] = g[k] || []).push(e); });
    const keys = [...order.filter(k => g[k]), ...Object.keys(g).filter(k => !order.includes(k))];
    return keys.map(k => [k, g[k]]);
  };
  const line = (e, i) => `${i+1}. ${e.name||''} · ${won(e.amount)}`;
  const renderSenders = (arr) => groupBy(arr, e => e.sender || '기타', senderOrder).map(([sd, sArr]) => {
    const subs = groupBy(sArr, e => e.method || '경로 미지정', methodOrder).map(([m, mArr]) =>
      `    ▸ ${m} ${mArr.length}건 · ${won(sum(mArr))}\n` + mArr.map(line).join('\n')
    ).join('\n');
    return `  [${sd}] ${sArr.length}건 · ${won(sum(sArr))}\n${subs}`;
  }).join('\n');
  const renderRecipient = (r, arr) => `■ ${r} ${arr.length}건 · ${won(sum(arr))}\n${renderSenders(arr)}`;
  if(who === '전체'){
    const body = groupBy(all, e => e.recipient || '나', recipientOrder).map(([r, arr]) => renderRecipient(r, arr)).join('\n\n');
    return `📔 부조금 명단 (전체)\n총 ${all.length}건 · ${won(sum(all))}\n\n` + (all.length ? body : '내역이 없습니다.');
  }
  const arr = all.filter(e => (e.recipient || '나') === who);
  return `📔 부조금 명단 (${who})\n\n` + (arr.length ? renderRecipient(who, arr) : '내역이 없습니다.');
}

window.exportCondolence = async (who, mode) => {
  const text = buildCondolenceText(who, condolenceEntries);
  if(mode === 'copy'){
    try{ await navigator.clipboard.writeText(text); alert('복사했어요. 카톡에 붙여넣기 하세요.'); }
    catch(er){ prompt('아래 내용을 복사하세요', text); }
    return;
  }
  const blob = new Blob(['\uFEFF' + text], { type:'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `부조금_${who === '전체' ? '전체명단' : who}.txt`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

const CONDOLENCE_RECIPIENT_ORDER = ['나','아내','어머니'];
const CONDOLENCE_SENDER_OPTIONS = ['대구동산','동신교회','계대FM','베데스다','경대의전','지인','기타'];
const CONDOLENCE_METHOD_OPTIONS = ['부의함','계좌이체'];

function condolenceSelectHTML(cls, options, current){
  return `<select class="${cls}">` + options.map(o =>
    `<option value="${escapeHtml(o)}"${o === current ? ' selected' : ''}>${escapeHtml(o)}</option>`
  ).join('') + `</select>`;
}

function renderCondolenceList(){
  const listEl = document.getElementById('condolence-list');
  const receivedTotalEl = document.getElementById('condolence-received-total');
  const meTotalEl = document.getElementById('condolence-total-me');
  const wifeTotalEl = document.getElementById('condolence-total-wife');
  const motherTotalEl = document.getElementById('condolence-total-mother');

  const entries = Object.entries(condolenceEntries).sort((a,b) => (b[1].ts||0)-(a[1].ts||0));

  const sumBy = (recipient) => entries.filter(([id,e]) => (e.recipient||'나') === recipient).reduce((s,[id,e]) => s + (Number(e.amount)||0), 0);
  const totalAmount = entries.reduce((s,[id,e]) => s + (Number(e.amount)||0), 0);

  receivedTotalEl.textContent = won(totalAmount);
  meTotalEl.textContent = won(sumBy('나'));
  wifeTotalEl.textContent = won(sumBy('아내'));
  motherTotalEl.textContent = won(sumBy('어머니'));

  const lastTagEl = document.getElementById('condolence-last-entry');
  if(entries.length > 0){
    const [, lastE] = entries[0];
    const t = new Date(lastE.ts || Date.now());
    const timeStr = t.toLocaleTimeString('ko-KR', { hour:'2-digit', minute:'2-digit' });
    lastTagEl.innerHTML = `· 마지막 입력 <b>${escapeHtml(lastE.name || '')}</b> (${escapeHtml(lastE.recipient || '나')}) ${timeStr}`;
  } else {
    lastTagEl.innerHTML = '';
  }

  if(entries.length === 0){
    listEl.innerHTML = '<div class="samsung-empty">아직 등록된 부조금 기록이 없어요. 위에서 추가해보세요.</div>';
    return;
  }

  const searchInfoEl = document.getElementById('condolence-search-info');
  const smsDone = entries.filter(([id,e]) => e.smsSent).length;
  document.getElementById('condolence-sms-count').textContent = `· 문자 전송 ${smsDone}/${entries.length}건`;
  const q = condolenceSearchQuery;
  const listEntries = q ? entries.filter(([id,e]) => {
    const hay = [e.name, e.sender || '기타', e.recipient || '나', e.method, String(e.amount||0), (Number(e.amount)||0).toLocaleString('ko-KR')].join(' ').toLowerCase();
    return hay.includes(q);
  }) : entries;
  if(q){
    const found = listEntries.reduce((t,[id,e]) => t + (Number(e.amount)||0), 0);
    searchInfoEl.textContent = `검색 결과 ${listEntries.length}건 · ${won(found)}`;
  } else {
    searchInfoEl.textContent = '';
  }
  if(q && listEntries.length === 0){
    listEl.innerHTML = '<div class="samsung-empty">검색 결과가 없어요.</div>';
    return;
  }

  const sumPairs = (pairs) => pairs.reduce((t,[i,e]) => t + (Number(e.amount)||0), 0);
  const groupPairs = (pairs, keyFn, order) => {
    const g = {};
    pairs.forEach(p => { const k = keyFn(p[1]); (g[k] = g[k] || []).push(p); });
    const keys = [...order.filter(k => g[k]), ...Object.keys(g).filter(k => !order.includes(k))];
    return keys.map(k => [k, g[k]]);
  };

  listEl.innerHTML = '';
  const flatItems = [];
  groupPairs(listEntries, e => e.recipient || '나', CONDOLENCE_RECIPIENT_ORDER).forEach(([rKey, rPairs]) => {
    flatItems.push({ hdr:'condolence-group-header', label:'받은 사람: ' + rKey, count:rPairs.length, total:sumPairs(rPairs) });
    groupPairs(rPairs, e => e.sender || '기타', CONDOLENCE_SENDER_OPTIONS).forEach(([sKey, sPairs]) => {
      flatItems.push({ hdr:'condolence-sender-header', label:sKey, count:sPairs.length, total:sumPairs(sPairs) });
      groupPairs(sPairs, e => e.method || '경로 미지정', CONDOLENCE_METHOD_OPTIONS).forEach(([mKey, mPairs]) => {
        flatItems.push({ hdr:'condolence-sub-header', label:mKey, count:mPairs.length, total:sumPairs(mPairs) });
        mPairs.forEach(p => flatItems.push(p));
      });
    });
  });

  flatItems.forEach((item) => {
      if(item.hdr){
        const hd = document.createElement('div');
        hd.className = item.hdr;
        hd.innerHTML = `<span>${escapeHtml(item.label)} (${item.count}건)</span><span>${won(item.total)}</span>`;
        listEl.appendChild(hd);
        return;
      }
      const [id, e] = item;
      const row = document.createElement('div');
      row.className = 'samsung-entry condolence-entry';

      if(condolenceEditMode){
        row.innerHTML = `
          <div class="condolence-edit-row">
            <input class="ce-name" type="text" value="${escapeHtml(e.name || '')}">
            <div class="ce-edit-bottom">
              ${condolenceSelectHTML('ce-recipient', CONDOLENCE_RECIPIENT_ORDER, e.recipient || '나')}
              ${condolenceSelectHTML('ce-sender', CONDOLENCE_SENDER_OPTIONS, e.sender || '기타')}
              ${condolenceSelectHTML('ce-method', CONDOLENCE_METHOD_OPTIONS, e.method || '부의함')}
              <input class="ce-amount" type="text" inputmode="numeric" value="${Number(e.amount)||0}">
            </div>
          </div>
          <button class="se-del">✕</button>
        `;
        const path = `${CONDOLENCE_PATH}/${id}`;
        row.querySelector('.ce-name').onblur = (ev) => {
          const v = ev.target.value.trim();
          if(v) update(ref(db, path), { name: v }).catch(er => alert('수정 실패: '+er.message));
        };
        row.querySelector('.ce-recipient').onchange = (ev) => {
          update(ref(db, path), { recipient: ev.target.value }).catch(er => alert('수정 실패: '+er.message));
        };
        row.querySelector('.ce-sender').onchange = (ev) => {
          update(ref(db, path), { sender: ev.target.value }).catch(er => alert('수정 실패: '+er.message));
        };
        row.querySelector('.ce-method').onchange = (ev) => {
          update(ref(db, path), { method: ev.target.value }).catch(er => alert('수정 실패: '+er.message));
        };
        row.querySelector('.ce-amount').onblur = (ev) => {
          const digits = String(ev.target.value).replace(/[^0-9]/g,'');
          const amount = Number(digits) || 0;
          update(ref(db, path), { amount }).catch(er => alert('수정 실패: '+er.message));
        };
        row.querySelector('.se-del').onclick = () => {
          if(confirm('이 기록을 삭제할까요?')) remove(ref(db, path)).catch(er => alert('삭제 실패: '+er.message));
        };
      } else {
        row.classList.toggle('sms-done', !!e.smsSent);
        row.innerHTML = `
          <input type="checkbox" class="ce-sms" title="문자 전송 완료" ${e.smsSent ? 'checked' : ''}>
          <div class="se-main">
            <div class="se-label">${escapeHtml(e.name || '')}</div>
            <div class="se-sub">${escapeHtml(e.sender || '기타')}</div>
          </div>
          <div class="ce-amount-big">${won(e.amount)}</div>
        `;
        row.querySelector('.ce-sms').onchange = (ev) => {
          update(ref(db, `${CONDOLENCE_PATH}/${id}`), { smsSent: ev.target.checked }).catch(er => alert('저장 실패: '+er.message));
        };
      }
      listEl.appendChild(row);
  });
}

function buildComboChartSVG(data){
  if(data.length === 0) return '<div class="dash-loading">아직 데이터가 없어요.</div>';
  const barW = 44, gap = 16, chartH = 240;
  const bottomPad = 22;
  // Top band: reserved exclusively for the discount-rate line + its labels + cap stars.
  const lineDotTop = 26, lineDotBottom = 96;
  const lineRangeH = lineDotBottom - lineDotTop;
  // Bottom band: reserved exclusively for bars + amount labels. Kept well clear of the line band above.
  const barZoneTop = 112, barZoneBottom = chartH - bottomPad;
  const barPlotH = barZoneBottom - barZoneTop;

  const svgW = data.length * (barW+gap) + gap;
  const maxAmount = Math.max(...data.map(d => d.amount), 1);
  const maxRate = Math.max(...data.map(d => d.rate), 1);

  let bars = '', labels = '', dots = '', badges = '';
  const linePoints = [];

  data.forEach((d, i) => {
    const x = gap + i*(barW+gap);
    const h = Math.round((d.amount/maxAmount) * barPlotH);
    const y = barZoneBottom - h;
    const capped = (d.discount||0) >= SAMSUNG_DISCOUNT_CAP;
    bars += `<rect x="${x}" y="${y}" width="${barW}" height="${Math.max(h,2)}" rx="6" fill="#5B7FA6"${capped ? ' stroke="#D4A017" stroke-width="2"' : ''}></rect>`;
    const amtLabel = d.amount ? Math.round(d.amount/10000).toLocaleString('ko-KR')+'만' : '-';
    labels += `<text x="${x+barW/2}" y="${y-6}" font-size="9.5" text-anchor="middle" fill="#2B2A28">${amtLabel}</text>`;
    if(capped){
      badges += `<text x="${x+barW/2}" y="12" font-size="13" text-anchor="middle">⭐</text>`;
    }

    const cx = x + barW/2;
    const cy = lineDotBottom - (d.rate/maxRate) * lineRangeH;
    linePoints.push(`${cx},${cy}`);
    dots += `<circle cx="${cx}" cy="${cy}" r="3.5" fill="#C4622D"></circle>
      <text x="${cx}" y="${cy-8}" font-size="9.5" text-anchor="middle" fill="#C4622D" font-weight="700">${d.rate}%</text>`;

    labels += `<text x="${cx}" y="${chartH-4}" font-size="10" text-anchor="middle" fill="#8A8680">${d.ym.slice(2).replace('-','.')}</text>`;
  });

  const linePath = `<polyline points="${linePoints.join(' ')}" fill="none" stroke="#C4622D" stroke-width="2"></polyline>`;
  return `<svg viewBox="0 0 ${svgW} ${chartH}" width="${Math.max(svgW, 260)}" height="250" style="display:block;">${bars}${linePath}${dots}${labels}${badges}</svg>`;
}

function buildDiscountChartSVG(data){
  if(data.length === 0) return '<div class="dash-loading">아직 데이터가 없어요.</div>';
  const barW = 44, gap = 16, chartH = 190;
  const topPad = 26, bottomPad = 22;
  const plotH = chartH - topPad - bottomPad;
  const svgW = data.length * (barW+gap) + gap;
  const scaleMax = Math.max(...data.map(d => d.discount), SAMSUNG_DISCOUNT_CAP) * 1.15;

  let bars = '', labels = '';
  data.forEach((d, i) => {
    const x = gap + i*(barW+gap);
    const h = Math.round(((d.discount||0)/scaleMax) * plotH);
    const y = chartH - bottomPad - h;
    const capped = (d.discount||0) >= SAMSUNG_DISCOUNT_CAP;
    bars += `<rect x="${x}" y="${y}" width="${barW}" height="${Math.max(h,2)}" rx="6" fill="${capped ? '#D4A017' : '#C4622D'}"></rect>`;
    const label = d.discount ? won(d.discount) : '-';
    labels += `<text x="${x+barW/2}" y="${y-6}" font-size="9.5" text-anchor="middle" fill="#2B2A28">${label}${capped ? ' ⭐' : ''}</text>`;
    labels += `<text x="${x+barW/2}" y="${chartH-4}" font-size="10" text-anchor="middle" fill="#8A8680">${d.ym.slice(2).replace('-','.')}</text>`;
  });

  const capY = chartH - bottomPad - (SAMSUNG_DISCOUNT_CAP/scaleMax) * plotH;
  const capLine = `<line x1="0" y1="${capY}" x2="${svgW}" y2="${capY}" stroke="#D4A017" stroke-width="1.5" stroke-dasharray="4,3"></line>
    <text x="4" y="${capY-4}" font-size="10" fill="#D4A017" font-weight="700">한도 15,000원</text>`;

  return `<svg viewBox="0 0 ${svgW} ${chartH}" width="${Math.max(svgW, 260)}" height="200" style="display:block;">${bars}${capLine}${labels}</svg>`;
}

function renderSamsungTrends(){
  const monthly = computeSamsungMonthly();
  document.getElementById('samsung-amount-chart').innerHTML = buildComboChartSVG(monthly);
  document.getElementById('samsung-discount-chart').innerHTML = buildDiscountChartSVG(monthly);
  ['samsung-amount-chart','samsung-discount-chart'].forEach(id => {
    const el = document.getElementById(id);
    el.scrollLeft = el.scrollWidth;
    requestAnimationFrame(() => { el.scrollLeft = el.scrollWidth; });
  });
}

async function extractOneSamsungImage(file, apiKey){
  const base64 = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target.result.split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true'
    },
    body: JSON.stringify({
      model: 'claude-sonnet-5',
      max_tokens: 300,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: file.type, data: base64 } },
          { type: 'text', text: '이 이미지는 카드 사용내역/영수증이거나 카드사 앱 화면(예: 삼성카드 앱의 이용내역·청구할인 화면)입니다. 화면에 숫자가 여러 개 있을 수 있으니 주의해서 구분하세요: "amount"는 반드시 "이용금액"이라고 표시된 실제 사용(결제) 금액이고, 상단 요약으로 보이는 "총 N건 OOO원"이나 "청구할인/캐시백/포인트" 요약 숫자를 amount로 쓰면 안 됩니다. "discount"는 할인/청구할인/캐시백/포인트 등으로 표시된 금액입니다(없으면 0). 가맹점명이나 항목명이 있으면 label로 사용하세요. 이용일자(결제일)가 화면에 보이면 YYYY-MM-DD 형식으로 date에 넣으세요(연도가 안 보이면 지금 연도로 추정, 날짜 자체가 전혀 안 보이면 date는 null). 오직 JSON 형식으로만 응답하고 다른 설명은 하지 마세요. 형식: {"label":"가맹점명 또는 항목명(모르면 \\"사용내역\\")","amount":숫자(원 단위, "이용금액" 실제 결제금액),"discount":숫자(할인액, 없으면 0),"date":"YYYY-MM-DD 또는 null"}' }
        ]
      }]
    })
  });
  const data = await res.json();
  if(data.error) throw new Error(data.error.message || 'API 오류');
  const textBlock = (data.content||[]).find(c => c.type === 'text');
  if(!textBlock) throw new Error('응답에서 텍스트를 찾지 못했어요');
  const cleaned = textBlock.text.replace(/```json|```/g, '').trim();
  const parsed = JSON.parse(cleaned);
  const amount = Number(parsed.amount) || 0;
  const discount = Number(parsed.discount) || 0;
  const discountRate = (amount > 0 && discount > 0) ? Math.round((discount/amount)*100) : 0;
  const dateMatch = typeof parsed.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date) ? parsed.date : null;
  return { label: parsed.label || '사용내역', amount, discount, discountRate, ts: Date.now(), ym: currentYm, date: dateMatch };
}

window.cleanupSamsungDuplicates = () => {
  const groups = {};
  Object.entries(samsungEntries).forEach(([id, e]) => {
    const key = `${Number(e.amount)||0}_${Number(e.discount)||0}_${e.ym||''}`;
    if(!groups[key]) groups[key] = [];
    groups[key].push(id);
  });
  const toDelete = [];
  Object.values(groups).forEach(ids => {
    if(ids.length > 1) toDelete.push(...ids.slice(1)); // keep the first, remove the rest
  });
  if(toDelete.length === 0){ alert('중복으로 보이는 내역이 없어요.'); return; }
  if(!confirm(`같은 금액·할인액·달로 겹치는 내역 ${toDelete.length}건을 삭제할까요? (그룹마다 1건만 남기고 나머지를 지워요)`)) return;
  const updates = {};
  toDelete.forEach(id => { updates[id] = null; });
  update(ref(db, SAMSUNG_PATH), updates)
    .then(() => showToast(`중복 내역 ${toDelete.length}건을 정리했어요`))
    .catch(e => alert('정리 실패: ' + e.message));
};

function findSamsungDuplicate(entry){
  return Object.values(samsungEntries).find(e =>
    Number(e.amount) === entry.amount &&
    Number(e.discount||0) === entry.discount &&
    e.ym === entry.ym
  );
}

window.extractSamsungUsage = async (input) => {
  const files = Array.from(input.files || []);
  if(files.length === 0) return;
  const apiKey = document.getElementById('samsung-api-key').value.trim();
  const statusEl = document.getElementById('samsung-status');
  if(!apiKey){ alert('API 키를 먼저 입력해주세요'); return; }

  let done = 0, failed = 0, skipped = 0;
  for(const file of files){
    statusEl.textContent = `${files.length}장 중 ${done+failed+skipped+1}번째 읽는 중...`;
    try{
      const entry = await extractOneSamsungImage(file, apiKey);
      const dup = findSamsungDuplicate(entry);
      if(dup){
        const addAnyway = confirm(
          `이미 등록된 것과 같은 내역으로 보여요.\n\n이번에 읽은 내용: ${entry.label} · ${won(entry.amount)} (할인 ${won(entry.discount)}) · ${ymLabel(entry.ym)}\n\n확인: 그래도 추가할게요 (진짜 다른 영수증인 경우)\n취소: 중복이니 건너뛸게요`
        );
        if(!addAnyway){ skipped++; continue; }
      }
      const newRef = push(ref(db, SAMSUNG_PATH));
      await set(newRef, entry);
      samsungEntries[newRef.key] = entry; // keep local copy in sync for subsequent duplicate checks in this same batch
      done++;
    } catch(err){
      failed++;
      console.error(err);
    }
  }
  const parts = [`${done}장 등록 완료`];
  if(skipped > 0) parts.push(`${skipped}장 중복으로 건너뜀`);
  if(failed > 0) parts.push(`${failed}장 실패`);
  statusEl.textContent = parts.join(', ');
  input.value = '';
};

function renderEmpty(ym){
  document.getElementById('empty-state').style.display = 'block';
  document.getElementById('categories-container').innerHTML = '';
  document.getElementById('tabs-area').style.display = 'none';
  document.getElementById('new-cat-btn').style.display = 'none';
  const priorMonths = availableMonths.filter(m => m < ym);
  const btn = document.getElementById('create-month-btn');
  if(priorMonths.length){
    document.getElementById('empty-text').textContent = `이 달의 가계부가 아직 없어요. ${priorMonths[priorMonths.length-1]} 데이터를 기준으로 만들까요? (고정 항목은 그대로, 변동 항목은 비워서 시작해요)`;
    btn.textContent = "이 달 만들기";
    btn.onclick = () => createCurrentMonth(priorMonths[priorMonths.length-1]);
  } else {
    document.getElementById('empty-text').textContent = "아직 가계부 데이터가 없어요. 빈 달로 시작할게요.";
    btn.textContent = "빈 달로 시작하기";
    btn.onclick = () => createCurrentMonth(null);
  }
}

window.createCurrentMonth = async (sourceYm) => {
  try{
    const updates = {};
    if(sourceYm){
      const snap = await get(ref(db, `${ROOT}/${sourceYm}`));
      const src = snap.exists() ? snap.val() : {};
      Object.entries(src).forEach(([id, item]) => {
        if(item.type === 'fixed' || item.type === 'expected' || item.type === 'asset'){
          if((item.type === 'expected' || item.type === 'asset') && item.recurring === false) return;
          updates[id] = { ...item, amount: item.amount || 0 };
        } else if(item.recurring !== false){
          updates[id] = { ...item, amount: 0 };
        }
      });
    }
    if(Object.keys(updates).length === 0){
      updates['__init__'] = { category:'고정지출', name:'첫 항목을 추가해주세요', note:'', type:'fixed', amount:0, order:10 };
    }
    await set(ref(db, `${ROOT}/${currentYm}`), updates);
    showToast("이 달 가계부를 만들었어요");
  } catch(e){
    alert("저장 실패: " + e.message + "\n\nFirebase 콘솔 > Realtime Database > 규칙(Rules)에서 budget_app 경로에 인증된 사용자 읽기/쓰기 권한이 있는지 확인해주세요.");
  }
};

function renderMonth(){
  document.getElementById('empty-state').style.display = 'none';
  document.getElementById('tabs-area').style.display = 'block';
  document.getElementById('new-cat-btn').style.display = 'block';

  const allEntries = Object.entries(currentData);

  let fixedSum=0, variableSum=0, incomeSum=0, expectedSum=0, assetSum=0;
  allEntries.forEach(([id, item]) => {
    if(item.type === 'variable') variableSum += Number(item.amount)||0;
    else if(item.type === 'income') incomeSum += Number(item.amount)||0;
    else if(item.type === 'expected') expectedSum += Number(item.amount)||0;
    else if(item.type === 'asset') assetSum += Number(item.amount)||0;
    else fixedSum += Number(item.amount)||0;
  });
  document.getElementById('tab-income-total').textContent = won(incomeSum);
  document.getElementById('tab-fixed-total').textContent = won(fixedSum);
  document.getElementById('tab-variable-total').textContent = won(variableSum);
  document.getElementById('tab-expected-total').textContent = won(expectedSum);
  document.getElementById('tab-asset-total').textContent = won(assetSum);
  document.getElementById('tab-net-total').textContent = won(incomeSum - (fixedSum+variableSum));
  document.getElementById('grand-total').textContent = won(fixedSum+variableSum);
  document.getElementById('tab-income').classList.toggle('active', activeTab==='income');
  document.getElementById('tab-fixed').classList.toggle('active', activeTab==='fixed');
  document.getElementById('tab-variable').classList.toggle('active', activeTab==='variable');
  document.getElementById('tab-expected').classList.toggle('active', activeTab==='expected');
  document.getElementById('tab-asset').classList.toggle('active', activeTab==='asset');
  document.getElementById('tab-net').classList.toggle('active', activeTab==='net');

  if(activeTab === 'net'){
    document.getElementById('new-cat-btn').style.display = 'none';
    document.getElementById('new-cat-form').classList.remove('open');
    currentVisibleIds = [];
    const netSum = incomeSum - (fixedSum + variableSum);
    const container = document.getElementById('categories-container');
    container.innerHTML = `
      <div class="category-block" style="padding:20px 18px;">
        <div style="display:flex; flex-direction:column; gap:12px;">
          <div style="display:flex; justify-content:space-between; font-size:14px; color:var(--sub);">
            <span>수입</span><span style="font-weight:700; color:var(--ink);">${won(incomeSum)}</span>
          </div>
          <div style="display:flex; justify-content:space-between; font-size:14px; color:var(--sub);">
            <span>총 지출 (고정+변동)</span><span style="font-weight:700; color:var(--ink);">${won(fixedSum+variableSum)}</span>
          </div>
          <div style="border-top:1px solid var(--line); margin:4px 0;"></div>
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <span style="font-weight:800; font-size:15px;">순이익</span>
            <span style="font-weight:900; font-size:22px; color:${netSum>=0?'var(--accent)':'var(--danger)'};">${won(netSum)}</span>
          </div>
        </div>
      </div>
    `;
    updateBulkBar();
    return;
  }

  const entries = allEntries.filter(([id,item]) => (item.type||'fixed') === activeTab);
  currentVisibleIds = entries.map(([id]) => id);
  const categories = {};
  entries.forEach(([id, item]) => {
    const cat = item.category || '미분류';
    if(!categories[cat]) categories[cat] = [];
    categories[cat].push({id, ...item});
  });
  Object.values(categories).forEach(list => list.sort((a,b)=>(a.order||0)-(b.order||0)));
  const catNames = Object.keys(categories).sort((a,b)=>{
    const oa = Math.min(...categories[a].map(i=>i.order||0));
    const ob = Math.min(...categories[b].map(i=>i.order||0));
    return oa-ob;
  });

  const allCatNames = [...new Set(allEntries.map(([id,it]) => it.category).filter(Boolean))].sort();
  const datalist = document.getElementById('existing-categories');
  datalist.innerHTML = allCatNames.map(c => `<option value="${escapeHtml(c)}">`).join('');

  const container = document.getElementById('categories-container');
  container.innerHTML = '';

  if(catNames.length === 0){
    const p = document.createElement('div');
    p.style.cssText = 'text-align:center;color:var(--sub);font-size:13px;padding:20px 0;';
    p.textContent = activeTab === 'income' ? '수입 항목이 없어요. 아래에서 새 카테고리를 추가해보세요.' : activeTab === 'expected' ? '향후예상수입 항목이 없어요. 아래에서 새 카테고리를 추가해보세요.' : activeTab === 'asset' ? '자산현황 항목이 없어요. 아래에서 새 카테고리를 추가해보세요.' : (activeTab === 'fixed' ? '고정지출 항목이 없어요. 아래에서 새 카테고리를 추가해보세요.' : '변동지출 항목이 없어요. 아래에서 새 카테고리를 추가해보세요.');
    container.appendChild(p);
  }

  catNames.forEach(cat => {
    const items = categories[cat];
    const catTotal = items.reduce((s,i)=>s+(Number(i.amount)||0),0);
    const block = document.createElement('div');
    block.className = 'category-block';

    const head = document.createElement('div');
    head.className = 'category-head';
    head.style.setProperty('--cat-color', catColor(cat));

    const nameEl = document.createElement('input');
    nameEl.className = 'name';
    nameEl.value = cat;
    nameEl.readOnly = !editMode;
    nameEl.onblur = () => {
      if(nameEl.value.trim() && nameEl.value.trim() !== cat) renameCategory(cat, nameEl.value.trim());
    };
    head.appendChild(nameEl);

    const totalEl = document.createElement('div');
    totalEl.className = 'total';
    totalEl.textContent = won(catTotal);
    head.appendChild(totalEl);

    if(editMode){
      const catMoveCol = document.createElement('div');
      catMoveCol.className = 'move-col';
      catMoveCol.style.marginLeft = '8px';
      const catUpBtn = document.createElement('button');
      catUpBtn.className = 'move-btn';
      catUpBtn.textContent = '▲';
      catUpBtn.title = '카테고리 위로 이동';
      catUpBtn.onclick = () => moveCategory(cat, -1);
      const catDownBtn = document.createElement('button');
      catDownBtn.className = 'move-btn';
      catDownBtn.textContent = '▼';
      catDownBtn.title = '카테고리 아래로 이동';
      catDownBtn.onclick = () => moveCategory(cat, 1);
      catMoveCol.appendChild(catUpBtn);
      catMoveCol.appendChild(catDownBtn);
      head.appendChild(catMoveCol);

      head.addEventListener('dragover', (e)=> e.preventDefault());
      head.addEventListener('drop', (e)=>{ e.preventDefault(); if(dragItemId) dropAtEnd(dragItemId, cat); });
    }

    block.appendChild(head);

    items.forEach(item => {
      block.appendChild(buildItemRow(item));
    });

    const addRow = document.createElement('div');
    addRow.className = 'add-item-row';
    if(editMode){
      addRow.addEventListener('dragover', (e)=> e.preventDefault());
      addRow.addEventListener('drop', (e)=>{ e.preventDefault(); if(dragItemId) dropAtEnd(dragItemId, cat); });
    }
    const addBtn = document.createElement('button');
    addBtn.className = 'ghost-btn';
    addBtn.textContent = '+ 항목 추가';
    addBtn.onclick = () => openInlineAdd(cat, addRow, addBtn);
    addRow.appendChild(addBtn);
    block.appendChild(addRow);

    container.appendChild(block);
  });

  selectedIds.forEach(id => { if(!currentVisibleIds.includes(id)) selectedIds.delete(id); });
  updateBulkBar();
  if(activeTab === 'variable') refreshDashButtonLabel();
}

function updateBulkBar(){
  const btn = document.getElementById('bulk-delete-btn');
  const selectAllCb = document.getElementById('select-all-cb');
  btn.textContent = `선택 삭제 (${selectedIds.size})`;
  btn.disabled = selectedIds.size === 0;
  selectAllCb.checked = currentVisibleIds.length > 0 && currentVisibleIds.every(id => selectedIds.has(id));
}

window.toggleSelectAll = (checked) => {
  if(checked){ currentVisibleIds.forEach(id => selectedIds.add(id)); }
  else { currentVisibleIds.forEach(id => selectedIds.delete(id)); }
  renderMonth();
};

window.deleteSelected = () => {
  if(selectedIds.size === 0) return;
  if(!confirm(`선택한 ${selectedIds.size}개 항목을 삭제할까요? (이번 달에서만 삭제돼요)`)) return;
  const updates = {};
  selectedIds.forEach(id => { updates[id] = null; });
  update(ref(db, `${ROOT}/${currentYm}`), updates)
    .then(() => { selectedIds.clear(); showToast('선택한 항목을 삭제했어요'); })
    .catch(e => alert("삭제 실패: " + e.message));
};

function escapeHtml(s){
  const d = document.createElement('div');
  d.textContent = s;
  return d.innerHTML;
}

function buildItemRow(item){
  const row = document.createElement('div');
  row.className = 'item-row' + (item.type === 'variable' && !item.amount ? ' needs-input' : '');

  if(editMode){
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'item-check';
    cb.checked = selectedIds.has(item.id);
    cb.onchange = () => {
      if(cb.checked) selectedIds.add(item.id); else selectedIds.delete(item.id);
      updateBulkBar();
    };
    row.appendChild(cb);

    const handle = document.createElement('div');
    handle.className = 'drag-handle';
    handle.textContent = '⋮⋮';
    row.appendChild(handle);
    row.draggable = true;
    row.addEventListener('dragstart', () => { dragItemId = item.id; });
    row.addEventListener('dragover', (e) => { e.preventDefault(); row.classList.add('drag-over'); });
    row.addEventListener('dragleave', () => row.classList.remove('drag-over'));
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      row.classList.remove('drag-over');
      if(dragItemId && dragItemId !== item.id) dropOnItem(dragItemId, item);
    });

    const moveCol = document.createElement('div');
    moveCol.className = 'move-col';
    const upBtn = document.createElement('button');
    upBtn.className = 'move-btn';
    upBtn.textContent = '▲';
    upBtn.onclick = () => moveItem(item.id, -1);
    const downBtn = document.createElement('button');
    downBtn.className = 'move-btn';
    downBtn.textContent = '▼';
    downBtn.onclick = () => moveItem(item.id, 1);
    moveCol.appendChild(upBtn);
    moveCol.appendChild(downBtn);
    row.appendChild(moveCol);

    const catMoveBtn = document.createElement('button');
    catMoveBtn.className = 'cat-move-btn';
    catMoveBtn.type = 'button';
    catMoveBtn.title = '다른 카테고리로 이동';
    catMoveBtn.textContent = '📁';
    catMoveBtn.onclick = () => {
      const catList = [...new Set(
        Object.values(currentData)
          .filter(it => (it.type||'fixed') === activeTab)
          .map(it => it.category || '미분류')
      )];
      const newCat = prompt(
        `옮길 카테고리명을 입력해주세요.\n(현재 이 탭의 카테고리: ${catList.join(', ')})`,
        item.category || ''
      );
      if(newCat === null) return;
      const trimmed = newCat.trim();
      if(!trimmed || trimmed === item.category) return;
      dropAtEnd(item.id, trimmed);
    };
    row.appendChild(catMoveBtn);
  }

  const main = document.createElement('div');
  main.className = 'main';

  const nameInput = document.createElement('input');
  nameInput.className = 'name-input';
  nameInput.value = item.name || '';
  nameInput.onblur = () => updateField(item.id, 'name', nameInput.value);
  main.appendChild(nameInput);

  const noteInput = document.createElement('input');
  noteInput.className = 'note-input';
  noteInput.placeholder = '비고 (예: 12일)';
  noteInput.value = item.note || '';
  noteInput.onblur = () => updateField(item.id, 'note', noteInput.value);
  main.appendChild(noteInput);

  if(item.type === 'expected' && item.category !== '평생연금'){
    const hasCalc = !!(item.principal || item.payoutYears);
    const calcToggle = document.createElement('button');
    calcToggle.className = 'pension-toggle';
    calcToggle.type = 'button';
    calcToggle.textContent = hasCalc ? '🧮 분할계산 (열림/닫힘)' : '🧮 분할 수령 계산기';
    main.appendChild(calcToggle);

    const calcRow = document.createElement('div');
    calcRow.className = 'pension-row';
    calcRow.style.display = hasCalc ? 'flex' : 'none';

    const principalInput = document.createElement('input');
    principalInput.className = 'pension-input';
    principalInput.type = 'text';
    principalInput.placeholder = '총 수령액(원)';
    principalInput.value = item.principal ? Number(item.principal).toLocaleString('ko-KR') : '';
    principalInput.onfocus = () => { principalInput.value = item.principal || ''; };
    principalInput.onblur = () => {
      const raw = Number(String(principalInput.value).replace(/[^0-9]/g,'')) || 0;
      principalInput.value = raw ? raw.toLocaleString('ko-KR') : '';
      updateField(item.id, 'principal', raw);
      maybeRecalcPension(item.id, raw, item.payoutYears);
    };

    const yearsInput = document.createElement('input');
    yearsInput.className = 'pension-input small';
    yearsInput.type = 'number';
    yearsInput.placeholder = '분할연수(년)';
    yearsInput.value = item.payoutYears || '';
    yearsInput.onblur = () => {
      const yrs = Number(yearsInput.value) || 0;
      updateField(item.id, 'payoutYears', yrs);
      maybeRecalcPension(item.id, item.principal, yrs);
    };

    calcRow.appendChild(principalInput);
    calcRow.appendChild(yearsInput);
    main.appendChild(calcRow);

    // 투자내역 연동: 이름에 구분(예: 연저펀)과 사람(예: 성민/정현)이 있으면 총 수령액을 평가금액으로 자동 채움
    const pKeys = investKeysForAssetItem(item);
    const pOwner = investOwnerForAssetItem(item);
    if(pKeys.length === 1 && pOwner){
      const val = investHoldingValue(pKeys[0], pOwner);
      if(val && val > 0){
        const rounded = Math.round(val);
        const linkNote = document.createElement('div');
        linkNote.className = 'invest-link-note';
        linkNote.textContent = `📈 투자내역 연동: ${pOwner} ${pKeys[0]} 평가금액 ${rounded.toLocaleString('ko-KR')}원이 총 수령액에 자동 반영돼요`;
        main.appendChild(linkNote);
        row.classList.add('has-invest');
        principalInput.value = rounded.toLocaleString('ko-KR');
        calcRow.style.display = 'flex';
        const guardKey = item.id + ':' + rounded;
        if(Number(item.principal) !== rounded && !pensionSyncGuard[guardKey]){
          pensionSyncGuard[guardKey] = true;
          updateField(item.id, 'principal', rounded);
          maybeRecalcPension(item.id, rounded, item.payoutYears);
        }
      }
    }

    calcToggle.onclick = () => {
      calcRow.style.display = calcRow.style.display === 'none' ? 'flex' : 'none';
    };
  }

  // 평생연금(국민연금·사학연금) 연기연금 수령 시나리오
  if(item.type === 'expected' && item.category === '평생연금' && (item.name || '').includes('국민연금')){
    const isNps = true;
    const defRate = 7.2;
    const ratePct = Number(item.deferRatePct) > 0 ? Number(item.deferRatePct) : defRate;
    const base = Number(item.amount) || 0;
    const det = document.createElement('details');
    det.className = 'defer-scn';
    det.open = !!pensionScenarioOpen[item.id];
    det.addEventListener('toggle', () => { pensionScenarioOpen[item.id] = det.open; });
    const sum = document.createElement('summary');
    sum.textContent = '📈 연기연금 수령 시나리오';
    det.appendChild(sum);
    const rateRow = document.createElement('div');
    rateRow.className = 'defer-rate';
    rateRow.innerHTML = '<span>연기 시 연 증액률</span>';
    const rIn = document.createElement('input');
    rIn.type = 'number'; rIn.step = '0.1'; rIn.value = ratePct;
    rIn.onblur = () => { const v = Number(rIn.value) || 0; if(v > 0 && v !== ratePct) updateField(item.id, 'deferRatePct', v); };
    rateRow.appendChild(rIn);
    const pct = document.createElement('span');
    pct.textContent = '%' + (item.deferRatePct ? '' : (isNps ? ' (국민연금 월 0.6%)' : ' (사학연금: 공단 기준 확인 후 수정)'));
    rateRow.appendChild(pct);
    det.appendChild(rateRow);
    if(base <= 0){
      const em = document.createElement('div');
      em.className = 'defer-note';
      em.textContent = '위 금액칸에 정상 수령 시 월 예상 수령액을 입력하면 시나리오가 계산돼요.';
      det.appendChild(em);
    } else {
      let html = '<table class="defer-table"><tr><th>연기</th><th>월 수령액</th><th>월 증가</th><th>손익분기*</th></tr>';
      for(let n = 0; n <= 5; n++){
        const m = Math.round(base * (1 + ratePct / 100 * n));
        const be = n === 0 ? '-' : `정상 개시 후 ${((1 + ratePct / 100 * n) / (ratePct / 100)).toFixed(1)}년`;
        html += `<tr${n === 0 ? ' class="base"' : ''}><td>${n === 0 ? '정상' : n + '년'}</td><td>${won(m)}</td><td>${n === 0 ? '-' : '+' + won(m - base)}</td><td>${be}</td></tr>`;
      }
      html += '</table><div class="defer-note">* 연기 없이 정상 개시했을 때의 누적 수령액을 넘기 시작하는 시점이에요. 물가상승·세금·건강보험료는 반영하지 않은 단순 계산이고, 증액률·최대 연기기간(5년)은 제도 변경에 따라 달라질 수 있으니 공단에서 확인하세요.</div>';
      const box = document.createElement('div');
      box.innerHTML = html;
      det.appendChild(box);
    }
    main.appendChild(det);
  }

  if(item.type === 'asset' && Number(item.amount) < 0){
    const hasRate = !!item.interestRate;
    const rateToggle = document.createElement('button');
    rateToggle.className = 'pension-toggle';
    rateToggle.type = 'button';
    rateToggle.textContent = hasRate ? `🧮 이율 ${item.interestRate}% (열림/닫힘)` : '🧮 이율 계산기';
    main.appendChild(rateToggle);

    const rateRow = document.createElement('div');
    rateRow.className = 'pension-row';
    rateRow.style.display = hasRate ? 'flex' : 'none';

    const rateInput = document.createElement('input');
    rateInput.className = 'pension-input small';
    rateInput.type = 'number';
    rateInput.step = '0.01';
    rateInput.placeholder = '연이율(%)';
    rateInput.value = item.interestRate || '';
    rateInput.onblur = () => {
      const rate = Number(rateInput.value) || 0;
      updateField(item.id, 'interestRate', rate);
    };

    rateRow.appendChild(rateInput);
    main.appendChild(rateRow);

    rateToggle.onclick = () => {
      rateRow.style.display = rateRow.style.display === 'none' ? 'flex' : 'none';
    };

    if(item.interestRate){
      const monthlyInterest = Math.round(Math.abs(Number(item.amount)) * (item.interestRate/100) / 12);
      const interestNote = document.createElement('div');
      interestNote.className = 'interest-note';
      interestNote.textContent = `월 이자 약 ${monthlyInterest.toLocaleString('ko-KR')}원`;
      main.appendChild(interestNote);
    }
  }

  if(item.type === 'asset'){
    const investKeys = investKeysForAssetItem(item);
    const ownerOfItem = investOwnerForAssetItem(item);
    investKeys.forEach(investKey => {
      const linkBtn = document.createElement('button');
      linkBtn.className = 'invest-link';
      linkBtn.type = 'button';
      linkBtn.textContent = `📈 ${investKey} 세부내역 보기`;
      linkBtn.onclick = () => openInvestSection(investKey);
      main.appendChild(linkBtn);
      const noteTxt = investAssetNote(investKey, ownerOfItem);
      if(noteTxt){
        const note = document.createElement('div');
        note.className = 'invest-link-note';
        note.textContent = investKeys.length > 1 ? `[${investKey}] ${noteTxt}` : noteTxt;
        main.appendChild(note);
        row.classList.add('has-invest');
      }
    });
  }

  row.appendChild(main);

  if(item.type !== 'income' && item.type !== 'expected' && item.type !== 'asset'){
    const typeChip = document.createElement('button');
    typeChip.className = 'type-chip ' + (item.type === 'variable' ? 'variable' : 'fixed');
    typeChip.textContent = item.type === 'variable' ? '변동' : '고정';
    typeChip.title = '클릭하면 고정/변동 탭 간 이동';
    typeChip.onclick = () => {
      const newType = item.type === 'variable' ? 'fixed' : 'variable';
      updateField(item.id, 'type', newType);
    };
    row.appendChild(typeChip);
  }

  if(item.type !== 'fixed'){
    const isRecurring = item.recurring !== false;
    const recChip = document.createElement('button');
    recChip.className = 'type-chip ' + (isRecurring ? 'fixed' : 'variable');
    recChip.textContent = isRecurring ? '반복' : '1회성';
    recChip.title = '다음 달에도 이 항목이 자동으로 나타나게 할지 (반복) / 이번 달만 나타나고 다음 달엔 사라지게 할지 (1회성)';
    recChip.onclick = () => {
      updateField(item.id, 'recurring', !isRecurring);
    };
    row.appendChild(recChip);
  }

  const isPensionComputed = !!(item.principal && item.payoutYears);
  const amountInput = document.createElement('input');
  amountInput.className = 'amount-input' + (isPensionComputed ? ' computed' : '');
  amountInput.type = 'text';
  amountInput.value = item.amount ? Number(item.amount).toLocaleString('ko-KR') : '';
  amountInput.placeholder = '0';
  if(isPensionComputed){
    amountInput.readOnly = true;
    amountInput.title = '총 수령액 ÷ (분할연수 × 12)로 자동 계산된 월 수령액이에요';
  } else {
    amountInput.onfocus = () => { amountInput.value = item.amount || ''; };
    amountInput.onblur = () => {
      const str = String(amountInput.value).trim();
      const isNeg = str.startsWith('-');
      const digits = str.replace(/[^0-9]/g,'');
      const raw = (isNeg ? -1 : 1) * (Number(digits) || 0);
      amountInput.value = raw.toLocaleString('ko-KR');
      updateField(item.id, 'amount', raw);
    };
  }
  row.appendChild(amountInput);

  const delBtn = document.createElement('button');
  delBtn.className = 'del-btn';
  delBtn.textContent = '✕';
  delBtn.onclick = () => {
    if(confirm(`"${item.name}" 항목을 삭제할까요? (이번 달에서만 삭제돼요)`)){
      remove(ref(db, `${ROOT}/${currentYm}/${item.id}`)).catch(e => alert("삭제 실패: " + e.message));
    }
  };
  row.appendChild(delBtn);

  return row;
}

function updateField(itemId, field, value){
  update(ref(db, `${ROOT}/${currentYm}/${itemId}`), { [field]: value })
    .catch(e => alert("저장 실패: " + e.message));
}

function maybeRecalcPension(itemId, principal, payoutYears){
  const p = Number(principal) || 0;
  const y = Number(payoutYears) || 0;
  if(p > 0 && y > 0){
    const monthly = Math.round(p / (y * 12));
    updateField(itemId, 'amount', monthly);
  }
}

async function renameCategory(oldName, newName){
  const applyAll = confirm(`'${oldName}' 카테고리를 이 앱에 있는 모든 달에서 '${newName}'(으)로 바꿀까요?\n\n확인: 모든 달에 적용\n취소: 이번 달에만 적용`);
  try{
    if(applyAll){
      for(const ym of availableMonths){
        const snap = await get(ref(db, `${ROOT}/${ym}`));
        if(!snap.exists()) continue;
        const data = snap.val();
        const updates = {};
        Object.entries(data).forEach(([id, it]) => {
          if(it.category === oldName) updates[`${id}/category`] = newName;
        });
        if(Object.keys(updates).length) await update(ref(db, `${ROOT}/${ym}`), updates);
      }
    } else {
      const updates = {};
      Object.entries(currentData).forEach(([id, it]) => {
        if(it.category === oldName) updates[`${id}/category`] = newName;
      });
      if(Object.keys(updates).length) await update(ref(db, `${ROOT}/${currentYm}`), updates);
    }
    showToast('카테고리 이름을 바꿨어요');
  } catch(e){
    alert("이름 변경 실패: " + e.message);
  }
}

window.moveCategory = (catName, direction) => {
  const entries = Object.entries(currentData).filter(([id, item]) => (item.type||'fixed') === activeTab);
  const categories = {};
  entries.forEach(([id, item]) => {
    const cat = item.category || '미분류';
    if(!categories[cat]) categories[cat] = [];
    categories[cat].push({ id, ...item });
  });
  Object.values(categories).forEach(list => list.sort((a,b) => (a.order||0)-(b.order||0)));
  const catNames = Object.keys(categories).sort((a,b) => {
    const oa = Math.min(...categories[a].map(i => i.order||0));
    const ob = Math.min(...categories[b].map(i => i.order||0));
    return oa-ob;
  });
  const idx = catNames.indexOf(catName);
  const target = idx + direction;
  if(idx === -1 || target < 0 || target >= catNames.length) return;
  [catNames[idx], catNames[target]] = [catNames[target], catNames[idx]];

  const updates = {};
  let counter = 0;
  catNames.forEach(cat => {
    categories[cat].forEach(item => {
      updates[`${item.id}/order`] = counter * 10;
      counter++;
    });
  });
  update(ref(db, `${ROOT}/${currentYm}`), updates).catch(e => alert("카테고리 순서 변경 실패: " + e.message));
};

function moveItem(itemId, direction){
  const item = currentData[itemId];
  if(!item) return;
  const list = Object.entries(currentData)
    .filter(([id, it]) => it.category === item.category && (it.type||'fixed') === (item.type||'fixed'))
    .sort((a,b)=>(a[1].order||0)-(b[1].order||0));
  const idx = list.findIndex(([id]) => id === itemId);
  const swapIdx = idx + direction;
  if(swapIdx < 0 || swapIdx >= list.length) return;
  const [idA, itemA] = list[idx];
  const [idB, itemB] = list[swapIdx];
  const updates = {};
  updates[`${idA}/order`] = itemB.order || 0;
  updates[`${idB}/order`] = itemA.order || 0;
  update(ref(db, `${ROOT}/${currentYm}`), updates).catch(e => alert("순서 변경 실패: " + e.message));
}

function dropOnItem(draggedId, targetItem){
  const dragged = currentData[draggedId];
  if(!dragged) return;
  const targetCategory = targetItem.category;
  const list = Object.entries(currentData)
    .filter(([id, it]) => it.category === targetCategory && id !== draggedId)
    .sort((a,b)=>(a[1].order||0)-(b[1].order||0));
  const targetIndex = list.findIndex(([id]) => id === targetItem.id);
  list.splice(targetIndex, 0, [draggedId, dragged]);
  const updates = {};
  list.forEach(([id], idx) => { updates[`${id}/order`] = (idx+1)*10; });
  updates[`${draggedId}/category`] = targetCategory;
  update(ref(db, `${ROOT}/${currentYm}`), updates).catch(e => alert("이동 실패: " + e.message));
}

function dropAtEnd(draggedId, targetCategory){
  const dragged = currentData[draggedId];
  if(!dragged) return;
  const list = Object.entries(currentData)
    .filter(([id, it]) => it.category === targetCategory && id !== draggedId)
    .sort((a,b)=>(a[1].order||0)-(b[1].order||0));
  const updates = {};
  list.forEach(([id], idx) => { updates[`${id}/order`] = (idx+1)*10; });
  updates[`${draggedId}/order`] = (list.length+1)*10;
  updates[`${draggedId}/category`] = targetCategory;
  update(ref(db, `${ROOT}/${currentYm}`), updates).catch(e => alert("이동 실패: " + e.message));
}

function openInlineAdd(category, container, triggerBtn){
  if(container.querySelector('.add-form')){
    container.querySelector('.add-form').remove();
    return;
  }
  const form = document.createElement('div');
  form.className = 'add-form open';
  form.style.marginTop = '8px';
  form.innerHTML = `
    <input type="text" placeholder="항목명" class="f-name">
    <input type="text" placeholder="비고 (선택)" class="f-note">
    <input type="number" placeholder="금액" class="f-amount">
    <div class="actions">
      <button class="cancel">취소</button>
      <button class="save">추가</button>
    </div>
  `;
  form.querySelector('.cancel').onclick = () => form.remove();
  form.querySelector('.save').onclick = async () => {
    const name = form.querySelector('.f-name').value.trim();
    if(!name){ alert('항목명을 입력해주세요'); return; }
    const note = form.querySelector('.f-note').value.trim();
    const amount = Number(form.querySelector('.f-amount').value) || 0;
    try{
      const newRef = push(ref(db, `${ROOT}/${currentYm}`));
      await set(newRef, { category, name, note, type: activeTab, amount, order: Date.now() });
      form.remove();
      showToast('항목을 추가했어요');
    } catch(e){
      alert("저장 실패: " + e.message);
    }
  };
  container.insertBefore(form, triggerBtn.nextSibling);
}

window.toggleNewCatForm = () => {
  document.getElementById('new-cat-form').classList.toggle('open');
};

window.submitNewCategory = async () => {
  const category = document.getElementById('nc-category').value.trim();
  const name = document.getElementById('nc-name').value.trim();
  const note = document.getElementById('nc-note').value.trim();
  const amount = Number(document.getElementById('nc-amount').value) || 0;
  if(!category || !name){ alert('카테고리명과 항목명을 입력해주세요'); return; }
  try{
    const newRef = push(ref(db, `${ROOT}/${currentYm}`));
    await set(newRef, { category, name, note, type: activeTab, amount, order: Date.now() });
    ['nc-category','nc-name','nc-note','nc-amount'].forEach(id => document.getElementById(id).value = '');
    document.getElementById('new-cat-form').classList.remove('open');
    showToast('새 카테고리를 추가했어요');
  } catch(e){
    alert("저장 실패: " + e.message);
  }
};

// ===== 투자내역 =====
const INVEST_PATH = 'budget_app/investments';
const INVEST_SECTIONS = ['국내주식','해외주식','ISA','연저펀','금투자'];
const INVEST_ALIASES = { '국내주식': ['국내'], '해외주식': ['해외'], '금투자': ['금 투자', '금현물', '골드'], '연저펀': ['연금저축', '연금펀드', '연저'] };
let investData = {};
let investSection = '전체';
let investEditMode = false;
const INVEST_FX_PATH = 'budget_app/investFx';
let investFx = 0;
const INVEST_SHEET_PATH = 'budget_app/investSheetUrl';
const INVEST_TS_PATH = 'budget_app/investPriceTs';
let investSheetUrl = '';
let investPriceTs = 0;
const INVEST_BASE_OWNERS = ['나','아내','어머니','하준','하연','하은'];
const INVEST_OWNERS_PATH = 'budget_app/investOwners';
let investCustomOwners = [];
const investOwners = () => [...INVEST_BASE_OWNERS, ...investCustomOwners.filter(o => !INVEST_BASE_OWNERS.includes(o))];
const investOwnerOf = (e) => e.owner || '나';

window.addInvestOwner = () => {
  const v = prompt('추가할 소유자 이름을 입력해주세요 (예: 첫째, 둘째 이름)');
  if(v === null) return;
  const name = v.trim();
  if(!name) return;
  if(investOwners().includes(name)){ alert('이미 있는 소유자예요.'); return; }
  investPendingOwner = name;
  push(ref(db, INVEST_OWNERS_PATH), name)
    .catch(er => { investPendingOwner = null; alert('저장 실패: ' + er.message); });
};
let investPendingOwner = null;

function investKeysForAssetItem(item){
  const hay = ((item.name || '') + ' ' + (item.category || '')).toLowerCase();
  return INVEST_SECTIONS.filter(k => hay.includes(k.toLowerCase()) || (INVEST_ALIASES[k] || []).some(al => hay.includes(al.toLowerCase())));
}
function investKeyForAssetItem(item){
  return investKeysForAssetItem(item)[0] || null;
}

// 순금융자산 항목 옆에 표시할 투자내역 평가금액(참고용, 금액/합계에는 영향 없음)
const INVEST_OWNER_ALIASES = { '아내': ['정현'], '나': ['본인', '성민'], '어머니': ['엄마'] };
// 자산 항목 이름/카테고리에서 소유자 판별 (예: "정현 ISA" → 아내). 못 찾으면 null
function investOwnerForAssetItem(item){
  const hay = ((item.name || '') + ' ' + (item.category || ''));
  const tokens = hay.split(/[\s/·,()\[\]]+/).filter(Boolean);
  for(const o of investOwners()){
    const names = [o, ...(INVEST_OWNER_ALIASES[o] || [])];
    if(names.some(n => n === '나' ? tokens.includes('나') : hay.includes(n))) return o;
  }
  return null;
}
// 특정 구분·소유자의 투자내역 평가금액(원). 해외주식은 환율 없으면 null
function investHoldingValue(sec, owner){
  const isUsd = sec === '해외주식';
  if(isUsd && !(investFx > 0)) return null;
  const mul = isUsd ? investFx : 1;
  return Object.values(investData[sec] || {})
    .filter(e => investOwnerOf(e) === owner)
    .reduce((t, e) => t + (Number(e.shares) || 0) * (Number(e.price) || 0) * mul, 0);
}
const pensionSyncGuard = {};
const pensionScenarioOpen = {};
function investAssetNote(sec, owner){
  const arr = Object.values(investData[sec] || {}).filter(e => !owner || investOwnerOf(e) === owner);
  if(!arr.length) return '';
  const isUsd = sec === '해외주식';
  if(isUsd && !(investFx > 0)) return '투자내역 평가: 환율 미입력(전체 탭에서 입력하면 표시)';
  const mul = isUsd ? investFx : 1;
  const by = {};
  let total = 0;
  arr.forEach(e => {
    const v = (Number(e.shares) || 0) * (Number(e.price) || 0) * mul;
    total += v;
    const o = investOwnerOf(e);
    by[o] = (by[o] || 0) + v;
  });
  const f = (n) => Math.round(n).toLocaleString('ko-KR') + '원';
  if(owner) return `투자내역 평가(${owner}) ${f(total)}`;
  const parts = Object.entries(by).map(([o, v]) => `${o} ${f(v)}`).join(' · ');
  return `투자내역 평가 ${f(total)} (${parts})`;
}

// 로그인 후 항상 켜두는 투자내역 구독: 순금융자산 연동 표시용
let assetInvestStarted = false;
let initialViewShown = false;
function startAssetInvestSync(){
  if(assetInvestStarted) return;
  assetInvestStarted = true;
  const refresh = () => { if(!activeDashboard && Object.keys(currentData).length) renderMonth(); };
  onValue(ref(db, INVEST_PATH), (snap) => { investData = snap.exists() ? snap.val() : {}; refresh(); });
  onValue(ref(db, INVEST_FX_PATH), (snap) => { investFx = snap.exists() ? (Number(snap.val()) || 0) : 0; refresh(); });
}

function subscribeInvest(){
  const off1 = onValue(ref(db, INVEST_PATH), (snap) => {
    investData = snap.exists() ? snap.val() : {};
    renderInvest();
  });
  const off2 = onValue(ref(db, INVEST_OWNERS_PATH), (snap) => {
    const v = snap.exists() ? snap.val() : {};
    investCustomOwners = Object.values(v).map(x => String(x)).filter(Boolean);
    renderInvest();
  });
  const off3 = onValue(ref(db, INVEST_FX_PATH), (snap) => {
    investFx = snap.exists() ? (Number(snap.val()) || 0) : 0;
    renderInvest();
  });
  const off4 = onValue(ref(db, INVEST_SHEET_PATH), (snap) => {
    investSheetUrl = snap.exists() ? String(snap.val() || '') : '';
    const el = document.getElementById('invest-sheet-url');
    if(el && document.activeElement !== el) el.value = investSheetUrl;
  });
  const off5 = onValue(ref(db, INVEST_TS_PATH), (snap) => {
    investPriceTs = snap.exists() ? (Number(snap.val()) || 0) : 0;
    renderInvestQuoteNote();
  });
  investListener = () => { off1(); off2(); off3(); off4(); off5(); };
  const urlEl = document.getElementById('invest-sheet-url');
  urlEl.onblur = () => {
    const v = urlEl.value.trim();
    if(v !== investSheetUrl) set(ref(db, INVEST_SHEET_PATH), v).catch(er => alert('저장 실패: ' + er.message));
  };
  const fxInput = document.getElementById('invest-fx-input');
  fxInput.onblur = () => {
    const v = parseFloat(String(fxInput.value).replace(/[^0-9.]/g, '')) || 0;
    set(ref(db, INVEST_FX_PATH), v).catch(er => alert('저장 실패: ' + er.message));
  };
  fxInput.onkeydown = (ev) => { if(ev.key === 'Enter') fxInput.blur(); };
  const keyInput = document.getElementById('invest-api-key');
  const savedKey = localStorage.getItem('anthropic_api_key');
  if(savedKey && !keyInput.value) keyInput.value = savedKey;
  keyInput.onchange = () => localStorage.setItem('anthropic_api_key', keyInput.value.trim());
}

let investQuoteMsg = '';
function renderInvestQuoteNote(msg){
  const el = document.getElementById('invest-refresh-note');
  if(!el) return;
  if(msg !== undefined) investQuoteMsg = msg;
  if(investQuoteMsg){ el.textContent = investQuoteMsg; return; }
  if(!investPriceTs){ el.textContent = ''; return; }
  const d = new Date(investPriceTs);
  const p = (n) => String(n).padStart(2, '0');
  el.textContent = `마지막 갱신 ${d.getMonth()+1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

window.autoFillInvestTickers = async () => {
  const btn = document.getElementById('invest-ticker-btn');
  const apiKey = (document.getElementById('invest-api-key').value || localStorage.getItem('anthropic_api_key') || '').trim();
  if(!apiKey){ alert('사진 등록에 쓰는 Anthropic API 키를 먼저 입력해주세요 (사진 등록 영역의 키 칸).'); return; }
  const items = [];
  INVEST_SECTIONS.forEach(sec => Object.entries(investData[sec] || {}).forEach(([id, e]) => {
    if(!String(e.ticker || '').trim()) items.push({ k: `${sec}/${id}`, sec, name: e.name || '', price: e.price });
  }));
  if(!items.length){ alert('종목코드가 비어 있는 종목이 없어요.'); return; }
  btn.disabled = true;
  renderInvestQuoteNote('종목코드 찾는 중…');
  try{
    const prompt = `아래 보유 종목의 구글 파이낸스(GOOGLEFINANCE) 티커를 알려주세요. 형식은 "거래소:코드"입니다. 국내 주식/ETF는 "KRX:6자리코드"(예: KRX:005930), 미국은 "NASDAQ:AAPL" 또는 "NYSE:KO" 처럼 씁니다. 확실하지 않거나 펀드, 금 현물, 개별 펀드처럼 구글 파이낸스에 없을 것 같은 종목은 null로 두세요. 추측으로 채우지 마세요.
종목(구분은 참고용): ${JSON.stringify(items.map(i => ({ k: i.k, 구분: i.sec, 종목명: i.name, 현재가: i.price })))}
JSON 객체로만 응답하세요: {"k값":"티커 또는 null", ...}`;
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: JSON.stringify({ model: 'claude-sonnet-5', max_tokens: 2000, messages: [{ role: 'user', content: prompt }] })
    });
    const body = await res.json();
    if(body.error) throw new Error(body.error.message || 'API 오류');
    const txt = ((body.content || []).find(c => c.type === 'text') || {}).text || '';
    const s = txt.indexOf('{'), e = txt.lastIndexOf('}');
    if(s < 0 || e < s) throw new Error('응답을 읽지 못했어요');
    const map = JSON.parse(txt.slice(s, e + 1));
    const upd = {};
    let ok = 0; const none = [];
    items.forEach(i => {
      const t = String(map[i.k] || '').trim().toUpperCase();
      if(/^[A-Z]+:[A-Z0-9.\-]+$/.test(t)){ upd[`${INVEST_PATH}/${i.k}/ticker`] = t; ok++; } else none.push(i.name);
    });
    if(ok) await update(ref(db), upd);
    renderInvestQuoteNote(`${ok}종목 코드 입력${none.length ? ` · 못 찾음 ${none.length}(${none.join(', ')}) → 편집에서 직접 입력` : ''} · 갱신 후 가격이 이상하면 코드를 확인하세요`);
  }catch(er){
    renderInvestQuoteNote('');
    alert('종목코드 찾기 실패: ' + er.message);
  }finally{
    btn.disabled = false;
  }
};

window.refreshInvestPrices = async () => {
  const btn = document.getElementById('invest-refresh-btn');
  const urlEl = document.getElementById('invest-sheet-url');
  const url = (urlEl.value || investSheetUrl || '').trim();
  if(!url){ alert('"시세 연동 설정"에 Apps Script 웹앱 주소를 먼저 입력해주세요.'); urlEl.closest('details').open = true; urlEl.focus(); return; }
  const targets = [];
  INVEST_SECTIONS.forEach(sec => Object.entries(investData[sec] || {}).forEach(([id, e]) => {
    const t = String(e.ticker || '').trim();
    if(t) targets.push({ path: `${INVEST_PATH}/${sec}/${id}/price`, ticker: t, old: e.price, name: e.name || '' });
  }));
  const hasOverseas = Object.keys(investData['해외주식'] || {}).length > 0;
  if(!targets.length){ alert('종목코드가 입력된 종목이 없어요. 편집 모드에서 종목코드를 입력해주세요.'); return; }
  const tickers = [...new Set([...targets.map(t => t.ticker), ...(hasOverseas ? ['CURRENCY:USDKRW'] : [])])];
  btn.disabled = true;
  renderInvestQuoteNote('시세 조회 중…');
  try{
    const res = await fetch(url + (url.includes('?') ? '&' : '?') + 'tickers=' + encodeURIComponent(tickers.join(',')));
    if(!res.ok) throw new Error('HTTP ' + res.status);
    const json = await res.json();
    if(json.error) throw new Error(json.error);
    const prices = json.prices || {};
    const upd = {};
    let ok = 0, fail = [];
    const odd = [];
    targets.forEach(t => {
      const v = Number(prices[t.ticker]);
      if(v > 0){
        const old = Number(t.old) || 0;
        if(old > 0 && (v / old > 2 || v / old < 0.5)) odd.push(`${t.name} ${t.ticker}`);
        upd[t.path] = v; ok++;
      } else fail.push(t.ticker);
    });
    const fx = Number(prices['CURRENCY:USDKRW']);
    if(hasOverseas && fx > 0) upd[INVEST_FX_PATH] = Math.round(fx * 100) / 100;
    upd[INVEST_TS_PATH] = Date.now();
    await update(ref(db), upd);
    renderInvestQuoteNote(`${ok}종목 갱신${odd.length ? ` · ⚠ 기존 가격과 2배 이상 차이: ${odd.join(', ')} (코드 확인)` : ''}${fail.length ? ` · 실패 ${fail.length}(${[...new Set(fail)].join(', ')})` : ''}${hasOverseas && fx > 0 ? ` · 환율 ${fx.toFixed(1)}` : ''}`);
  }catch(er){
    renderInvestQuoteNote('');
    alert('시세 조회 실패: ' + er.message + '\n(웹앱 주소·배포 권한 "모든 사용자"를 확인해주세요)');
  }finally{
    btn.disabled = false;
  }
};

window.toggleInvestEdit = () => {
  investEditMode = !investEditMode;
  const btn = document.getElementById('invest-edit-btn');
  btn.textContent = investEditMode ? '완료' : '편집';
  btn.classList.toggle('on', investEditMode);
  renderInvest();
};

window.setInvestSection = (k) => { investSection = k; renderInvest(); };

window.openInvestSection = (k) => {
  investSection = k;
  if(activeDashboard !== 'invest') window.toggleDashboard('invest');
  else renderInvest();
};

function investParse(str){
  const n = parseFloat(String(str ?? '').replace(/[^0-9.\-]/g, ''));
  return isFinite(n) ? n : 0;
}
function investMoney(sec, n){
  const v = Number(n) || 0;
  return sec === '해외주식'
    ? (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: 2 })
    : Math.round(v).toLocaleString('ko-KR') + '원';
}
function investSigned(sec, n){
  const v = Number(n) || 0;
  return (v > 0 ? '+' : '') + investMoney(sec, v);
}
function investQty(n){
  return (Number(n) || 0).toLocaleString('ko-KR', { maximumFractionDigits: 4 });
}
function investCls(n){ return n > 0 ? 'invest-up' : (n < 0 ? 'invest-down' : 'invest-flat'); }

window.addInvestHolding = () => {
  const nameEl = document.getElementById('invest-in-name');
  const sharesEl = document.getElementById('invest-in-shares');
  const avgEl = document.getElementById('invest-in-avg');
  const priceEl = document.getElementById('invest-in-price');
  const owner = document.getElementById('invest-in-owner').value;
  const name = nameEl.value.trim();
  const shares = investParse(sharesEl.value);
  const avgPrice = investParse(avgEl.value);
  const priceRaw = String(priceEl.value).trim();
  const price = priceRaw ? investParse(priceRaw) : avgPrice;
  if(!name){ alert('종목명을 입력해주세요.'); return; }
  if(shares <= 0){ alert('구입주수를 입력해주세요.'); return; }
  if(avgPrice <= 0){ alert('매입평단액을 입력해주세요.'); return; }
  push(ref(db, `${INVEST_PATH}/${investSection}`), { name, owner, shares, avgPrice, price, ts: Date.now() })
    .then(() => {
      nameEl.value = ''; sharesEl.value = ''; avgEl.value = ''; priceEl.value = '';
      nameEl.focus();
    })
    .catch(er => alert('저장 실패: ' + er.message));
};


function renderInvestAll(){
  const fx = investFx > 0 ? investFx : 0;
  const fxInput = document.getElementById('invest-fx-input');
  if(document.activeElement !== fxInput) fxInput.value = fx ? String(fx) : '';

  const rows = [];
  INVEST_SECTIONS.forEach(sec => {
    Object.values(investData[sec] || {}).forEach(e => {
      const sh = Number(e.shares) || 0;
      const avg = Number(e.avgPrice) || 0;
      const pr = Number(e.price ?? e.avgPrice) || 0;
      rows.push({ sec, owner: investOwnerOf(e), cost: sh * avg, value: sh * pr });
    });
  });

  const overseasCount = rows.filter(r => r.sec === '해외주식').length;
  const sumUsd = (arr, k) => arr.filter(r => r.sec === '해외주식').reduce((t, r) => t + r[k], 0);
  // 원화 합산: 해외주식은 환율이 있을 때만 환산해서 포함
  const krw = (arr, k) => arr.reduce((t, r) => t + (r.sec === '해외주식' ? (fx ? r[k] * fx : 0) : r[k]), 0);

  document.getElementById('invest-fx-note').textContent = overseasCount === 0
    ? '해외주식 보유가 없어 환율은 필요 없어요'
    : (fx ? '해외주식 매입·평가·수익을 모두 이 매도 환율로 원화 환산해 합계에 포함했어요' : '매도 환율을 입력하면 해외주식이 원화로 합산돼요 (지금은 합계에서 제외)');

  const cost = krw(rows, 'cost'), value = krw(rows, 'value');
  const pl = value - cost, rate = cost > 0 ? (pl / cost) * 100 : 0;
  document.getElementById('invest-summary').innerHTML = `
    <div class="samsung-total-box"><div class="t">매입금액 합계</div><div class="v">${investMoney('국내주식', cost)}</div></div>
    <div class="samsung-total-box"><div class="t">평가금액 합계</div><div class="v">${investMoney('국내주식', value)}</div></div>
    <div class="samsung-total-box"><div class="t">평가손익</div><div class="v ${investCls(pl)}">${investSigned('국내주식', pl)} (${rate > 0 ? '+' : ''}${rate.toFixed(1)}%)</div></div>
  `;

  const listEl = document.getElementById('invest-list');
  listEl.innerHTML = '';
  const ownerEl = document.getElementById('invest-owner-summary');
  const ownerKeys = [...investOwners(), ...[...new Set(rows.map(r => r.owner))].filter(o => !investOwners().includes(o))]
    .filter(o => rows.some(r => r.owner === o));
  if(ownerKeys.length === 0){
    ownerEl.innerHTML = '<div class="samsung-empty">등록된 종목이 아직 없어요. 구분별 화면에서 종목을 추가해보세요.</div>';
    return;
  }

  const plHTML = (sec, p, rt) => `<span class="${investCls(p)}">${investSigned(sec, p)} (${rt > 0 ? '+' : ''}${rt.toFixed(1)}%)</span>`;
  ownerEl.innerHTML = ownerKeys.map(o => {
    const mine = rows.filter(r => r.owner === o);
    const oc = krw(mine, 'cost'), ov = krw(mine, 'value');
    const op = ov - oc, orate = oc > 0 ? (op / oc) * 100 : 0;
    const hasOverseas = mine.some(r => r.sec === '해외주식');
    const subs = INVEST_SECTIONS.map(sec => {
      const arr = mine.filter(r => r.sec === sec);
      if(arr.length === 0) return '';
      const sc = arr.reduce((t, r) => t + r.cost, 0), sv = arr.reduce((t, r) => t + r.value, 0);
      const sp = sv - sc, sr = sc > 0 ? (sp / sc) * 100 : 0;
      const conv = (sec === '해외주식' && fx) ? ` <span style="color:var(--sub);font-weight:600">(≈${investMoney('국내주식', sv * fx)})</span>` : '';
      return `<div class="r"><span>${sec}</span><span class="a">${investMoney(sec, sv)}${conv}</span>${plHTML(sec, sp, sr)}</div>`;
    }).join('');
    const note = (hasOverseas && !fx) ? `<div class="invest-all-note">※ 해외주식 ${investMoney('해외주식', sumUsd(mine, 'value'))}은 환율 미입력으로 위 합계에서 제외됐어요</div>` : '';
    return `<div class="invest-all-card">
      <div class="invest-all-head"><span class="o">${escapeHtml(o)}</span>
        <div><span class="k">평가금액 (매입 ${investMoney('국내주식', oc)})</span><span class="v">${investMoney('국내주식', ov)}</span></div>
        <div><span class="k">평가손익</span><span class="v ${investCls(op)}">${investSigned('국내주식', op)} (${orate > 0 ? '+' : ''}${orate.toFixed(1)}%)</span></div></div>
      <div class="invest-all-sub">${subs}</div>${note}</div>`;
  }).join('');
}

function renderInvest(){
  const sec = investSection;
  const tabsEl = document.getElementById('invest-section-tabs');
  tabsEl.innerHTML = ['전체', ...INVEST_SECTIONS].map(k => {
    const n = k === '전체' ? 0 : Object.keys(investData[k] || {}).length;
    return `<button class="invest-chip${k === sec ? ' active' : ''}" onclick="setInvestSection('${k}')">${k}${n ? ` <span class="c">${n}</span>` : ''}</button>`;
  }).join('');

  // 전체 보기 전용 화면 / 구분별 화면 전환
  const isAll = sec === '전체';
  const showEls = [['.invest-form', 'flex'], ['.invest-ocr', 'block'], ['#invest-add-title', 'block'], ['#invest-edit-btn', 'inline-block']];
  showEls.forEach(([sel, disp]) => { const el = document.querySelector(sel); if(el) el.style.display = isAll ? 'none' : ''; });
  document.getElementById('invest-fx-row').style.display = isAll ? 'flex' : 'none';
  document.getElementById('invest-owner-title').textContent = isAll ? '사람별 합산 (모든 구분)' : '소유자별 합계';
  document.getElementById('invest-owner-title').style.display = '';
  if(isAll){
    if(investEditMode){ investEditMode = false; const eb = document.getElementById('invest-edit-btn'); eb.textContent = '편집'; eb.classList.remove('on'); }
    renderInvestAll();
    return;
  }

  const ownerSel = document.getElementById('invest-in-owner');
  const keepOwner = investPendingOwner || ownerSel.value || '나';
  if(investPendingOwner && investOwners().includes(investPendingOwner)) investPendingOwner = null;
  ownerSel.innerHTML = investOwners().map(o => `<option value="${escapeHtml(o)}">소유자: ${escapeHtml(o)}</option>`).join('');
  ownerSel.value = investOwners().includes(keepOwner) ? keepOwner : '나';

  const unit = sec === '해외주식' ? ' (달러)' : '';
  document.getElementById('invest-add-title').textContent = `'${sec}'에 종목 추가`;
  document.getElementById('invest-in-avg').placeholder = '매입평단액' + unit;
  document.getElementById('invest-in-price').placeholder = '현재가' + unit + ' (비우면 평단)';

  const entries = Object.entries(investData[sec] || {}).sort((x, y) => (x[1].ts || 0) - (y[1].ts || 0));
  const cost = entries.reduce((t, [id, e]) => t + (Number(e.shares) || 0) * (Number(e.avgPrice) || 0), 0);
  const value = entries.reduce((t, [id, e]) => t + (Number(e.shares) || 0) * (Number(e.price ?? e.avgPrice) || 0), 0);
  const pl = value - cost;
  const plRate = cost > 0 ? (pl / cost) * 100 : 0;

  document.getElementById('invest-summary').innerHTML = `
    <div class="samsung-total-box"><div class="t">매입금액 합계</div><div class="v">${investMoney(sec, cost)}</div></div>
    <div class="samsung-total-box"><div class="t">평가금액 합계</div><div class="v">${investMoney(sec, value)}</div></div>
    <div class="samsung-total-box"><div class="t">평가손익</div><div class="v ${investCls(pl)}">${investSigned(sec, pl)} (${plRate > 0 ? '+' : ''}${plRate.toFixed(1)}%)</div></div>
  `;

  const ownerSumEl = document.getElementById('invest-owner-summary');
  const ownerKeys = [...investOwners(), ...[...new Set(entries.map(([id, e]) => investOwnerOf(e)))].filter(o => !investOwners().includes(o))];
  const summaryOwners = ownerKeys.filter(o => entries.some(([id, e]) => investOwnerOf(e) === o));
  document.getElementById('invest-owner-title').style.display = summaryOwners.length ? '' : 'none';
  ownerSumEl.innerHTML = summaryOwners.map(o => {
    const arr = entries.filter(([id, e]) => investOwnerOf(e) === o);
    const oc = arr.reduce((t, [id, e]) => t + (Number(e.shares) || 0) * (Number(e.avgPrice) || 0), 0);
    const ov = arr.reduce((t, [id, e]) => t + (Number(e.shares) || 0) * (Number(e.price ?? e.avgPrice) || 0), 0);
    const op = ov - oc;
    const orate = oc > 0 ? (op / oc) * 100 : 0;
    return `<div class="invest-owner-box"><span class="o">${escapeHtml(o)}</span>
      <div><span class="k">평가금액 (매입 ${investMoney(sec, oc)})</span><span class="v">${investMoney(sec, ov)}</span></div>
      <div><span class="k">평가손익</span><span class="v ${investCls(op)}">${investSigned(sec, op)} (${orate > 0 ? '+' : ''}${orate.toFixed(1)}%)</span></div></div>`;
  }).join('');

  const listEl = document.getElementById('invest-list');
  if(entries.length === 0){
    listEl.innerHTML = `<div class="samsung-empty">'${escapeHtml(sec)}' 종목이 아직 없어요. 위에서 추가해보세요.</div>`;
    return;
  }

  listEl.innerHTML = '';
  const ordered = [];
  ownerKeys.forEach(o => {
    const arr = entries.filter(([id, e]) => investOwnerOf(e) === o);
    if(arr.length){ ordered.push({ ownerHead: o, count: arr.length }); arr.forEach(p => ordered.push(p)); }
  });
  ordered.forEach((item) => {
    if(item.ownerHead){
      const hd = document.createElement('div');
      hd.className = 'invest-owner-head';
      hd.innerHTML = `<span>${escapeHtml(item.ownerHead)}</span><span>${item.count}종목</span>`;
      listEl.appendChild(hd);
      return;
    }
    const [id, e] = item;
    const shares = Number(e.shares) || 0;
    const avg = Number(e.avgPrice) || 0;
    const price = Number(e.price ?? e.avgPrice) || 0;
    const diff = price - avg;
    const rate = avg > 0 ? (diff / avg) * 100 : 0;
    const evalPl = diff * shares;
    const cls = investCls(diff);
    const arrow = diff > 0 ? '▲' : (diff < 0 ? '▼' : '-');
    const path = `${INVEST_PATH}/${sec}/${id}`;
    const row = document.createElement('div');
    row.className = 'invest-row';

    if(investEditMode){
      row.innerHTML = `
        <div class="invest-top">
          <input class="invest-name-input" type="text" value="${escapeHtml(e.name || '')}">
          <button class="invest-del">✕</button>
        </div>
        <div class="invest-grid">
          <div><span class="k">구입주수</span><input class="i-shares" type="text" inputmode="decimal" value="${shares}"></div>
          <div><span class="k">매입평단액</span><input class="i-avg" type="text" inputmode="decimal" value="${avg}"></div>
          <div><span class="k">현재가</span><input class="i-price" type="text" inputmode="decimal" value="${price}"></div>
        </div>
        <input class="i-ticker" type="text" placeholder="종목코드 (예: KRX:005930, NASDAQ:AAPL)" value="${escapeHtml(e.ticker || '')}">
        <select class="i-owner">${[...ownerKeys].map(o => `<option value="${escapeHtml(o)}"${o === investOwnerOf(e) ? ' selected' : ''}>소유자: ${escapeHtml(o)}</option>`).join('')}</select>
      `;
      row.querySelector('.i-ticker').onblur = (ev) => {
        const v = ev.target.value.trim();
        if(v !== (e.ticker || '')) update(ref(db, path), { ticker: v }).catch(er => alert('수정 실패: ' + er.message));
      };
      row.querySelector('.i-owner').onchange = (ev) => update(ref(db, path), { owner: ev.target.value }).catch(er => alert('수정 실패: ' + er.message));
      row.querySelector('.invest-name-input').onblur = (ev) => {
        const v = ev.target.value.trim();
        if(v && v !== e.name) update(ref(db, path), { name: v }).catch(er => alert('수정 실패: ' + er.message));
      };
      row.querySelector('.i-shares').onblur = (ev) => update(ref(db, path), { shares: investParse(ev.target.value) }).catch(er => alert('수정 실패: ' + er.message));
      row.querySelector('.i-avg').onblur = (ev) => update(ref(db, path), { avgPrice: investParse(ev.target.value) }).catch(er => alert('수정 실패: ' + er.message));
      row.querySelector('.i-price').onblur = (ev) => update(ref(db, path), { price: investParse(ev.target.value) }).catch(er => alert('수정 실패: ' + er.message));
      row.querySelector('.invest-del').onclick = () => {
        if(confirm('이 종목을 삭제할까요?')) remove(ref(db, path)).catch(er => alert('삭제 실패: ' + er.message));
      };
    } else {
      row.innerHTML = `
        <div class="invest-top">
          <span class="invest-name">${escapeHtml(e.name || '')}<span class="invest-owner-tag">${escapeHtml(investOwnerOf(e))}</span>${e.ticker ? `<span class="invest-ticker-tag">${escapeHtml(e.ticker)}</span>` : ''}</span>
          <span class="invest-change ${cls}">${arrow} ${Math.abs(rate).toFixed(1)}%</span>
        </div>
        <div class="invest-grid">
          <div><span class="k">구입주수</span><input class="i-shares" type="text" inputmode="decimal" value="${shares}"></div>
          <div><span class="k">매입평단액</span><span class="v">${investMoney(sec, avg)}</span></div>
          <div><span class="k">현재가</span><input class="i-price" type="text" inputmode="decimal" value="${price}"></div>
        </div>
        <div class="invest-detail ${cls}">등락폭 ${investSigned(sec, diff)}/주 · 평가손익 ${investSigned(sec, evalPl)} · 평가금액 ${investMoney(sec, price * shares)}</div>
      `;
      const priceInput = row.querySelector('.i-price');
      priceInput.onblur = (ev) => {
        const v = investParse(ev.target.value);
        if(v !== price) update(ref(db, path), { price: v }).catch(er => alert('수정 실패: ' + er.message));
      };
      priceInput.onkeydown = (ev) => { if(ev.key === 'Enter') ev.target.blur(); };
      const sharesInput = row.querySelector('.i-shares');
      sharesInput.onblur = (ev) => {
        const v = investParse(ev.target.value);
        if(v > 0 && v !== shares) update(ref(db, path), { shares: v }).catch(er => alert('수정 실패: ' + er.message));
        else ev.target.value = shares;
      };
      sharesInput.onkeydown = (ev) => { if(ev.key === 'Enter') ev.target.blur(); };
    }
    listEl.appendChild(row);
  });
}


// ===== 투자내역: 캡처 사진으로 종목 등록 =====
let investOcrRows = [];
let investOcrCtx = null;

async function investImageToBase64(file){
  const okTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
  const readRaw = () => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = (e) => resolve(e.target.result.split(',')[1]);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
  if(okTypes.includes(file.type) && file.size <= 3.5 * 1024 * 1024){
    return { data: await readRaw(), mediaType: file.type };
  }
  // 너무 크거나 지원하지 않는 형식이면 JPEG로 변환
  const url = URL.createObjectURL(file);
  try{
    const img = await new Promise((resolve, reject) => { const im = new Image(); im.onload = () => resolve(im); im.onerror = reject; im.src = url; });
    const scale = Math.min(1, 3000 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return { data: canvas.toDataURL('image/jpeg', 0.88).split(',')[1], mediaType: 'image/jpeg' };
  } finally { URL.revokeObjectURL(url); }
}

async function extractInvestFromImage(file, apiKey, sec){
  const { data, mediaType } = await investImageToBase64(file);
  const currencyNote = sec === '해외주식'
    ? '현재 구분은 해외주식이므로 금액은 달러(USD) 기준 가격을 사용하세요(원화 환산 금액이 아니라 종목의 달러 가격). 달러 가격이 화면에 없으면 해당 값은 null로 두세요.'
    : '금액은 원화(원) 기준입니다.';
  const prompt = `이 이미지는 증권사/투자 앱의 보유 종목(잔고) 화면 캡처입니다. 화면에 보이는 모든 보유 종목을 읽어서 JSON 배열로만 응답하고 다른 설명은 하지 마세요. 현재 구분: ${sec}. ${currencyNote}
각 종목의 필드: "name"(종목명), "shares"(보유수량=구입주수, 펀드/금이면 좌수나 수량), "avgPrice"(매입평균가=평단가, 1주(1좌)당 금액), "price"(현재가, 1주(1좌)당 금액), "buyTotal"(총 매입금액, 화면에 있을 때만), "evalTotal"(총 평가금액, 화면에 있을 때만). 숫자는 쉼표와 단위 없이 숫자만 쓰고, 화면에 없는 값은 null로 두세요.
주의: 맨 위 계좌 요약(총 평가금액, 총 손익 등)은 종목이 아니므로 제외하고, 수익률/등락률(%) 값을 가격으로 착각하지 마세요. 1주당 가격과 총액을 혼동하지 마세요.
형식: [{"name":"종목명","shares":숫자,"avgPrice":숫자 또는 null,"price":숫자 또는 null,"buyTotal":숫자 또는 null,"evalTotal":숫자 또는 null}]`;
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true'
    },
    body: JSON.stringify({
      model: 'claude-sonnet-5',
      max_tokens: 3000,
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: mediaType, data } },
        { type: 'text', text: prompt }
      ]}]
    })
  });
  const body = await res.json();
  if(body.error) throw new Error(body.error.message || 'API 오류');
  const textBlock = (body.content || []).find(c => c.type === 'text');
  if(!textBlock) throw new Error('응답에서 텍스트를 찾지 못했어요');
  const raw = textBlock.text.replace(/```json|```/g, '').trim();
  const s = raw.indexOf('['), e = raw.lastIndexOf(']');
  if(s < 0 || e < s) throw new Error('종목 목록을 찾지 못했어요');
  const arr = JSON.parse(raw.slice(s, e + 1));
  if(!Array.isArray(arr)) throw new Error('응답 형식이 달라요');
  return arr;
}

function investNormName(n){ return String(n || '').replace(/\s+/g, '').toLowerCase(); }

function investBuildOcrRows(rawRows, sec, owner){
  const round = (v) => sec === '해외주식' ? Math.round(v * 100) / 100 : Math.round(v);
  const existing = Object.entries(investData[sec] || {}).filter(([id, e]) => investOwnerOf(e) === owner);
  const seen = new Set();
  let dropped = 0;
  const rows = [];
  rawRows.forEach(r => {
    const name = String(r.name || '').trim();
    const shares = Number(r.shares) || 0;
    let avg = Number(r.avgPrice) || 0;
    let price = Number(r.price) || 0;
    if(!avg && Number(r.buyTotal) > 0 && shares > 0) avg = Number(r.buyTotal) / shares;
    if(!price && Number(r.evalTotal) > 0 && shares > 0) price = Number(r.evalTotal) / shares;
    avg = round(avg); price = round(price);
    const key = investNormName(name);
    if(!key) return;
    if(seen.has(key)){ dropped++; return; }
    seen.add(key);
    const ok = shares > 0 && avg > 0;
    const match = existing.find(([id, e]) => investNormName(e.name) === key);
    rows.push({ name, shares, avgPrice: avg, price: price > 0 ? price : avg, ok, existingId: match ? match[0] : null, include: ok });
  });
  return { rows, dropped };
}

window.extractInvestImages = async (input) => {
  const files = Array.from(input.files || []);
  input.value = '';
  if(files.length === 0) return;
  const keyInput = document.getElementById('invest-api-key');
  const apiKey = keyInput.value.trim() || localStorage.getItem('anthropic_api_key') || '';
  const statusEl = document.getElementById('invest-ocr-status');
  if(!apiKey){ alert('Anthropic API 키를 먼저 입력해주세요'); return; }
  localStorage.setItem('anthropic_api_key', apiKey);

  const sec = investSection;
  const owner = document.getElementById('invest-in-owner').value || '나';
  const all = [];
  const errors = [];
  for(let i = 0; i < files.length; i++){
    statusEl.textContent = `📷 ${i + 1}/${files.length}장 분석 중...`;
    try{ all.push(...await extractInvestFromImage(files[i], apiKey, sec)); }
    catch(er){ errors.push(`${files[i].name}: ${er.message}`); }
  }
  const { rows, dropped } = investBuildOcrRows(all, sec, owner);
  investOcrRows = rows;
  investOcrCtx = { sec, owner };
  let msg = `분석 완료: 종목 ${rows.length}개 인식`;
  if(dropped) msg += ` (여러 장에 겹친 ${dropped}개는 한 번만 반영)`;
  if(errors.length) msg += ` · 실패 ${errors.length}장 (${errors.join(' / ')})`;
  statusEl.textContent = msg;
  renderInvestOcrPreview();
};

function renderInvestOcrPreview(){
  const el = document.getElementById('invest-ocr-preview');
  if(!investOcrCtx || investOcrRows.length === 0){ el.innerHTML = ''; return; }
  const { sec, owner } = investOcrCtx;
  el.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'invest-prev';
  const title = document.createElement('div');
  title.className = 'invest-prev-title';
  title.textContent = `'${sec}' · 소유자 '${owner}'에 등록할 종목 (틀린 줄은 체크를 해제하세요)`;
  box.appendChild(title);
  investOcrRows.forEach((r, i) => {
    const row = document.createElement('label');
    row.className = 'invest-prev-row';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = r.include;
    cb.disabled = !r.ok;
    cb.onchange = () => { r.include = cb.checked; };
    const info = document.createElement('div');
    const badge = !r.ok ? '<span class="badge bad">정보 부족</span>' : (r.existingId ? '<span class="badge">기존 종목 갱신</span>' : '<span class="badge new">신규</span>');
    info.innerHTML = `<div class="t">${escapeHtml(r.name)}${badge}</div>
      <div class="s">${investQty(r.shares)}주 · 평단 ${investMoney(sec, r.avgPrice)} · 현재가 ${investMoney(sec, r.price)}</div>`;
    row.append(cb, info);
    box.appendChild(row);
  });
  const actions = document.createElement('div');
  actions.className = 'invest-prev-actions';
  const okBtn = document.createElement('button');
  okBtn.textContent = '선택한 종목 등록';
  okBtn.onclick = registerInvestOcrRows;
  const cancelBtn = document.createElement('button');
  cancelBtn.className = 'cancel';
  cancelBtn.textContent = '취소';
  cancelBtn.onclick = () => { investOcrRows = []; investOcrCtx = null; document.getElementById('invest-ocr-status').textContent = ''; renderInvestOcrPreview(); };
  actions.append(okBtn, cancelBtn);
  box.appendChild(actions);
  el.appendChild(box);
}

async function registerInvestOcrRows(){
  if(!investOcrCtx) return;
  const { sec, owner } = investOcrCtx;
  const picked = investOcrRows.filter(r => r.ok && r.include);
  if(picked.length === 0){ alert('등록할 종목을 선택해주세요.'); return; }
  const base = Date.now();
  try{
    await Promise.all(picked.map((r, i) => r.existingId
      ? update(ref(db, `${INVEST_PATH}/${sec}/${r.existingId}`), { shares: r.shares, avgPrice: r.avgPrice, price: r.price })
      : push(ref(db, `${INVEST_PATH}/${sec}`), { name: r.name, owner, shares: r.shares, avgPrice: r.avgPrice, price: r.price, ts: base + i })
    ));
    const upd = picked.filter(r => r.existingId).length;
    document.getElementById('invest-ocr-status').textContent = `✅ ${picked.length}개 등록 완료 (신규 ${picked.length - upd}개, 갱신 ${upd}개)`;
    investOcrRows = []; investOcrCtx = null;
    renderInvestOcrPreview();
  } catch(er){
    alert('등록 실패: ' + er.message);
  }
}

const MEMO_PATH = 'budget_app/memoNotes';

function subscribeMemo(){
  memoListener = onValue(ref(db, MEMO_PATH), (snap) => {
    memoNotes = snap.exists() ? snap.val() : {};
    renderMemo();
  });
}

// 팔로업 체크한 이름을 맨 위로, 그 안에서는 기존 순서 유지
function memoSortedNames(){
  const ord = (p) => Number(p[1].order ?? p[1].ts) || 0;
  return Object.entries(memoNotes).sort((x, y) => (y[1].followup ? 1 : 0) - (x[1].followup ? 1 : 0) || ord(x) - ord(y));
}

window.toggleMemoEdit = () => {
  memoEditMode = !memoEditMode;
  const btn = document.getElementById('memo-edit-btn');
  btn.textContent = memoEditMode ? '완료' : '편집';
  btn.classList.toggle('on', memoEditMode);
  renderMemo();
};

window.addMemoName = () => {
  const input = document.getElementById('memo-name-input');
  const name = input.value.trim();
  if(!name) return;
  const orders = Object.values(memoNotes).map(n => Number(n.order) || 0);
  const order = (orders.length ? Math.min(...orders) : 1) - 1;
  input.value = '';
  const newRef = push(ref(db, MEMO_PATH));
  memoAddOpen[newRef.key] = true;
  memoFocusAddId = newRef.key;
  set(newRef, { name, order, ts: Date.now() }).catch(er => { delete memoAddOpen[newRef.key]; alert('저장 실패: ' + er.message); });
};

window.moveMemoName = (id, dir) => {
  const names = memoSortedNames().map(p => p[0]);
  const i = names.indexOf(id);
  const j = i + dir;
  if(i < 0 || j < 0 || j >= names.length) return;
  // 팔로업 그룹이 다르면 이동하지 않음(그룹 안에서만 순서 변경)
  if(!!memoNotes[names[i]].followup !== !!memoNotes[names[j]].followup) return;
  [names[i], names[j]] = [names[j], names[i]];
  const oi = names[i], oj = names[j];
  const o1 = Number(memoNotes[oi].order ?? memoNotes[oi].ts) || 0, o2 = Number(memoNotes[oj].order ?? memoNotes[oj].ts) || 0;
  const updates = {}; updates[`${oi}/order`] = o2; updates[`${oj}/order`] = o1;
  update(ref(db, MEMO_PATH), updates).catch(er => alert('이동 실패: ' + er.message));
};

window.deleteMemoName = (id) => {
  const n = memoNotes[id];
  if(!n) return;
  const cnt = Object.keys(n.entries || {}).length;
  if(!confirm(`"${n.name}" 이름과 기록 ${cnt}건을 모두 삭제할까요?`)) return;
  delete memoDrafts[id];
  remove(ref(db, `${MEMO_PATH}/${id}`)).catch(er => alert('삭제 실패: ' + er.message));
};

window.toggleMemoAdd = (id) => {
  memoAddOpen[id] = !memoAddOpen[id];
  memoFocusAddId = memoAddOpen[id] ? id : null;
  renderMemo();
};

window.addMemoEntry = (id) => {
  const text = (memoDrafts[id] || '').trim();
  if(!text) return;
  memoDrafts[id] = '';
  memoAddOpen[id] = false;
  push(ref(db, `${MEMO_PATH}/${id}/entries`), { text, ts: Date.now() })
    .catch(er => alert('저장 실패: ' + er.message));
};

function memoAutosize(el){
  el.style.height = 'auto';
  el.style.height = (el.scrollHeight + (el.offsetHeight - el.clientHeight)) + 'px';
}

function saveMemoEntryEdit(nameId, entryId, ta, orig){
  if(memoRendering) return;
  const v = ta.value.trim();
  delete memoEntryDrafts[entryId];
  const before = String(orig || '').trim();
  if(!v){ ta.value = orig || ''; memoAutosize(ta); return; }
  if(v === before) return;
  update(ref(db, `${MEMO_PATH}/${nameId}/entries/${entryId}`), { text: v, edited: Date.now() })
    .catch(er => alert('수정 실패: ' + er.message));
}

window.deleteMemoEntry = (nameId, entryId) => {
  if(!confirm('이 기록을 삭제할까요?')) return;
  remove(ref(db, `${MEMO_PATH}/${nameId}/entries/${entryId}`)).catch(er => alert('삭제 실패: ' + er.message));
};

function renderMemo(){
  const rowsEl = document.getElementById('memo-rows');
  const names = memoSortedNames();

  // 입력 중이던 칸의 포커스 보존
  const ae = document.activeElement;
  const focusKey = (ae && ae.dataset && ae.dataset.memoKey) || null;
  const caret = focusKey ? ae.selectionStart : 0;
  let focusEl = null;

  // 상단 요약: 전체 건수만
  const sumEl = document.getElementById('memo-summary');
  const counts = names.map(([id, n]) => ({ name: n.name || '', c: Object.keys(n.entries || {}).length, f: !!n.followup }));
  const totalCnt = counts.reduce((s, x) => s + x.c, 0);
  sumEl.innerHTML = names.length ? `<span class="ms-total">총 ${totalCnt}건</span>` : '';

  const keepY = window.scrollY;
  rowsEl.style.minHeight = rowsEl.offsetHeight + 'px';
  memoRendering = true;
  rowsEl.innerHTML = '';
  memoRendering = false;
  if(names.length === 0){
    const empty = document.createElement('div');
    empty.className = 'memo-empty';
    empty.textContent = '위에서 이름을 추가하세요';
    rowsEl.appendChild(empty);
    rowsEl.style.minHeight = '';
    return;
  }

  const pad2 = (v) => String(v).padStart(2, '0');
  const q = memoQuery.trim().toLowerCase();
  let shown = names;
  if(q){
    shown = [];
    names.forEach(([id, n]) => {
      const nameHit = String(n.name || '').toLowerCase().includes(q);
      const ents = Object.entries(n.entries || {});
      const hit = ents.filter(([k, e]) => String(e.text || '').toLowerCase().includes(q));
      if(nameHit) shown.push([id, n]);
      else if(hit.length) shown.push([id, Object.assign({}, n, { entries: Object.fromEntries(hit) })]);
    });
    const hitCnt = shown.reduce((s, [, n]) => s + Object.keys(n.entries || {}).length, 0);
    sumEl.innerHTML = `<span class="ms-total">검색 ${hitCnt}건</span><span class="ms-chip">총 ${totalCnt}건 중</span>`;
    if(!shown.length){
      const none = document.createElement('div');
      none.className = 'memo-empty';
      none.textContent = '검색 결과가 없어요';
      rowsEl.appendChild(none);
      rowsEl.style.minHeight = '';
      return;
    }
  }
  shown.forEach(([id, n], idx) => {
    // 팔로업 묶음과 그 외 사이 구분선
    if(idx > 0 && shown[idx - 1][1].followup && !n.followup){
      const sep = document.createElement('div');
      sep.className = 'memo-followup-sep';
      sep.textContent = '팔로업 아님';
      rowsEl.appendChild(sep);
    }
    const row = document.createElement('div');
    row.className = 'memo-row';

    // 좌측: 이름 (편집 모드에서만 이동/삭제 버튼)
    const nameCell = document.createElement('div');
    nameCell.className = 'memo-row-name';
    const label = document.createElement('div');
    const mn = document.createElement('input');
    mn.type = 'text';
    mn.className = 'mn mn-edit';
    mn.value = n.name || '';
    mn.onkeydown = (ev) => { if(ev.key === 'Enter'){ ev.preventDefault(); mn.blur(); } };
    mn.onblur = () => {
      const v = mn.value.trim();
      if(!v){ mn.value = n.name || ''; return; }
      if(v === (n.name || '')) return;
      update(ref(db, `${MEMO_PATH}/${id}`), { name: v }).catch(er => alert('저장 실패: ' + er.message));
    };
    const mc = document.createElement('div');
    mc.className = 'mc';
    mc.textContent = `${Object.keys(n.entries || {}).length}건`;
    const fu = document.createElement('label');
    fu.className = 'mf';
    const fuCb = document.createElement('input');
    fuCb.type = 'checkbox';
    fuCb.checked = !!n.followup;
    fuCb.onchange = () => update(ref(db, `${MEMO_PATH}/${id}`), { followup: fuCb.checked }).catch(er => alert('저장 실패: ' + er.message));
    fu.append(fuCb, document.createTextNode('팔로업'));
    label.append(fu, mn, mc);
    nameCell.appendChild(label);
    if(n.followup) row.classList.add('followup');
    const right = document.createElement('div');
    right.className = 'mr';
    const toggleAdd = document.createElement('button');
    toggleAdd.className = 'mb-add';
    toggleAdd.textContent = memoAddOpen[id] ? '닫기' : '추가';
    toggleAdd.onclick = () => toggleMemoAdd(id);
    right.appendChild(toggleAdd);
    nameCell.appendChild(right);
    if(memoEditMode){
      const actions = document.createElement('div');
      actions.className = 'ma';
      const mk = (txt, title, fn, disabled) => {
        const b = document.createElement('button');
        b.textContent = txt; b.title = title; b.disabled = !!disabled;
        b.onclick = fn;
        return b;
      };
      actions.append(
        mk('▲', '위로', () => moveMemoName(id, -1), idx === 0),
        mk('▼', '아래로', () => moveMemoName(id, 1), idx === shown.length - 1),
        mk('✕', '이름 삭제', () => deleteMemoName(id))
      );
      right.appendChild(actions);
    }

    // 우측: 해당 이름의 기록 전체 + 입력칸 (항상 표시)
    const body = document.createElement('div');
    body.className = 'memo-row-body';
    const entries = Object.entries(n.entries || {}).sort((x, y) => (y[1].ts || 0) - (x[1].ts || 0));
    entries.forEach(([eid, e]) => {
      const entry = document.createElement('div');
      entry.className = 'memo-entry';
      const d = new Date(e.ts || Date.now());
      const mt = document.createElement('div');
      mt.className = 'mt';
      const text = document.createElement('textarea');
      text.className = 'mtext-edit';
      text.rows = 1;
      text.dataset.memoKey = 'edit:' + eid;
      text.value = (eid in memoEntryDrafts) ? memoEntryDrafts[eid] : (e.text || '');
      text.oninput = () => { memoEntryDrafts[eid] = text.value; memoAutosize(text); };
      text.onblur = () => saveMemoEntryEdit(id, eid, text, e.text);
      if(focusKey === 'edit:' + eid) focusEl = text;
      const date = document.createElement('div');
      date.className = 'mdate';
      date.textContent = `${d.getFullYear()}-${pad2(d.getMonth()+1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
      mt.append(text, date);
      const del = document.createElement('button');
      del.className = 'mdel';
      del.textContent = '✕';
      del.title = '기록 삭제';
      del.onclick = () => deleteMemoEntry(id, eid);
      entry.append(mt, del);
      body.appendChild(entry);
    });

    if(memoAddOpen[id]){
      const form = document.createElement('div');
      form.className = 'memo-add-form';
      const ta = document.createElement('textarea');
      ta.rows = 1;
      ta.placeholder = '내용 기록';
      ta.dataset.memoKey = 'add:' + id;
      ta.value = memoDrafts[id] || '';
      ta.oninput = () => { memoDrafts[id] = ta.value; memoAutosize(ta); };
      const addBtn = document.createElement('button');
      addBtn.textContent = '저장';
      addBtn.onclick = () => addMemoEntry(id);
      form.append(ta, addBtn);
      body.insertBefore(form, body.firstChild);
      if(memoFocusAddId === id){ focusEl = ta; memoFocusAddId = null; }
    }

    if(body.childNodes.length){ row.append(nameCell, body); }
    else { nameCell.style.borderRadius = '10px'; row.append(nameCell); }
    rowsEl.appendChild(row);

    if(focusKey === 'add:' + id && memoAddOpen[id]){ const t = body.querySelector('.memo-add-form textarea'); if(t) focusEl = t; }
  });

  rowsEl.querySelectorAll('textarea').forEach(memoAutosize);
  rowsEl.style.minHeight = '';
  if(focusEl){
    focusEl.focus({ preventScroll: true });
    try{ focusEl.setSelectionRange(caret, caret); }catch(_){}
  }
  if(Math.abs(window.scrollY - keepY) > 1) window.scrollTo(0, keepY);
}

// 메모장 입력 후 키보드 완료 시 스크롤 위치 복원 (iOS에서 화면이 밀리는 현상 방지)
(function(){
  const mv = document.getElementById('memo-view');
  if(!mv) return;
  let savedY = null, t = null;
  mv.addEventListener('focusin', (e) => {
    if(!/^(TEXTAREA|INPUT)$/.test(e.target.tagName)) return;
    clearTimeout(t);
    if(savedY === null) savedY = window.scrollY;
  });
  mv.addEventListener('focusout', (e) => {
    if(!/^(TEXTAREA|INPUT)$/.test(e.target.tagName)) return;
    clearTimeout(t);
    const restore = () => {
      const ae = document.activeElement;
      if(ae && mv.contains(ae) && /^(TEXTAREA|INPUT)$/.test(ae.tagName)) return false;
      if(savedY !== null && Math.abs(window.scrollY - savedY) > 1) window.scrollTo(0, savedY);
      return true;
    };
    requestAnimationFrame(restore);
    t = setTimeout(() => { if(restore()) savedY = null; stopVV(); }, 600);
    startVV(restore);
  });
  let vvFn = null;
  function startVV(restore){
    stopVV();
    if(!window.visualViewport) return;
    vvFn = () => { restore(); };
    window.visualViewport.addEventListener('resize', vvFn);
    window.visualViewport.addEventListener('scroll', vvFn);
  }
  function stopVV(){
    if(vvFn && window.visualViewport){
      window.visualViewport.removeEventListener('resize', vvFn);
      window.visualViewport.removeEventListener('scroll', vvFn);
    }
    vvFn = null;
  }
})();

// 상단 고정 영역 높이를 CSS 변수로 공유 (메모장 등 화면 내 고정 헤더가 그 아래에 붙도록)
(function(){
  const el = document.querySelector('.app-sticky');
  if(!el || !window.ResizeObserver) return;
  const set = () => document.documentElement.style.setProperty('--app-sticky-h', el.offsetHeight + 'px');
  new ResizeObserver(set).observe(el);
  set();
})();
