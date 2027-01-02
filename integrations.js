/* 여정 v2 — 외부 연동 (카카오맵 SDK · Supabase 로그인/저장)
 * config.js(window.CONFIG)의 공개 키만 사용합니다. */
(function () {
  const C = window.CONFIG || {};
  const YJ = window.YJ = window.YJ || { ready: false, user: null };

  const loadScript = src => new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = src; s.async = true;
    s.onload = () => ok(); s.onerror = () => no(new Error('script load failed'));
    document.head.append(s);
  });

  /* ───── 카카오맵 SDK ───── */
  let kakaoPromise = null;
  YJ.loadKakao = function () {
    if (window.kakao && window.kakao.maps) return Promise.resolve(window.kakao);
    if (kakaoPromise) return kakaoPromise;
    if (!C.KAKAO_JS_KEY) { kakaoPromise = Promise.resolve(null); return kakaoPromise; }
    kakaoPromise = loadScript('https://dapi.kakao.com/v2/maps/sdk.js?appkey=' + encodeURIComponent(C.KAKAO_JS_KEY) + '&autoload=false&libraries=services')
      .then(() => new Promise(res => {
        try { window.kakao.maps.load(() => res(window.kakao)); } catch (e) { res(null); }
      }))
      .catch(() => null);
    return kakaoPromise;
  };

  /* 카카오 로컬(Places) 키워드 검색 — 숙소 검색용. 실패/미지원이면 빈 배열 (호출부에서 TourAPI 대체) */
  YJ.searchPlaces = function (query) {
    const q = String(query || '').trim();
    if (!q) return Promise.resolve([]);
    return YJ.loadKakao().then(function (k) {
      return new Promise(function (resolve) {
        var done = false;
        var finish = function (v) { if (!done) { done = true; resolve(v); } };
        if (!k || !k.maps || !k.maps.services || !k.maps.services.Places) { finish([]); return; }
        var timer = setTimeout(function () { finish([]); }, 6500);
        try {
          var ps = new k.maps.services.Places();
          ps.keywordSearch(q, function (data, status) {
            clearTimeout(timer);
            if (status === k.maps.services.Status.OK && Array.isArray(data)) {
              finish(data.map(function (d) {
                return {
                  id: 'kakao-' + (d.id || d.place_name), n: d.place_name,
                  addr: d.road_address_name || d.address_name || '',
                  lat: +d.y, lng: +d.x, cat: d.category_name || '', src: 'kakao',
                };
              }));
            } else finish([]);
          }, { size: 10 });
        } catch (e) { clearTimeout(timer); finish([]); }
      });
    }).catch(function () { return []; });
  };

  /* ───── Supabase 로그인 + trips 저장 ───── */
  let sb = null, user = null, saveTimer = null, pendingState = null;

  YJ.renderAuth = function () {
    const btn = document.getElementById('authBtn');
    const note = document.getElementById('authNote');
    if (!btn) return;
    if (!C.SUPABASE_URL || !C.SUPABASE_ANON_KEY) {
      btn.textContent = '로그인 연결이 준비되지 않았어요'; btn.disabled = true;
      if (note) note.textContent = '로그인 없이도 이 기기에 자동 저장돼요.';
      return;
    }
    if (!YJ.ready) { btn.textContent = '로그인 준비 중…'; btn.disabled = true; return; }
    btn.disabled = false;
    if (user) {
      btn.textContent = '로그아웃';
      if (note) note.textContent = '로그인됨 · 일정·준비물·경비 설정이 계정에 자동 저장돼요.';
    } else {
      btn.textContent = '카카오로 로그인하고 저장하기';
      if (note) note.textContent = '로그인하면 일정·준비물·경비 설정이 계정에 저장되고 다른 기기에서도 이어서 볼 수 있어요.';
    }
  };

  YJ.authClick = async function () {
    if (!sb) return;
    if (!user) {
      try {
        await sb.auth.signInWithOAuth({ provider: 'kakao', options: { redirectTo: location.origin + location.pathname } });
      } catch (e) { if (window.App) App.toast('로그인을 시작하지 못했어요'); }
      return;
    }
    try { await sb.auth.signOut(); } catch (e) { }
    try { localStorage.removeItem('yeojeong'); } catch (e) { }
    location.reload();
  };

  YJ.saveRemote = function (state) {
    if (!sb || !user) return;
    pendingState = state;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const s = pendingState; pendingState = null;
      if (!sb || !user || !s) return;
      try {
        const r = await sb.from('trips').upsert({ user_id: user.id, data: s });
        if (r.error && window.App) App.toast('서버 저장에 실패했어요');
      } catch (e) { if (window.App) App.toast('서버 저장에 실패했어요'); }
    }, 900);
  };

  YJ.initAuth = function (hooks) {
    if (!C.SUPABASE_URL || !C.SUPABASE_ANON_KEY) { YJ.ready = true; YJ.renderAuth(); return; }
    loadScript('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js')
      .then(async () => {
        sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY);
        let session = null;
        try { session = (await sb.auth.getSession()).data.session; } catch (e) { }
        user = (session && session.user) || null;
        YJ.user = user; YJ.ready = true;
        YJ.renderAuth();
        if (!user) return;
        const { data, error } = await sb.from('trips').select('data').maybeSingle();
        if (error) { if (window.App) App.toast('서버에서 불러오지 못했어요'); return; }
        // 공유 링크로 들어온 경우에는 공유 일정을 우선 표시
        if (location.hash.indexOf('#share=') === 0) return;
        if (data && data.data) {
          hooks.applyRemote(data.data);
          if (window.App) App.toast('저장된 여행을 불러왔어요');
        } else if (hooks.getState) {
          YJ.saveRemote(hooks.getState());
        }
      })
      .catch(() => { YJ.ready = true; YJ.renderAuth(); });
  };
})();
