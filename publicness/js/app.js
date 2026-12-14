/*
 * 앱 — 화면 전환·상단 바·무대(지도) 동기화·대화 상자. 화면별 패널은 ui-*.js가 PB.UI에 등록한다.
 * 상태는 PB.Session 객체 하나이고, 화면을 그릴 때마다 브라우저에 자동 저장한다(첫 화면 ‘이어하기’).
 */
(function (root) {
  'use strict';
  var PB = root.PB, cfg = PB.config, S = PB.Session;
  var $ = function (s) { return document.querySelector(s); };

  // 노선 색 = 서울 지하철 노선색 계열(1번만 빨강 — 신분당선)을 채도만 낮춘 차분한 톤(원색은 어른 눈에 쨍해서, 2026-10-23).
  // 연결된 노선은 모두 실선이고, 점선은 AI 제안 미리보기만 쓴다
  // 노선 색은 config.ui(시각 토큰) 한 곳에서 — CSS 변수 --route-1… 로도 내보낸다(init)
  var COLORS = cfg.ui.routeColors, COLOR_NAMES = cfg.ui.routeNames;

  var App = {
    s: null, view: null, map2d: null, seedParam: null, player: null,
    sound: false, motion: false, busy: false, speed: 1
  };
  // 운행 재생 배속(1·2 — 고른 값, ‘다음 결정까지’는 저장하지 않음). 재생 속도만 바꾸며 이 브라우저에 기억한다
  // 계약 종료 제목: 지금 규칙(누적 잔액 2번 연속 마이너스)이면 잔액 부족. 예전 저장본(적자 3회 규칙, 잔액이 남은 채 종료)은 그때 이유 그대로
  App.contractTitle = function (end) { return S.contractRule(end) === 'deficit-count' ? '적자 누적으로 운영 계약 종료(이전 규칙)' : '잔액 부족으로 운영 계약 종료'; };
  App.setSpeed = function (v) { if (PB.Storage.SPEEDS.indexOf(v) < 0) return; App.speed = v; PB.Storage.writeSpeed(v); };
  // 자동 저장 — 화면을 그릴 때마다(계획 편집·출발·결과·다음 단계). 운행 결과는 저장하지 않고 다시 계산한다
  // 저장 결과를 돌려준다(2026-11-10 검토 3번): true = 저장됨, false = 저장 안 됨(접근 차단·용량 초과), null = 저장할 것이 없음(첫 화면).
  // 실패 안내는 상단 바 #save-status 한 곳만 갱신한다(입력마다 알림을 쌓지 않는다). 다시 저장되면 숨긴다. 게임과 입력은 저장 여부와 상관없이 이어진다
  App.saveOk = null;
  App.SAVE_FAIL = '저장이 안 돼요. 이 창에서는 계속할 수 있지만 새로고침하면 기록이 사라질 수 있어요.';
  App.save = function () {
    if (!App.s || document.body.getAttribute('data-screen') === 'title') return null;
    /* 버전 = 그 판의 시나리오 버전: 랜덤·지정 세팅은 저장본이 들고 있는 설정의 버전(예전 판을 이어 하면 예전 버전 그대로 — 그 판의 재정 값과 짝), 기본 모드는 지금 버전 */
    var ok = PB.Storage.writeSave({ version: (App.s.config && App.s.config.SCENARIO_VERSION) || cfg.SCENARIO_VERSION, savedAt: Date.now(), session: S.serialize(App.s) });
    if (ok !== App.saveOk) { App.saveOk = ok; var n = $('#save-status'); if (n) { n.hidden = ok; n.textContent = ok ? '' : App.SAVE_FAIL; n.title = ok ? '' : App.SAVE_FAIL; } document.body.classList.toggle('save-failed', !ok); /* 상단 바 자리 확보(css) */ }
    return ok;
  };
  // 입력 칸 옆 상태 줄에 쓸 말 — 성공했을 때만 ‘저장했어요.’
  App.savedText = function (ok) { return ok === true ? '저장했어요.' : ok === false ? '저장하지 못했어요.' : ''; };
  // 이어하기. 저장본을 되살리지 못하면(검사 실패·되살리다 예외) 아무것도 바꾸지 않고 false(2026-11-10 검토 4번)
  App.resume = function (saved) {
    var back = saved ? S.safeRestore(saved.session, cfg) : null;
    if (!back) return false;
    App.s = back;
    App._sceneKey = null; App.arrival = { phase: App.s.phase, at: 0, changes: App.phaseChanges(App.s), line: '', done: true }; /* 이어하기: 배너는 다시 안 띄우고 ‘새’ 표시만(P1-3) */
    var st = App.s.stage;
    App.go(st === 'run' ? 'run' : st === 'reveal' ? 'reveal' : st === 'result' ? 'result' : st === 'ending' ? 'ending' : 'plan');
    return true;
  };

  function routeStyle(num) {
    var i = (num - 1) % COLORS.length;
    return { color: COLORS[i], colorName: COLOR_NAMES[i] };
  }
  App.routeStyle = routeStyle;
  App.state = function () { return App.s; };
  App.nodeName = function (id) { return PB.Narrative.nodeName(App.s?App.s.config:cfg, id); };
  App.clock = function(t){return PB.Demand.clock(App.s?App.s.config:cfg,t);};
  App.updateClock = function(t, status){
    var c=App.s?App.s.config:cfg,p=Math.max(0,Math.min(1,t/c.bus.window));
    var hour=c.day?(c.day.start+(c.day.end-c.day.start)*p)/60:5+18*p;
    var light=hour<7?'dawn':hour<18?'day':hour<20?'dusk':'night',sun=hour>=7&&hour<18;
    $('#top-clock').textContent=c.day?App.clock(t):Math.floor(t)+'초';
    $('#clock-period').textContent=status||(c.day?PB.Demand.period(c,t):'운행 중');
    $('#map-clock').dataset.daylight=light;$('#stage').dataset.daylight=light;
    $('#clock-orb').setAttribute('transform','translate('+(12+120*p)+' '+(32-92*p*(1-p))+')');
    $('#clock-sun').style.display=sun?'':'none';$('#clock-sun').removeAttribute('hidden');
    $('#clock-moon').style.display=sun?'none':'';
  };
  App.duration = function(t){return PB.Demand.duration(App.s?App.s.config:cfg,t);};
  // 0원 근처의 음수를 ‘0원’으로 반올림해 적자 판정과 달라 보이지 않게 한다(−1원 미만)
  App.won = function (n) { return PB.Narrative.won(n); };
  App.reducedMotion = function () {
    return App.motion || !!root.__pbReduceMotion || (root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
  };
  App.msPerMinute = function () { return root.__pbFast ? 5 : cfg.playback.msPerMinute; };

  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (k === 'class') e.className = attrs[k];
      else if (k.indexOf('on') === 0) e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    }
    if (text != null) e.textContent = text;
    return e;
  }
  App.el = el;

  // 짧은 알림(지도 아래쪽 알약, role=status·aria-live) — 빈 문장은 그리지 않는다(2026-11-01: 빈 검은 알약이 뜨던 문제).
  // priority 알림(예: 긴급 조정 완료)이 떠 있는 동안에는 일반 알림이 덮지 않는다. 같은 문장이 이미 떠 있으면 다시 띄우지 않는다
  var toastTimer = null, toastLockUntil = 0;
  App.toast = function (text, opts) {
    opts = opts || {};
    var msg = text == null ? '' : String(text).trim(), n = $('#minimal-toast');
    if (PB.Names) msg = PB.Names.text(msg); /* 남은 ‘N번 노선’·‘N호차’는 색 이름으로(2026-11-02) */
    if (!n) { n = el('div', { id: 'minimal-toast', 'class': 'minimal-toast', role: 'status', 'aria-live': 'polite' }); n.hidden = true; ($('#stage') || document.body).appendChild(n); }
    if (!msg) return false;
    // 좁은 화면(알림 줄 #map-strip이 있는 계획·운행)에서 단계 배너가 떠 있는 동안(자리 잡는 중 포함)은 일반 알림을 배너가 닫힌 뒤로 미룬다 — 줄이 두 칸으로 늘어 아래 조작부가 밀렸다 돌아오지 않게
    var sb = $('#map-banner'), strip = $('#map-strip'); if (!opts.priority && sb && strip && strip.getClientRects().length > 0 /* 휴대폰 계획 화면은 position:fixed라 offsetParent가 null */ && (root.innerWidth <= 700 || document.body.classList.contains('phone-l'))) { App._pendingToast = [msg, opts]; return true; }
    var now = Date.now();
    if (!opts.priority && now < toastLockUntil) return false;
    if (!n.hidden && n.textContent === msg) return true;
    if (opts.priority) toastLockUntil = now + (opts.ms || 2600);
    n.textContent = msg; n.hidden = false;
    if (PB.Arrival && PB.Arrival.placeToast) PB.Arrival.placeToast(); /* 2026-11-02 재검증 P1-5 ③: 알림이 이름표·정류장·얼굴·배너를 가리지 않는 자리로(좁은 화면은 지도 아래 알림 줄) */
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { n.hidden = true; n.textContent = ''; }, opts.ms || (opts.priority ? 2600 : 2000));
    return true;
  };

  /* ── 화면 ───────────────────────── */
  App.go = function (screen) {
    // 단계 전 화면(1단계 안내·성찰·「마을이 달라졌어요」)은 없앴다(2026-11-01) — 새 단계는 곧바로 지도 계획 화면. 예전 경로로 와도 계획으로
    if ((screen === 'reveal' || screen === 'reflect') && App.s) { S.beginPlan(App.s); delete App.s.transitionStep; screen = 'plan'; }
    document.body.classList.remove('result-map-open');
    document.body.setAttribute('data-screen', screen);
    App.render();
  };
  App.render = function () {
    document.querySelector('#stage').dataset.daylight='day';
    var screen = document.body.getAttribute('data-screen');
    if (screen === 'title') return;
    renderTopbar();
    var panel = $('#panel');
    panel.innerHTML = '';
    var fn = PB.UI && PB.UI[screen];
    App.onNodeClick = null;
    App.onLink = null; App.onRouteClick = null; App.onRouteDouble = null;
    var stageOpts = fn ? fn(App, panel) : null;
    // 단계 질문(stories.phaseEthics)은 그 단계 결과 화면 ‘생각해 보기’에 있다(2026-11-01)
    App.syncStage(stageOpts || {});
    if (PB.UI.syncInert) PB.UI.syncInert();
    if (PB.Hud) PB.Hud.render(App);
    if (PB.Arrival) PB.Arrival.render(App);
    // 화면이 바뀌면(운행 조작 묶음이 생기는 등) 지도 맞춤을 다시 — 정류장이 조작 버튼 밑에 깔리지 않게
    App.fitFrame(); if (App.view && App.view.refit) App.view.refit(); if (App.net) App.net.redraw();
    App.syncPanelToggle();
    renderTextRoutes();
    App.save();
    var h = panel.querySelector('h2');
    if (h && !App.keepFocus) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
    App.keepFocus = false;
  };

  // 지난 단계 결과 요약(작은 팝오버, 창 아님): 도착·수지·주요 인물 기준 충족. Esc·바깥 누르기로 닫힘
  App.peekPhase = function (h, anchor) {
    var old = $('#phase-peek'); if (old) { old.remove(); if (old.dataset.phase === String(h.phase)) return; }
    var m = h.metrics, rs = h.residents || {}, ids = Object.keys(rs).filter(function (id) { return rs[id]; }), ok = ids.filter(function (id) { return rs[id].satisfied; }).length;
    var p = el('div', { id: 'phase-peek', 'class': 'phase-peek', role: 'dialog', 'aria-label': h.phase + '단계 결과 요약', 'data-phase': h.phase, tabindex: '-1' });
    p.appendChild(el('b', null, h.phase + '단계 · ' + App.s.config.phases[h.phase - 1]));
    [['도착', m.arrived + ' / ' + m.N + '건'], ['단계 수지', App.won(m.costs.total)], ['주요 인물 기준 충족', ok + ' / ' + ids.length + '명']].forEach(function (r) { var q = el('p'); q.appendChild(el('span', null, r[0])); q.appendChild(el('strong', null, r[1])); p.appendChild(q); });
    // 그 단계 결과 화면에서 남긴 생각(옛 성찰 화면에서 쓴 답도 같은 자리, 2026-11-01)
    var mine = (App.s.reflections || {})[h.phase], pick = (App.s.choices || {})[h.phase];
    if (pick) { var q1 = el('p'); q1.appendChild(el('span', null, '고른 답')); q1.appendChild(el('strong', null, S.CHOICES[pick] || pick)); p.appendChild(q1); }
    if (mine) p.appendChild(el('p', { 'class': 'peek-note' }, '내 생각 · ' + mine));
    document.body.appendChild(p); var a = anchor.getBoundingClientRect(); p.style.left = Math.max(8, Math.min(innerWidth - p.offsetWidth - 8, a.left - 20)) + 'px'; p.style.top = (a.bottom + 8 + scrollY) + 'px'; p.focus();
    function close(e) { if (e.type === 'keydown' && e.key !== 'Escape') return; if (e.type === 'pointerdown' && p.contains(e.target)) return; p.remove(); document.removeEventListener('keydown', close, true); document.removeEventListener('pointerdown', close, true); if (e.type === 'keydown') { e.stopPropagation(); anchor.focus(); } }
    document.addEventListener('keydown', close, true); document.addEventListener('pointerdown', close, true);
  };
  // 지도 틀 크기(2026-10-27 후반 지도 정리): 네트워크(세팅 전체 정류장)가 틀의 가로·세로 모두 75% 이상 차지하도록
  // 틀 비율을 네트워크에 맞춘다 — 여유가 있으면 높이 = 너비 ÷ 비율, 높이가 모자라면 틀 너비를 줄여 가운데. 설계·운행 화면만(다른 화면은 CSS 그대로)
  /* P1-1(2026-11-02): 계획 중에는 지도 틀 크기를 고정 — 금액·토스트·안내·배너·AI 패널 때문에 지도가 손 밑에서 움직이지 않게.
   * 단계·창 크기·텍스트 편집 열기·화면 모드가 같으면 처음 맞춘 크기를 그대로 쓴다(처음 0.8초는 위쪽 줄이 자리 잡도록 다시 맞춤) */
  var frameLock = null;
  function frameKey() { var bc = document.body.classList; return document.body.dataset.screen === 'plan' && App.s ? [App.s.phase, root.innerWidth, root.innerHeight, App.viewH(), bc.contains('plan-text-open'), bc.contains('minimal-text'), bc.contains('phone-p') ? 'p' : bc.contains('phone-l') ? 'l' : '', App.view && App.view === App.view3d ? 1 : 0].join('|') : null; }
  /* 휴대폰 화면(2026-11-02 「모바일 화면 문제」): 스크롤 없이 지도 전체 + 조작부가 한 화면에.
   *  · 세로(폭 ≤ 700, 세로가 더 김) body.phone-p — 위에서부터 얇은 머리말·시간/수지 줄·인물 카드 2열·지도(남는 높이 전부)·노선 칩·되돌리기 줄·대기 버스 줄·아래 고정 행동 줄(safe-area)
   *  · 가로(높이 ≤ 500, 가로가 더 김) body.phone-l — 왼쪽 지도(화면 높이 꽉), 오른쪽 패널(머리말·시간/수지·인물 카드·노선 편집 전체)
   * 계획·운행 화면, 미니멀(기본) 화면에서만. 텍스트로 편집·지도·텍스트 보기가 열리면 예전 배치(스크롤). 긴급 조정 창은 세로면 예전 배치, 가로면 오른쪽 패널 자리에 겹침. 높이는 브라우저 바를 뺀 실제 보이는 높이(visualViewport) */
  App.viewH = function () { var vv = root.visualViewport; return Math.round(vv && Math.abs((vv.scale || 1) - 1) < 0.01 ? vv.height : root.innerHeight); };
  App.phoneMode = function () {
    var b = document.body, bc = b.classList, scr = b.dataset.screen;
    if (!App.s || (scr !== 'plan' && scr !== 'run') || !bc.contains('minimal-ui') || bc.contains('minimal-text') || bc.contains('plan-text-open')) return null;
    var w = root.innerWidth, h = App.viewH();
    if (w <= 700 && h >= w) return 'portrait'; /* 세로 긴급 조정 = 아래 시트(2026-11-05 P1-1, 지도 크기 그대로) */
    if (h <= 500 && w > h) return 'landscape';
    return null;
  };
  /* 지도 틀 = 화면 크기로만(2026-11-05 P1-1: 지도가 계획 843px·운행 990px·2단계 794px·긴급 조정 674px·엔딩 637px로 계속 바뀌었다).
   *  · rail(폭 960 이상): 지도 왼쪽, 오른쪽에 늘 비워 둔 고정 폭 칸(시각·수지·인물 칩 + 긴급 조정·AI 제안·운행 상황). 지도 아래 띠는 계획 = 노선 칩·대기 버스, 운행 = 상태 줄
   *  · sheet(폭 701~959): 위쪽에 시각·인물 칩, 패널은 아래 시트(지도 크기 그대로)
   *  · phone: 아래 fitPhone(세로는 같은 단계 안에서 계획·운행 높이가 같다 — 인물 칩 줄 수만큼 단계마다 달라질 수 있음)
   * 넓이·높이는 창 크기로만 계산하고 화면 상태·내용을 재지 않는다. 텍스트 모드·?minimal=0(패널이 옆에 있는 예전 배치)은 빼고 */
  var RAIL_MIN = 960, RAIL_TOP = 52, RAIL_PAD = 12, RAIL_BAND = 128, RAIL_GAP = 8;
  App.layoutKind = function () {
    var bc = document.body.classList; if (!App.s || !bc.contains('minimal-ui') || bc.contains('minimal-text') || bc.contains('plan-text-open')) return null;
    var w = root.innerWidth, h = App.viewH();
    if ((w <= 700 && h >= w) || (h <= 500 && w > h)) return 'phone';
    return w >= RAIL_MIN ? 'rail' : 'sheet';
  };
  function fixedFrame(k) {
    var w = root.innerWidth, h = App.viewH(), W, H;
    if (k === 'rail') { W = w - Math.round(Math.max(300, Math.min(360, w * 0.24))) - RAIL_PAD * 3 - 16; H = Math.max(300, Math.min(Math.round(W * 1.15), h - RAIL_TOP - RAIL_PAD * 2 - RAIL_BAND - RAIL_GAP)); return { w: W, h: H }; }
    if (k === 'sheet') { W = w - 32; H = Math.max(280, Math.min(Math.round(W / 1.1), h - 56 - 72 - 100 - 188 - 80 - 36)); return { w: W, h: H }; }
    return null;
  }
  function applyPhone() {
    var m = App.phoneMode(), bc = document.body.classList, was = (bc.contains('phone-p') ? 'portrait' : bc.contains('phone-l') ? 'landscape' : null), wasK = bc.contains('rail') ? 'rail' : bc.contains('sheet') ? 'sheet' : null;
    var scr = document.body.dataset.screen, k = scr === 'plan' || scr === 'run' ? App.layoutKind() : null;
    bc.toggle('phone-p', m === 'portrait'); bc.toggle('phone-l', m === 'landscape'); bc.toggle('rail', k === 'rail'); bc.toggle('sheet', k === 'sheet');
    document.documentElement.style.setProperty('--app-h', App.viewH() + 'px');
    return m !== was || (k === 'rail' || k === 'sheet' ? k : null) !== wasK;
  }
  // 화면 모드가 바뀌었을 수 있을 때(텍스트 모드·긴급 조정 창·회전) — 바뀌었으면 지도 틀을 다시 맞춘다
  App.syncLayout = function () { if (applyPhone() && App.s) { App.fitFrame(); if (App.view && App.view.refit) App.view.refit(); if (App.net) App.net.redraw(); } };
  var phoneFrame = null; // 세로 휴대폰: 이번 단계 계획 화면에서 잰 지도 높이 — 운행·결과도 같은 높이(P1-1)
  function fitPhone(st, m, a) {
    var col = st.parentNode, H, W;
    if (m === 'portrait') {
      var pk = [App.s.phase, root.innerWidth, App.viewH()].join('|'), planning = document.body.dataset.screen === 'plan';
      if (!planning && phoneFrame && phoneFrame.key === pk) { st.style.width = ''; st.style.maxWidth = ''; st.style.height = phoneFrame.h + 'px'; return; }
      // 지도 높이 = 보이는 높이 − (지도 말고 나머지 줄 높이). 나머지 = 칸 아래끝(문서 좌표) − 지금 지도 높이
      st.style.height = '160px'; st.style.width = ''; st.style.maxWidth = '';
      var bottom = col.getBoundingClientRect().bottom + root.scrollY + parseFloat(getComputedStyle(document.body).paddingBottom || 0);
      H = Math.max(160, Math.floor(App.viewH() - (bottom - 160)));
      if (!planning) H = Math.max(160, H - 114); /* 운행으로 바로 들어옴(새로고침 이어보기): 계획 조작부 몫 212 − 알림 줄 52 − 운행 조작 줄 46 */
      // 청원·정책을 고르는 단계부터는 조작부가 한 화면을 넘는다. 지도를 160px로
      // 압축하면 뒤에 추가된 정류장이 이름표에 가려지므로 아래 조작부까지 스크롤한다.
      if (App.s.phase >= 3) H = Math.max(H, Math.min(400, Math.round(col.clientWidth * 0.86)));
      st.style.height = H + 'px'; if (planning) phoneFrame = { key: pk, h: H }; return;
    }
    // 가로: 높이 = 보이는 높이 − 위아래 여백, 폭 = 지도 비율대로(오른쪽 패널 최소 340px, 지도 최소 화면 42%)
    var cs = getComputedStyle(st), vw = root.innerWidth, pad = 8;
    H = Math.max(200, App.viewH() - pad * 2);
    var P = Math.min(80, Math.max(40, H * 0.1)), ideal = a ? (H - 2 * P - 24) * a + 2 * P + 40 : H * 1.2;
    W = Math.round(Math.max(vw * 0.42, Math.min(ideal, vw - 340 - pad * 3)));
    st.style.height = H + 'px'; st.style.width = W + 'px'; st.style.maxWidth = W + 'px'; document.documentElement.style.setProperty('--map-w', W + 'px');
  }
  /* 2026-11-02 재검증 P1-5 ②④: 계획 화면 지도 틀이 이번 단계 크기로 굳었는가(fitFrame 잠금 0.8초가 지남). 단계 도착 직후에는 위아래 줄이 그려지며 틀이
   * 1240×470 → 509×396 → 475×371처럼 몇 번 바뀌어 이름표·배너가 크기마다 다시 놓였다 — 지도 네트워크층은 굳은 뒤에 한 번 배치한다. 계획 화면이 아니면 늘 true */
  App.frameReady = function () { var key = frameKey(), k = App.layoutKind(); if (k === 'rail' || k === 'sheet') return true; return !key || !App.view || !App.view.contentAspect || !App.view.contentAspect() || !!(frameLock && frameLock.key === key && Date.now() - frameLock.at > 800); };
  App.fitFrame = function () {
    var st = $('#stage'), screen = document.body.dataset.screen; if (!st) return;
    applyPhone();
    /* 창 크기로만 정하는 틀(P1-1): 계획·운행·결과 지도·엔딩이 같은 크기 */
    var fixed = fixedFrame(App.layoutKind());
    if (fixed) { st.style.width = fixed.w + 'px'; st.style.maxWidth = fixed.w + 'px'; st.style.height = fixed.h + 'px'; document.documentElement.style.setProperty('--map-w', fixed.w + 'px'); frameLock = null; return; }
    if (phoneFrame && screen !== 'plan' && screen !== 'run' && App.layoutKind() === 'phone' && phoneFrame.key === [App.s.phase, root.innerWidth, App.viewH()].join('|')) { st.style.height = phoneFrame.h + 'px'; st.style.width = ''; st.style.maxWidth = ''; return; }
    var lockKey = frameKey();
    if (lockKey && frameLock && frameLock.key === lockKey && Date.now() - frameLock.at > 800 && !App.phoneMode()) { st.style.height = frameLock.h; st.style.maxWidth = frameLock.w; st.style.width = frameLock.ww || ''; return; }
    st.style.height = ''; st.style.maxWidth = ''; st.style.width = '';
    var a = App.view && App.view.contentAspect && App.view.contentAspect(), phone = App.phoneMode();
    if (phone && (screen === 'plan' || screen === 'run')) { fitPhone(st, phone, a); if (lockKey) frameLock = { key: lockKey, h: st.style.height, w: st.style.maxWidth, ww: st.style.width, at: frameLock && frameLock.key === lockKey ? frameLock.at : Date.now() }; else frameLock = null; return; }
    if (!a || (screen !== 'plan' && screen !== 'run')) return;
    var col = st.parentNode, cs = getComputedStyle(col), W = col.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), availH = st.offsetHeight;
    // 계획 화면(넓은 화면): 지도·노선 버튼·대기 버스·출발 버튼이 스크롤 없이 한 화면에 들어오도록, 지도 높이 = 창 높이 − 지도 위쪽 − 아래 조작부(2026-11-01:
    // 1440×900에서 출발 버튼이 약 34px 잘렸다 — CSS 고정 계산(100dvh − 330px)이 위쪽 금액 줄·조작부 실제 높이를 몰랐다). 좁은 화면은 위아래로 스크롤하는 배치라 CSS 그대로
    var bar = screen === 'plan' && root.innerWidth > 850 ? $('#plan-toolbar') : null;
    if (bar && bar.offsetHeight) {
      var sr = st.getBoundingClientRect(), below = bar.getBoundingClientRect().bottom - sr.bottom + parseFloat(cs.paddingBottom || 0) + 4;
      availH = Math.max(300, Math.floor(root.innerHeight - (sr.top + root.scrollY) - below));
    }
    var P = Math.min(80, Math.max(54, Math.min(W, availH) * 0.1)), need = (W - 2 * P) / a + 2 * P + 24, H, Wst = W;
    if (need <= availH) H = Math.max(200, need);
    else { H = availH; Wst = Math.min(W, (H - 2 * P - 24) * a + 2 * P + 40); }
    st.style.height = Math.round(H) + 'px'; st.style.maxWidth = Math.round(Wst) + 'px';
    if (lockKey) frameLock = { key: lockKey, h: st.style.height, w: st.style.maxWidth, at: frameLock && frameLock.key === lockKey ? frameLock.at : Date.now() }; else frameLock = null;
  };
  // 오른쪽 패널 접기(운행·결과 지도 화면): 접으면 지도가 전체 폭. 기억은 이 브라우저에만(실패해도 그냥 펼침)
  var PANEL_KEY = 'ethicity.publicness.panelCollapsed';
  App.setPanelCollapsed = function (v) { document.body.classList.toggle('panel-collapsed', !!v); try { localStorage.setItem(PANEL_KEY, v ? '1' : '0'); } catch (e) { /* 이번 창에서만 */ } App.syncPanelToggle(); root.requestAnimationFrame(function () { App.fitFrame(); if (App.view && App.view.refit) App.view.refit(); if (App.net) App.net.redraw(); }); };
  /* P0-1(2026-11-02): 미니멀(기본) 화면의 운행은 패널이 늘 숨어 있어 ‘패널 접기/펼치기’가 헛돌았다 → 그 화면에서는 버튼이
   * 패널을 지도 위 서랍(넓은 화면 오른쪽, ≤700px는 아래 시트)으로 연다. 지도 칸 크기는 그대로(겹쳐 덮음). 긴급 조정 창이 떠 있으면 패널이 이미 보이므로 버튼을 숨긴다 */
  function drawerMode() { var b = document.body.classList; return b.contains('minimal-ui') && !b.contains('minimal-text') && document.body.dataset.screen === 'run'; }
  App.togglePanel = function () {
    if (drawerMode()) {
      var tb = $('#topbar'), open = !document.body.classList.contains('run-drawer');
      if (tb) document.body.style.setProperty('--drawer-top', Math.max(8, Math.round(tb.getBoundingClientRect().bottom) + 8) + 'px');
      document.body.classList.toggle('run-drawer', open); App.syncPanelToggle(); return;
    }
    App.setPanelCollapsed(!document.body.classList.contains('panel-collapsed'));
  };
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && document.body.classList.contains('run-drawer') && !document.querySelector('dialog[open]:not(#emergency-dialog)')) { document.body.classList.remove('run-drawer'); App.syncPanelToggle(); } });
  App.syncPanelToggle = function () {
    var b = $('#btn-panel-toggle'), screen = document.body.dataset.screen, can = screen === 'run';
    if (!b) return; b.hidden = !can; if (!can) { document.body.classList.remove('panel-collapsed', 'run-drawer'); return; }
    if (drawerMode()) {
      var em = document.body.classList.contains('minimal-emergency'), open = document.body.classList.contains('run-drawer');
      b.hidden = em; b.textContent = open ? '운행 상황 닫기' : '운행 상황 보기'; b.setAttribute('aria-expanded', String(open && !em)); b.setAttribute('aria-controls', 'panel');
      return;
    }
    document.body.classList.remove('run-drawer');
    var stored = false; try { stored = localStorage.getItem(PANEL_KEY) === '1'; } catch (e) { /* 펼침 */ }
    if (!document.body.dataset.panelInit) { document.body.dataset.panelInit = '1'; document.body.classList.toggle('panel-collapsed', stored); }
    var c = document.body.classList.contains('panel-collapsed'); b.textContent = c ? '패널 펼치기' : '패널 접기'; b.setAttribute('aria-expanded', String(!c)); b.setAttribute('aria-controls', 'panel');
  };
  function renderTopbar() {
    var s = App.s, cfg=s.config, ol = $('#top-phase');
    // 단계 표시: ‘3/5 · 변화기’ 글자 + 진행 점(2026-10-27 시각 위계). 지난 단계 점을 누르면 그 단계 결과 요약
    ol.innerHTML = '';
    var label = $('#top-phase-label'); if (!label) { label = el('span', { id: 'top-phase-label', 'class': 'phase-label' }); ol.parentNode.insertBefore(label, ol); }
    label.textContent = s.stage === 'ending' ? '학기 끝 · ' + cfg.phases.length + '단계' : s.phase + '/' + cfg.phases.length + ' · ' + cfg.phases[s.phase - 1];
    cfg.phases.forEach(function (name, i) {
      var done = i + 1 < s.phase || s.stage === 'ending' || (i + 1 === s.phase && (s.stage === 'result')), h = s.history.filter(function (x) { return x.phase === i + 1; })[0];
      var li = el('li', { 'class': (i + 1 < s.phase || s.stage === 'ending' ? 'done' : i + 1 === s.phase ? 'now' : '') });
      if (h) { var b = el('button', { type: 'button', 'class': 'phase-dot', 'aria-label': (i + 1) + '단계 ' + name + ' 결과 보기', title: (i + 1) + '단계 ' + name, onclick: function (e) { e.stopPropagation(); App.peekPhase(h, b); } }); li.appendChild(b); }
      else li.appendChild(el('span', { 'class': 'phase-dot', title: (i + 1) + '단계 ' + name, 'aria-label': (i + 1) + '단계 ' + name }));
      if (i + 1 === s.phase && s.stage !== 'ending') li.setAttribute('aria-current', 'step');
      ol.appendChild(li);
    });
    var bal = s.history.reduce(function (a, h) { return a + h.metrics.costs.total; }, 0);
    $('#top-balance').textContent = '누적 잔액 ' + App.won(bal);
    // 랜덤(도전) 모드: 누적 잔액이 마이너스로 단계를 마친 횟수(연속)를 경고로 보여 준다 — 0이면 숨김
    var fin = S.financeStatus(s), def = $('#top-deficit');
    def.hidden = fin.rule !== 'balance-streak' || !fin.negStreak;
    def.textContent = '잔액 마이너스 ' + fin.negStreak + '/' + fin.limit + '회 연속';
    def.classList.toggle('warn', fin.negStreak >= fin.limit - 1);
    if (s.stage !== 'run') App.updateClock(s.stage==='result'||s.stage==='ending'?s.config.bus.window:0,s.stage==='ending'?'학기 끝':s.stage==='result'?'운행 끝':'계획 중');
  }

  /* ── 무대 ───────────────────────── */
  App.stageRoutes = function () {
    var s = App.s, used = {};
    s.draft.buses.forEach(function (b) { if (b.routeNum != null) used[b.routeNum] = true; });
    var g = S.graph(s);
    return s.draft.routes.filter(function (r) { return r.nodes.length >= 2 && r.nodes.every(function (n) { return g.has(n); }); }).map(function (r) {
      var st = routeStyle(r.num);
      return { num: r.num, route: r, color: st.color, buses: s.draft.buses.filter(function (b) { return b.routeNum === r.num; }).length };
    });
  };
  App.syncStage = function (opts) {
    opts = opts || {};
    var s = App.s, g = S.graph(s), v = App.view;
    if (!v) return;
    var nodes = g.nodes.map(function (id) { return s.config.nodes.filter(function (n) { return n.id === id; })[0]; });
    var roads = [];
    var key = s.phase + ':' + nodes.length;
    if (App._sceneKey !== key) {
      // 강: config.river(기본 세팅만). 건너는 구간은 Graph가 거리 × factor로 계산한다
      var river = [], R = s.config.river;
      if(R)for(var y=-30;y<=30;y+=.15)river.push({x:R.x+R.amp*Math.sin(y*R.freq),y:y});
      var frame = s.config.nodes.filter(function (n) { return n.id !== 'N' || g.has('N'); });
      v.setScene({ nodes: nodes, frame: frame, roads: roads, phase: s.phase, river: river, load: PB.Demand.stopLoad(s.config, s.phase, s.seed), boundary: nodes.some(function(n){return n.id==='N';}) ? {x:Math.sign(nodes.filter(function(n){return n.id==='N';})[0].x)*6.4} : null }); App._sceneKey = key;
    }
    // 붐비는 정류장의 장식용 대기 인물은 계획 전·계획 중에만. 운행·결과에서는 실제 대기 인원만 보인다
    if (v.setCrowd) v.setCrowd(s.stage === 'reveal' || s.stage === 'plan');
    var routes = s.stage === 'run' || s.stage === 'result'
      ? (s.current ? s.current.plan.buses : []).filter(function (b) { return b.route; }).map(function (b) {
        var num = App.numForPlanRoute(b.route), st = routeStyle(num);
        return { num: num, route: App.dayRoute(b.route), color: st.color, buses: s.current.plan.buses.filter(function (x) { return x.route && App.numForPlanRoute(x.route) === num; }).length };
      }).filter(function (r, i, arr) { return arr.findIndex(function (x) { return x.num === r.num; }) === i; })
      : App.stageRoutes();
    if(s.stage==='run')(s.emergencyLog||[]).concat((s.midChanges||[]).filter(function(c){return c.kind==='move';})).filter(function(a){return a.phase===s.phase&&a.route;}).forEach(function(a){if(!routes.some(function(r){return r.num===a.routeNum;}))routes.push({num:a.routeNum,route:a.route,color:routeStyle(a.routeNum).color});});
    /* AI 제안 미리보기(2026-11-18 플레이테스트 P0-1): 예전에는 내 노선(실선) 위에 제안 노선(점선)을 겹쳐 그려, 제안에서 빠지는 구간이 실선으로 남아 보였다.
     * 이제 지도에는 제안 계획의 노선만 보통 노선처럼 진하게(적용과 같은 함수 previewRec — 버스 없는 노선은 빠짐). 내 계획에서 빠지는 구간·더는 서지 않는 정류장은
     * 네트워크층이 회색 점선 + ‘빠짐’, 경고색 테두리로(drop). ‘내 노선 보기’로 돌아오면 opts.preview가 없어 원래대로 */
    var drop=null;
    if(opts.preview){
      var previewState=S.previewRec(s,{plan:opts.preview});
      drop=S.previewDiff(s,previewState);
      routes=previewState.draft.routes.filter(function(r){return r.nodes.length>=2&&r.nodes.every(function(n){return g.has(n);});}).map(function(r){var style=routeStyle(r.num);return{num:r.num,route:r,color:style.color,preview:true,ai:true,buses:previewState.draft.buses.filter(function(b){return b.routeNum===r.num;}).length};});
    }
    // 선택한 노선은 굵게·빛으로 강조(다른 노선을 흐리게 하지 않는다)
    else if(s.stage==='plan'&&opts.activeRoute!=null)routes.forEach(function(r){r.active=r.num===opts.activeRoute;});
    if (s.config.challengeApplied) routes.forEach(function (r) { r.kind = r.num === 5 ? 'express' : r.num === 6 ? 'regional' : null; });
    // 인물 얼굴 자리는 계획·운행 화면(2026-11-01: 운행 중에도 얼굴이 지도에서 사라지지 않게). 결과·엔딩에선 비움
    if (App.net) App.net.setFaces(s.stage === 'plan' || s.stage === 'run' ? PB.Demand.residents(s.config, s.phase).map(function (rd) { return { id: rd.id, node: rd.o, size: 40 }; }) : []);
    if (App.net) App.net.setOptions({ showWait: s.stage === 'run' || s.stage === 'result', profit: PB.UI && PB.UI.fairness ? PB.UI.fairness.profitMap(s) : null, drop: drop });
    v.setRoutes(routes);
    // A view refresh can happen while paused, when the playback tick does not run.
    // Restore physical transfer roads here as well as during active playback.
    if (v.setDrivingSegments) v.setDrivingSegments(s.current && (s.stage === 'run' || s.stage === 'result')
      ? s.current.result.timelines.reduce(function (out, tl) { return out.concat(tl.segments.filter(function (seg) { return seg.deadhead; })); }, []) : []);
    document.querySelector('#stage').classList.toggle('previewing',!!opts.preview);
    // 지도 왼쪽 위 안내는 노선이 하나라도 생기면 숨긴다(2026-11-01: 텍스트 모드에서 기차역 이름표와 겹쳤다)
    document.querySelector('#stage').dataset.caption=opts.preview?'AI 제안 미리보기 · 적용 전':s.draft.routes.some(function(r){return r.nodes.length>=2;})?'':'정류장을 연결해 나만의 노선을 만드세요';
    v.setSelectable(opts.selectable || []);
    v.setSelected(opts.selected || []);
    if (!opts.keepBuses) {
      // 줄 세우는 순서는 번호가 아니라 목록 순서(임차 21호차가 화면 밖으로 밀려나지 않게)
      v.setBuses(s.draft.buses.map(function (b, i) {
        var r=b.routeNum!=null?S.routeByNum(s,b.routeNum):null;
        var a = nodeXY(r&&r.nodes.length?r.nodes[0]:cfg.bus.depot);
        return { id: b.id, x: a.x, y: a.y, dx: -30, dy: -24 - i * 21, riders:0,color: b.routeNum != null ? routeStyle(b.routeNum).color : '#6B7280', express: s.config.challengeApplied && b.id === 7, regional: s.config.challengeApplied && b.id === 9 };
      }));
      v.setWaiting({});
    }
  };
  function nodeXY(id) { var n = (App.s ? App.s.config : cfg).nodes.filter(function (x) { return x.id === id; })[0]; return { x: n.x, y: n.y }; }
  App.nodeXY = nodeXY;
  /* 운행 중 노선 고치기(2026-11-09): 이번 단계에 정류장을 더하거나 뺀 노선은 운행·결과 화면 지도에 바뀐 모양으로(버스 옮기기는 모양이 그대로라 해당 없음) */
  function sameRoute(a, b) { return !!a && !!b && a.nodes.join('|') === b.nodes.join('|') && a.stops.join('|') === b.stops.join('|'); }
  App.dayChange = function () { var s = App.s; if (!s || (s.stage !== 'run' && s.stage !== 'result')) return null; return (s.midChanges || []).filter(function (c) { return c.phase === s.phase && c.kind !== 'move'; })[0] || null; };
  App.dayRoute = function (route) { var c = App.dayChange(); return c && sameRoute(route, c.from) ? c.route : route; };
  // 운행 중·결과 화면의 노선 번호는 초안의 같은 노선 번호를 따른다(고친 모양이면 고친 노선 번호)
  App.numForPlanRoute = function (route) {
    var day = App.dayChange(); if (day && sameRoute(route, day.route)) return day.routeNum;
    var hit = App.s.draft.routes.filter(function (r) { return r.nodes.join('|')===route.nodes.join('|')&&r.stops.join('|')===route.stops.join('|'); })[0];
    return hit ? hit.num : 99;
  };

  function onNode(id) { if (App.onNodeClick) App.onNodeClick(id); }

  // 3D 마을 ↔ 지도(SVG) 전환. 운행 중이면 재생이 다음 틱에 버스·대기를 다시 그린다
  App.toggleView = function () {
    if (!App.view3d) return;
    var to3d = App.view !== App.view3d;
    App.view = to3d ? App.view3d : App.map2d;
    App.view3d.show(to3d); App.map2d.show(!to3d);
    App.view.setReducedMotion(App.reducedMotion());
    $('#btn-view-toggle').textContent = to3d ? '지도·텍스트 보기' : '3D 마을 보기';
    App._sceneKey = null;
    if (App.s && App.s.stage === 'run') App.syncStage({ keepBuses: true }); else if (App.s) { App.keepFocus = true; App.render(); }
  };

  /* ── 글로 보는 노선·버스 ───────────── */
  App.describeRoute = function (r) {
    return r.nodes.map(function (id, i) { return App.nodeName(id) + '(' + id + ') ' + (r.stops[i] ? '정차' : '통과'); }).join(' → ');
  };
  function renderTextRoutes() {
    var s = App.s, box = $('#text-routes-body'), g = S.graph(s);
    box.innerHTML = '';
    var ul = el('ul', { 'class': 'plain' });
    S.routesInOrder(s).forEach(function (r) {
      var st = routeStyle(r.num), buses = s.draft.buses.filter(function (b) { return b.routeNum === r.num; });
      var ok = PB.Graph.validateRoute(g, r).length === 0;
      var li = el('li', null, PB.Names.route(r.num) + ': ' + App.describeRoute(r) +
        (ok ? ' · 한 바퀴 ' + App.duration(S.routeCycle(s, r.num)) + (buses.length ? ' · 간격 약 ' + App.duration(S.routeHeadway(s, r.num)) : '') : ' · 아직 완성되지 않음') +
        ' · ' + (buses.length ? '버스 ' + buses.length + '대' : '배정된 버스 없음'));
      ul.appendChild(li);
    });
    var idle = s.draft.buses.filter(function (b) { return b.routeNum == null; });
    if (idle.length) ul.appendChild(el('li', null, '대기 버스 ' + idle.length + '대: 미배정 — 기차역에 주차(보유비는 들어요)'));
    box.appendChild(ul);
  }

  /* ── 새 단계에서 바뀐 것(지도 배너·텍스트 모드 안내가 같은 사실을 쓴다, 2026-11-01) ───────────────── */
  // 예전 「이번 단계에서 달라진 것」 표의 설명(새 정류장마다 누가 오가는지)은 텍스트 모드 단계 안내(#stage-brief)에 남는다
  var NEW_PLACE = { H: '경기·운동하러 오가는 사람들', I: '새 주거지 · 기차역·병원으로 오가는 주민', J: '기차역·시장을 오가는 이동과 운동장 왕복', K: '외곽 마을·밀집 주거지에서 낮 방문',
    L: '가족 3팀(12명)이 함께 방문하고 귀가', M: '낮 방문 60명 · 저녁 귀가 60명', N: '아침 출발 36명 · 저녁 귀가 36명' };
  App.NEW_PLACE = NEW_PLACE;
  function signed(n) { return n > 0 ? '+' + n : String(n); }
  App.signed = signed;
  // 이번 단계에 새로 생긴 것: 정류장·인물·버스·노선 칸(지난 단계 대비). 1단계는 처음 주어진 버스·노선
  App.phaseChanges = function (s) {
    var cfg = s.config, p = s.phase, prog = cfg.progression, limit = S.routeLimit(s);
    var out = { phase: p, name: cfg.phases[p - 1], places: [], people: [], buses: 0, routes: 0, newBusIds: [], newRouteNums: [], owned: s.owned, limit: limit, express: null, demand: PB.Demand.requestPlan(cfg, p, s.seed).planned, demandDiff: 0 };
    if (p === 1) return out;
    out.demandDiff = out.demand - PB.Demand.requestPlan(cfg, p - 1, s.seed).planned;
    out.places = cfg.nodes.filter(function (n) { return n.fromPhase === p; });
    out.people = cfg.residents.filter(function (r) { return r.fromPhase === p; });
    out.buses = prog ? s.owned - prog.buses[p - 2] : 0;
    out.routes = prog ? limit - prog.routes[p - 2] : 0;
    out.newBusIds = s.draft.buses.filter(function (b) { return b.id > s.owned - out.buses && !b.leased; }).map(function (b) { return b.id; });
    out.newRouteNums = out.routes > 0 ? s.draft.routes.map(function (r) { return r.num; }).filter(function (n) { return n > prog.routes[p - 2]; }) : [];
    if (cfg.challengeApplied && p === 6) out.express = '직행 노선 신설 · 직행 버스 전용(정원 18명 · 1.5배 · 정류장 3곳까지)';
    if (cfg.challengeApplied && p === 8) out.express = '광역 노선 신설 · 광역 버스 전용(정원 24명 · 마을 한 곳과 대도시)';
    return out;
  };
  /* 지도 배너 한 줄(2026-11-05 P1-3: 모든 단계 같은 형식 — 새 정류장 · 새 인물 · 버스 증감과 보유비 · 노선 증감 · 이동 요청 변화. 바뀌지 않은 버스·노선도 ‘그대로’로 적는다)
   * ‘2단계 · 적응기 · 종합운동장이 생겼어요 · 버스 +1 (보유비 단계당 20,000원) · 노선 +1 · 이동 요청 +29건’ */
  function cfg0(s) { return s.config; }
  App.changeLine = function (s) {
    var c = App.phaseChanges(s), parts = [c.phase + '단계 · ' + c.name];
    if (c.phase === 1) parts.push('버스 ' + c.owned + '대 · 노선 최대 ' + c.limit + '개 · 오늘 이동 요청 ' + c.demand + '건');
    c.places.forEach(function (n) { parts.push(PB.Narrative.josa(n.name, '이가') + ' 생겼어요'); });
    if (c.people.length) parts.push(c.people.map(function (r) { return r.name; }).join('·') + ' 등장');
    if (c.phase > 1) {
      parts.push(c.buses ? '버스 ' + signed(c.buses) + ' (보유비 ' + (c.buses > 1 ? '1대당 ' : '') + '단계당 ' + PB.Narrative.won(cfg0(s).finance.holding) + ')' : '버스 그대로'); /* P1-4: 새 버스는 선물이 아니라 보유비가 든다 */
      parts.push(c.routes ? '노선 ' + signed(c.routes) : '노선 그대로');
      parts.push(c.demandDiff ? '이동 요청 ' + signed(c.demandDiff) + '건' : '이동 요청 그대로');
    }
    if (c.express) parts.push(c.express.split(' · ')[0]);
    return parts.join(' · ');
  };

  // 안내용 이동 요청: 예정 이동 + 목적지에 도착하면 생기는 다음 이동(주요 인물·가족). 예상·결과와 같은 이름을 쓴다
  function requestText(c, phase, seed) {
    var q = PB.Demand.requestPlan(c, phase, seed);
    return '예정 ' + q.planned + '건' + (q.followUps ? ' + 도착하면 생기는 다음 이동 최대 ' + q.followUps + '건' : '');
  }
  App.requestText = requestText;
  // 실제 AI 사례 카드(stories.learning) — 2026-11-01부터 그 단계 결과 화면 ‘생각해 보기’ 안에서 읽는다(사례 문구·출처는 그대로)
  function learning(panel, phase) {
    var item = PB.stories.learning[phase - 1]; if (!item) return null;
    var sec = el('section', { id: 'learning', 'class': 'learning', 'aria-labelledby': 'learning-title', 'data-phase': phase });
    sec.appendChild(el('p', { 'class': 'eyebrow' }, '실제 AI 사례'));
    sec.appendChild(el('h4', { id: 'learning-title' }, item.title));
    if (item.subtitle) sec.appendChild(el('p', { 'class': 'note learning-subtitle' }, item.subtitle));
    sec.appendChild(el('p', { 'class': 'learning-case' }, item.text));
    var q = el('p', { 'class': 'learning-question' }); q.appendChild(el('b', null, '생각 질문 · ')); q.appendChild(document.createTextNode(item.question)); sec.appendChild(q);
    [{ label: item.source, url: item.url }].concat(item.extraSources || []).forEach(function (src) { sec.appendChild(el('a', { href: src.url, target: '_blank', rel: 'noopener noreferrer', 'class': 'learning-source' }, '출처: ' + src.label + ' (새 탭)')); });
    panel.appendChild(sec);
    return sec;
  }

  App.renderLearning=learning;

  /* ── 첫 노선 안내 = 지도 위 코치 말풍선 + 손가락(2026-11-01: 모달 대신, PB.Arrival). 1단계 계획에 처음 들어올 때 저절로, 도움말에서 다시 보기 ── */
  App.showTutorial = function () {
    var s = App.s; if (!s) return;
    App.coachReplay = true; App.keepFocus = true;
    if (document.body.dataset.screen === 'plan') App.render();
  };

  /* ── 시작 ───────────────────────── */
  // 캐릭터 소개 뒤 바로 단계 안내(‘생각해 보기’ 포함). 별도 Stage 카드·교육 창은 두지 않는다
  // 모드별 재정 규칙(안내·결과·종료 화면이 같은 문장을 쓴다)
  App.financeRuleText = function (s) {
    return S.financeRule(s) === 'balance-streak'
      ? '단계가 끝날 때마다 회차 수지를 정산해 누적 잔액에 더해요. 한 단계 적자는 경고일 뿐, 모아 둔 잔액으로 적자 노선을 유지할 수 있어요. 누적 잔액이 0원 미만인 채로 ' + S.NEGATIVE_LIMIT + '회 연속 단계를 마치면 운영 계약이 종료돼요. 마지막 단계가 끝난 뒤 누적 잔액이 0원 미만이어도 파산으로 끝나요.' /* 2026-11-14 검토 3번: 랜덤 모드도 학기 말 잔액을 본다(Session.finalCause) */
      : '중간에 돈이 모자라도 운행은 계속돼요. 마지막 단계가 끝난 뒤 누적 잔액이 0원 미만이면 파산으로 끝나요.';
  };
  // 다시 하기: 기본은 같은 시나리오, 랜덤은 같은 조건(같은 세팅 번호 → 같은 지도·수요·사건) 또는 새 랜덤 게임. 진행 상태는 모두 새로 만든다
  function canRestart() {
    if (!root.GameCertificate || root.GameCertificate.current()) return true;
    App.toast('다른 탭에서 새 게임을 시작했어요. 새로고침한 뒤 이어서 진행해 주세요.');
    return false;
  }
  App.retry = function (kind) {
    if (!canRestart()) return;
    var s = App.s, opt = kind === 'new' ? { mode: 'random' } : s.mode === 'default' ? { mode: 'default' } : { mode: s.mode, seed: s.seed };
    var certificateReset = PB.Storage.clearSave();
    if (root.GameCertificate) { if (certificateReset) root.GameCertificate.begin(); else root.GameCertificate.block(); }
    App.s = S.create(cfg, opt);
    App._sceneKey = null; App._resultFor = null;
    App.enterPlan();
  };
  App.startGame = function () {
    if (!canRestart()) return;
    var chosen = document.querySelector('input[name=setting]:checked');
    var opt = App.seedParam.mode === 'fixed' ? { mode: 'fixed', seed: App.seedParam.seed } : { mode: chosen ? chosen.value : 'default' };
    var certificateReset = PB.Storage.clearSave(null, { keepDiag: !!App._keepDiag });
    if (root.GameCertificate) { if (certificateReset) root.GameCertificate.begin(); else root.GameCertificate.block(); }
    App._keepDiag = false; /* 깨진 저장본에서 새 게임: 방금 남긴 진단(버전·오류 분류)만 두고 */
    App.s = S.create(cfg, opt);
    App._sceneKey = null;
    App.enterPlan();
  };
  // 새 단계 시작: 곧바로 지도 계획 화면. 이번 단계에서 바뀐 것은 지도 배너·새 정류장 고리·대기 버스 반짝임으로(PB.Arrival)
  App.enterPlan = function () {
    var s = App.s; S.beginPlan(s); delete s.transitionStep;
    App.arrival = { phase: s.phase, at: Date.now(), changes: App.phaseChanges(s), line: App.changeLine(s), done: false };
    App.go('plan');
  };

  /* ── 효과음(기본 켜짐, 파일 없이 합성). 끈 상태는 이 브라우저에 기억 ─── */
  var audio = null;
  function audioCtx() { if (!audio) { var C = root.AudioContext || root.webkitAudioContext; if (!C) return null; audio = new C(); } return audio; }
  /* 휴대폰 효과음 잠김(2026-11-02, 사용자 ‘효과음이 안 난다’): 휴대폰 브라우저는 사용자 입력 안에서 만들거나 resume한 AudioContext만 소리를 낸다.
   * 운행 중 차임은 입력 밖에서 처음 불려 ‘suspended’로 남았었다 → 첫 pointerdown/keydown/touchend에서 만들고 resume + 무음 한 번 재생(iOS).
   * iOS 무음 스위치에도 들리게 navigator.audioSession.type = 'playback'(지원할 때만). 돌아가기 시작하면 듣기를 멈춘다 */
  function unlockAudio() {
    try { if (root.navigator && root.navigator.audioSession && root.navigator.audioSession.type !== 'playback') root.navigator.audioSession.type = 'playback'; } catch (e) { /* 지원 안 함 */ }
    var a; try { a = audioCtx(); } catch (e) { a = null; } if (!a) return;
    try { if (a.state === 'suspended' && a.resume) a.resume(); } catch (e) { /* 다음 입력에서 다시 */ }
    try { var b = a.createBuffer(1, 1, 22050), src = a.createBufferSource(); src.buffer = b; src.connect(a.destination); src.start(0); } catch (e) { /* 무음 재생 없이 */ }
    if (a.state === 'running') UNLOCK.forEach(function (ev) { document.removeEventListener(ev, unlockAudio, true); });
  }
  var UNLOCK = ['pointerdown', 'keydown', 'touchend'];
  UNLOCK.forEach(function (ev) { document.addEventListener(ev, unlockAudio, true); });
  function tone(f, start, len, peak, type) {
    audioCtx(); if (!audio) return;
    if (audio.state === 'suspended') audio.resume();
    var o = audio.createOscillator(), gn = audio.createGain(), t = audio.currentTime + start;
    o.frequency.value = f; o.type = type || 'sine';
    gn.gain.setValueAtTime(0.0001, t);
    gn.gain.exponentialRampToValueAtTime(peak, t + 0.015);
    gn.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(gn); gn.connect(audio.destination);
    o.start(t); o.stop(t + len + 0.02);
  }
  // 정류장 안내 차임: 사건·청원·주요 인물 도착
  App.chime = function () {
    if (!App.sound) return;
    try { tone(659, 0, 0.3, 0.12); tone(523, 0.18, 0.3, 0.12); } catch (e) { /* 소리 없이 계속 */ }
  };
  // 승객이 정류장에 생길 때 짧고 작은 '톡', 주요 인물이 나타날 때는 조금 높고 또렷한 두 음
  App.sfx = function (kind) {
    if (!App.sound) return;
    try {
      if (kind === 'resident') { tone(784, 0, 0.16, 0.07, 'triangle'); tone(1047, 0.09, 0.2, 0.07, 'triangle'); }
      else tone(1175, 0, 0.07, 0.035, 'triangle');
    } catch (e) { /* 소리 없이 계속 */ }
  };
  App.setSound = function (on) {
    App.sound = !!on; PB.Storage.writeSound(App.sound);
    var c = document.querySelector('#opt-sound'); if (c) c.checked = App.sound;
    var b = document.querySelector('#run-sound'); if (b) { b.setAttribute('aria-pressed', String(App.sound)); PB.Icons.label(b, App.sound ? 'sound' : 'mute', '소리'); }
  };
  App.audioCreated = function () { return !!audio; };

  function init() {
    App.player = PB.Storage.readPlayer();
    App.seedParam = S.parseSeedParam(new URLSearchParams(location.search).get('seed'));
    var note = $('#seed-note');
    if (App.seedParam.mode === 'fixed') {
      note.textContent = '지정된 세팅 ' + App.seedParam.seed + '(으)로 시작해요.';
      Array.prototype.forEach.call(document.querySelectorAll('input[name=setting]'), function (r) { r.disabled = true; });
    } else if (App.seedParam.note) note.textContent = App.seedParam.note;
    var lines = PB.Narrative.hookLines(S.create(cfg, { mode: 'default' }));
    /* 2026-11-12 사용자 지시: 시작 화면의 ‘버스 2대, 첫 운행 예정 이동 N건.’ 줄(#hook-1)은 지웠다 — hookLines[0]은 다른 곳에서 쓰지 않는다 */
    $('#hook-2').textContent = lines[1];

    var controls={onCamera:function(){if(App.net)App.net.redraw();},onNode:onNode,canEdit:function(){return App.s&&App.s.stage==='plan';},onLink:function(a,b){if(App.onLink)App.onLink(a,b);},onRoute:function(n,i){if(App.onRouteClick)App.onRouteClick(n,i);},onRouteDouble:function(n,i){if(App.onRouteDouble)App.onRouteDouble(n,i);},
      // 지도 위 시계 영역 — 2D 지도는 이 영역 밑에 정류장이 깔리지 않도록 화면을 비켜 그린다
      reserved:function(){return [];}};
    App.map2d = PB.Map2D.create($('#stage-svg'), controls);
    // 시각 토큰을 CSS 변수로(노선 색·지도 크기) — 화면 CSS와 지도 오버레이가 같은 값을 쓴다
    cfg.ui.routeColors.forEach(function (c, i) { document.documentElement.style.setProperty('--route-' + (i + 1), c); });
    App.view = App.map2d;
    var want3d = new URLSearchParams(location.search).get('no3d') !== '1';
    var note3d = $('#no3d-note');
    if (want3d && PB.View3D) {
      var v3 = PB.View3D.create($('#stage-3d'), controls);
      if (v3.ok) {
        App.view3d = v3; App.view = v3;
        $('#stage-3d').hidden = false; App.map2d.show(false);
        $('#btn-view-toggle').hidden = false;
      } else { note3d.hidden = false; note3d.textContent = '이 기기에서는 3D 화면을 쓸 수 없어 지도로 보여 드려요. 모든 기능은 그대로예요.'; }
    } else if (!want3d) { note3d.hidden = false; note3d.textContent = '지도 보기로 시작했어요.'; }
    // 네트워크·상태층(map-network.js): 지금 보이는 뷰의 장면·노선·대기·선택을 받아 같은 그림 체계로 그린다
    App.net = PB.MapNetwork.create($('#stage'), function () { return App.view; }, { frameReady: function () { return App.frameReady(); }, onLayout: function () { /* 얼굴·노선 손잡이도 이름표와 같은 그림에서 바로 자리 잡기(150ms 주기만 기다리면 카메라·무대 크기 전환 중 옛 자리에 남음) */ if (PB.UI.mapLayout) PB.UI.mapLayout(); if (PB.UI.placeRunNotices) PB.UI.placeRunNotices(); if (PB.Arrival) PB.Arrival.layout(); if (PB.Hud) PB.Hud.layout(); }, reserved: function () { return controls.reserved(); }, tokens: function () { var m = cfg.ui.map, w = cfg.ui.wait; return { line: m.line, lineActive: m.lineActive, casing: m.casing, stop: m.stop, cap: m.cap, waitCaution: w.caution, waitDanger: w.danger }; } });
    [App.map2d, App.view3d].forEach(function (v) {
      if (!v) return;
      ['setScene', 'setRoutes', 'setWaiting', 'setSelected', 'setSelectable', 'flash'].forEach(function (fn) {
        var orig = v[fn]; if (!orig) return;
        v[fn] = function (x) { var r = orig.apply(v, arguments); if (App.view === v) App.net[fn](x); return r; };
      });
    });
    $('#btn-view-toggle').addEventListener('click', App.toggleView);
    // 지도 위 금액 줄·아래 조작부 높이가 그린 뒤에 바뀌어도(미니멀 금액 표시, 오류 줄 등) 지도 높이를 다시 맞춘다. 높이가 그대로면 아무것도 안 한다
    if (root.ResizeObserver) { var colT = null; new root.ResizeObserver(function () { clearTimeout(colT); colT = setTimeout(function () {
      var scr = document.body.dataset.screen, st = $('#stage'); if (!App.s || (scr !== 'plan' && scr !== 'run')) return;
      var before = st.style.height + '|' + st.style.maxWidth; App.fitFrame();
      if (st.style.height + '|' + st.style.maxWidth !== before) { if (App.view && App.view.refit) App.view.refit(); if (App.net) App.net.redraw(); }
    }, 60); }).observe(document.querySelector('.stage-col')); }
    var fitT = null; function onResize() { clearTimeout(fitT); fitT = setTimeout(function () { if (App.s) { App.fitFrame(); if (App.view && App.view.refit) App.view.refit(); if (App.net) App.net.redraw(); } }, 80); }
    root.addEventListener('resize', onResize); root.addEventListener('orientationchange', onResize);
    if (root.visualViewport) root.visualViewport.addEventListener('resize', onResize); /* 휴대폰 브라우저 주소창·아래 바가 나타나고 사라질 때도 다시 맞춤 */
    // 화면 키보드가 열리면 입력 중인 줄을 실제로 보이는 영역 안에 둔다.
    function fitWriting(){
      var sheet=$('#fair-sheet'), field=document.activeElement, vv=root.visualViewport;
      if(vv && vv.scale>1.01)return;
      var top=vv?vv.offsetTop:0, height=vv?vv.height:root.innerHeight;
      if(sheet){
        sheet.classList.toggle('short-writing',height<240 && root.innerWidth>=620);
        sheet.style.setProperty('--writing-height',height+'px');
        sheet.style.setProperty('--writing-top',top+'px');
      }
      if(!field || !field.matches('.note-blank') || (!sheet && root.innerWidth>960 && height>500))return;
      if(sheet && sheet.classList.contains('short-writing') && field===sheet.querySelector('input') && height>=148){
        sheet.scrollTop=0;
        return;
      }
      var r=field.getBoundingClientRect(), start=top+(sheet?58:4);
      if(r.top>=start && r.bottom<=top+height-8)return;
      if(sheet)sheet.scrollTop+=r.top-start-6;
      else field.scrollIntoView({block:'center',behavior:'instant'});
    }
    document.addEventListener('focusin',function(e){if(e.target.closest('#fair-sheet,.think-note'))root.requestAnimationFrame(fitWriting);});
    root.addEventListener('resize',fitWriting);
    if(root.visualViewport){
      root.visualViewport.addEventListener('resize',fitWriting);
      root.visualViewport.addEventListener('scroll',fitWriting);
    }
    // 노선 번호 표시(설정, 기본 끔) — 지도 끝 점·노선 칩·문구에 번호를 함께(js/route-names.js)
    var rn = $('#opt-route-numbers'); if (rn && PB.Names) { rn.checked = PB.Names.showNumbers(); document.body.classList.toggle('route-numbers', rn.checked); rn.addEventListener('change', function (e) { PB.Names.setShowNumbers(e.target.checked); if (App.s) { App.keepFocus = true; App.render(); if (App.net) App.net.redraw(); } }); }
    App.motion = !!root.__pbReduceMotion;
    $('#opt-motion').checked = App.reducedMotion();
    $('#opt-motion').addEventListener('change', function (e) { App.motion = e.target.checked; App.view.setReducedMotion(App.reducedMotion()); });
    App.sound = PB.Storage.readSound(); $('#opt-sound').checked = App.sound;
    App.speed = PB.Storage.readSpeed();
    /* 시나리오 버전을 첫 화면 구석과 설정 창에 작게(2026-11-11) — 새 빌드인지 화면에서 알 수 있게. 엔딩 #end-seed에도 있다 */
    ['#title-version', '#settings-version'].forEach(function (q) { var n = $(q); if (n) n.textContent = '버전 ' + cfg.SCENARIO_VERSION; });
    $('#opt-sound').addEventListener('change', function (e) { App.setSound(e.target.checked); if (App.sound) App.chime(); });
    // 캐릭터 소개 → 맵 화면 위 Stage 1 카드 → 교육 모달 → 단계 안내 순서. 세팅 라디오는 소개 전에 읽어 둔다
    // 소개 컷 → 지도 계획 위에 Stage 1 카드(2026-11-01 사용자: Stage 카드가 안 뜬다)
    function newGame() { PB.Cutscene.play('intro', function () { App.startGame(); var c = App.s.config; PB.Cutscene.play('stage', function () {}, null, { number: 1, total: c.phases.length, name: c.phases[0] }); }); }
    // 저장된 진행이 있으면 ‘이어하기’를 먼저 보여 주고, 새로 시작은 지워도 되는지 한 번 묻는다
    if (!PB.Storage.canSave() && $('#save-note')) { $('#save-note').textContent = '이 브라우저에서는 진행을 저장할 수 없어요. 이 창에서는 끝까지 할 수 있지만 새로고침하거나 창을 닫으면 기록이 사라져요.'; $('#save-note').classList.add('is-alert'); /* 간단 화면에서도 보이게 */ }
    // 이어하기는 검사를 통과한 저장본만(뼈대 + stage·phase 범위). 깨진 저장본은 이어하기를 켜지 않고 한 줄로 알린 뒤 새 게임을 받는다 — 원문은 새 게임 전에 따로 남긴다
    function validSave(o) { return !S.checkSave(o.session, cfg); }
    /* 받아 주는 저장본 버전 = 지금 버전 + cfg.SAVE_COMPAT(2026-11-14 검토 4번 — 버전을 올려도 하던 판을 잃지 않게. 랜덤 저장본은 그때 재정 값 그대로 이어진다) */
    var SAVE_VERSIONS = [cfg.SCENARIO_VERSION].concat(cfg.SAVE_COMPAT || []);
    function readState() { return PB.Storage.saveState(SAVE_VERSIONS, null, validSave); }
    var first = readState(), saved = first.save, cont = $('#btn-continue'), brokenSave = first.state === 'broken';
    function showBroken() {
      brokenSave = true; if (cont) cont.hidden = true;
      $('#continue-note').textContent = '저장된 진행을 불러오지 못해서 이어할 수 없어요. 새로 시작할 수 있어요.'; $('#continue-note').classList.add('is-alert'); /* 간단 화면에서도 보이게 */
      $('#btn-start').textContent = '첫 운행 계획하기'; $('#btn-start').classList.add('btn-primary');
    }
    if (brokenSave) showBroken();
    /* 2026-11-18 플레이테스트 P2: 받아 주지 않는 버전(SAVE_COMPAT 밖, 예: pb-3.0.0) 저장본은 전처럼 조용히 버리되 첫 화면에 한 줄 */
    var oldVer = first.state === 'none' ? PB.Storage.saveVersion() : null;
    if (oldVer && SAVE_VERSIONS.indexOf(oldVer) < 0 && $('#continue-note')) { $('#continue-note').textContent = '이전 버전 기록은 이어할 수 없어요.'; $('#continue-note').classList.add('is-alert'); $('#continue-note').dataset.oldVersion = oldVer; }
    if (saved && cont) {
      var ss = saved.session, total = (ss.config ? ss.config.phases.length : cfg.phases.length);
      cont.hidden = false;
      $('#continue-note').textContent = (ss.mode === 'default' ? '기본' : '랜덤') + ' 세팅 · ' + (ss.stage === 'ending' ? (ss.end && ss.end.cause === 'bankrupt' ? '파산으로 운영 종료' : ss.end && ss.end.cause === 'contract' ? App.contractTitle(ss.end) : '학기 마무리') : ss.phase + ' / ' + total + '단계 ' + ({ reveal: '계획', plan: '계획', run: typeof ss.runCursor==='number'?'운행 이어보기':'운행(출발 직전 계획으로 돌아가요)', result: '결과' }[ss.stage] || '')) + ' · ' + new Date(saved.savedAt).toLocaleString('ko-KR');
      cont.addEventListener('click', function () { if (!App.resume(readState().save || saved)) showBroken(); });
      $('#btn-start').textContent = '새로 시작하기';
      $('#btn-start').classList.remove('btn-primary');
    }
    $('#btn-start').addEventListener('click', function () {
      if (!brokenSave && readState().save) { App.restartToNew = true; $('#confirm-restart').showModal(); return; }
      if (brokenSave) App._keepDiag = PB.Storage.keepBroken();
      newGame();
    });
    App.newGame = newGame;
    PB.Icons.label($('#btn-settings'),'settings','설정'); PB.Icons.label($('#btn-help'),'help','도움말');
    $('#btn-help').addEventListener('click', function () { $('#btn-tutorial-replay').hidden = !App.s; if (PB.Arrival) PB.Arrival.fillHelp(App); var more = $('#help-more'), bc = document.body.classList; if (more) more.open = !bc.contains('minimal-ui') || bc.contains('minimal-text'); /* 텍스트 모드·기본 화면은 자세히를 펼친 채(정보를 줄이지 않음) */ $('#help').showModal(); });
    $('#btn-tutorial-replay').addEventListener('click', function () { $('#help').close(); App.showTutorial(); });
    $('#btn-settings').addEventListener('click', function () { $('#settings').showModal(); });
    $('#restart-no').addEventListener('click', function () { $('#confirm-restart').close(); });
    $('#restart-yes').addEventListener('click', function () { $('#confirm-restart').close(); if (!canRestart()) return; PB.Storage.clearSave(); if (App.restartToNew && !App.s) { App.restartToNew = false; newGame(); } else location.reload(); });
    if (App.afterInit) App.afterInit();
  }

  root.PB.App = App;
  // 스크립트는 body 끝에서 읽히므로 DOM이 이미 있다 — 바로 초기화
  init();
  App.ready = true;
})(window);
