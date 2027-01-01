(() => {
const C = window.CONFIG || {};
const load = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.append(s); });
const el = (tag, props) => Object.assign(document.createElement(tag), props);
const bare = s => s.replace(/\(.*\)/, '');
document.head.append(el('style', { textContent: '.ph{width:52px;height:52px;border-radius:12px;object-fit:cover;margin-right:12px}.row>div{flex:1}#map{height:220px;border-radius:20px;margin-top:14px}.link{width:100%;margin-top:14px}input[type=date]{margin-bottom:12px}' }));

/* 여행 날짜 */
const date = el('input', { type: 'date', ariaLabel: '여행 시작일', value: S.start || '' });
views[1].querySelector('h1').after(date);
function label() {
  date.value = S.start || '';
  $$('.days button').forEach(b => {
    const t = new Date(S.start + 'T00:00'); t.setDate(t.getDate() + +b.dataset.day);
    b.textContent = S.start ? t.toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric', weekday: 'short' }) : `${+b.dataset.day + 1}일차`;
  });
}
date.onchange = () => { S.start = date.value; save(); label(); };
label();

/* TourAPI: 실제 명소·맛집과 사진 */
const row = (p, k) => `<div class="row in" style="--i:${k % 8}">${p[4] ? `<img class="ph" src="${esc(p[4])}" alt="" loading="lazy">` : ''}<div><b>${esc(p[0])}</b><small class="meta"><span>${p[1]}</span><span>${won(p[3])}</span>${p[4] ? '<span>사진 한국관광공사</span>' : ''}</small></div><button class="add" data-p="${k}" aria-label="담기">+</button></div>`;
function rows(i) {
  const pad = det.querySelector('.pad');
  pad.querySelectorAll('.row').forEach(r => r.remove());
  pad.insertAdjacentHTML('beforeend', D[i][5].map(row).join(''));
  marks();
}
async function tour(i) {
  const d = D[i], spot = d[5][0][0];
  d.loaded = true;
  try {
    for (const [type, kind] of [['12', '명소'], ['39', '맛집']]) {
      const r = await fetch('/api/tour?' + new URLSearchParams({ city: bare(d[0]), spot, type }));
      if (!r.ok) throw new Error(r.status);
      for (const p of await r.json()) {
        const name = p.n.replace(/[<>"&]/g, '');
        if (!d[5].some(x => x[0] === name)) d[5].push([name, kind, 60, -1, p.img]);
      }
      if (cur === i && !det.hidden) rows(i);
    }
  } catch (e) { d.loaded = false; }
}
const open0 = open;
open = (i, card) => { open0(i, card); rows(i); label(); if (!D[i].loaded) tour(i); };

/* 카카오맵: 일차별 동선 */
let map, finder, drawn = [], seq = 0;
function draw() {
  if (!map || views[1].hidden) return;
  drawn.forEach(o => o.setMap(null)); drawn = [];
  const list = S.plan[day], path = [], id = ++seq;
  let left = list.length;
  map.relayout();
  list.forEach((p, i) => finder.keywordSearch(`${bare(p[1])} ${p[0]}`, (r, status) => {
    if (id !== seq) return;
    if (status === kakao.maps.services.Status.OK) {
      path[i] = new kakao.maps.LatLng(r[0].y, r[0].x);
      drawn.push(new kakao.maps.Marker({ map, position: path[i], title: p[0] }));
    }
    if (--left) return;
    const pts = path.filter(Boolean), bounds = new kakao.maps.LatLngBounds();
    pts.forEach(x => bounds.extend(x));
    drawn.push(new kakao.maps.Polyline({ map, path: pts, strokeColor: '#2457f5', strokeWeight: 4 }));
    if (pts.length) map.setBounds(bounds);
  }));
}
const plan0 = plan;
plan = intro => { plan0(intro); draw(); };
if (C.KAKAO_JS_KEY) load(`https://dapi.kakao.com/v2/maps/sdk.js?appkey=${C.KAKAO_JS_KEY}&libraries=services&autoload=false`).then(() => kakao.maps.load(() => {
  const box = el('div', { id: 'map' });
  $('#route').before(box);
  map = new kakao.maps.Map(box, { center: new kakao.maps.LatLng(36.5, 127.8), level: 13 });
  finder = new kakao.maps.services.Places();
  draw();
}));

/* 로그인·서버 저장: Supabase + 카카오 로그인 */
if (C.SUPABASE_URL) load('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js').then(async () => {
  const sb = supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY);
  const user = (await sb.auth.getSession()).data.session?.user;
  const btn = el('button', { className: 'main link', textContent: user ? '로그아웃' : '카카오로 로그인하고 저장하기' });
  views[2].append(btn);
  btn.onclick = async () => {
    if (!user) return sb.auth.signInWithOAuth({ provider: 'kakao', options: { redirectTo: location.origin } });
    await sb.auth.signOut(); localStorage.removeItem('yeojeong'); location.reload();
  };
  if (!user) return;
  const { data, error } = await sb.from('trips').select('data').maybeSingle();
  if (error) return toast('서버에서 불러오지 못했어요');
  const local = save;
  save = () => { local(); sb.from('trips').upsert({ user_id: user.id, data: S }).then(r => r.error && toast('서버 저장에 실패했어요')); };
  if (data) { Object.assign(S, data.data); local(); totals(); label(); if (tab === 1) plan(); if (tab === 2) checks(); }
  else save();
});
})();
