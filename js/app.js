/* =========================================================
   尾牙午宴遊戲｜單一網址
   電腦開啟         → 大螢幕（只有一顆「下一步」按鈕）
   網址加 ?admin    → 工作人員後台（現場控制、題庫管理、設定）
   手機開啟／?play  → 作答頁（金曲、八點檔每桌一支；知識王每人一支）
   ========================================================= */
(function () {
  'use strict';
  const { D, Store, esc, $ } = LG;
  const app = $('#app');
  const params = new URLSearchParams(location.search);
  const isPhone = matchMedia('(pointer: coarse)').matches && innerWidth < 760;
  const role = params.has('admin') ? 'admin' : (params.has('play') || isPhone) ? 'play' : 'show';
  const baseUrl = location.origin + location.pathname;
  const playerUrl = (D.playerUrl || baseUrl).replace(/\?.*$/, '') + '?play';
  const REMOTE = Store.mode !== 'local';
  // 正式連線時，題目提前 4 秒發布：大家先倒數，手機才來得及收到，起跑點一致
  const LEAD = REMOTE ? 4000 : 0;

  const GAMES = [
    // c：卡片外框與標籤色、c2：內框色（茄芷袋配色）
    { key: 'song',  icon: '🎵', name: D.song.title,  desc: '各桌手機作答', c: 'var(--blue)',  c2: 'var(--pink)' },
    { key: 'drama', icon: '📺', name: D.drama.title, desc: '各桌手機作答', c: 'var(--red)',   c2: 'var(--blue-l)' },
    { key: 'quiz',  icon: '💡', name: D.quiz.title,  desc: '每人手機作答', c: 'var(--green)', c2: 'var(--pink)' }
  ];
  const GAME = Object.fromEntries(GAMES.map((g, i) => [g.key, { ...g, no: i + 1 }]));
  const MODE_NAME = { lobby: '節目單', song: D.song.title, drama: D.drama.title, quiz: D.quiz.title };
  const UNIT = { song: '分', drama: '字', quiz: '分' };
  const LETTERS = ['A', 'B', 'C', 'D'];
  const isGame = m => LG.GAME_KEYS.includes(m);

  const B = () => {
    const b = { ...(Store.get('brand') || {}) };
    if (b.ticker && b.tickerVer !== D.tickerVer) delete b.ticker;
    return { title: D.eventTitle, subtitle: D.eventSubtitle, ticker: D.ticker, ...b };
  };
  const LOGO_FILES = { h: 'assets/logo-h.png', arch: 'assets/logo-arch.png', v: 'assets/logo-v.png' };
  const logoBlocks = (text, shape = 'h') => text === '翰林時光機'
    ? `<img class="logo-img" src="${LOGO_FILES[shape]}" alt="翰林時光機">`
    : `<span class="title-sign"><span class="en">HANLIN</span><span class="tt">${esc(text)}</span></span>`;
  // 「第一部分｜聽前奏猜歌名」拆成兩段
  const splitPart = p => { const i = String(p).indexOf('｜'); return i < 0 ? ['', p] : [p.slice(0, i), p.slice(i + 1)]; };

  document.body.classList.add('is-' + role);

  async function boot() {
    if (REMOTE) {
      // 大螢幕、後台每 1 秒問一次；後台裡的預覽、手機約 2.5 秒（錯開）
      Store.setPollMs(role === 'play' ? 2500 : params.has('preview') ? 2500 : 1000);
      app.innerHTML = `<div class="pcenter boot"><div class="icon">⏳</div><div class="big caption">連線中…</div></div>`;
      const keys = role === 'play' ? ['state', 'bank', 'brand'] : ['state', 'bank', 'brand', 'pin', 'scale'];
      await Promise.race([Store.ready(keys), new Promise(r => setTimeout(r, 8000))]);
    }
    ({ show: Show, admin: Admin, play: Player })[role]();
  }

  /* 大螢幕與後台：只訂閱目前需要的資料（現在這一題的作答、結果、加入名單） */
  function syncWatch(S) {
    if (!REMOTE || !S) return;
    const want = [`join:${S.sid}`, `players:${S.sid}`];
    if (isGame(S.mode)) want.push(LG.resKey(S, S.mode));
    if (isGame(S.mode) && S[S.mode].qi >= 0) want.push(LG.ansKey(S, S.mode, S[S.mode].qi));
    Store.watchingKeys().filter(k => /^(join|players|res|ans):/.test(k) && !want.includes(k)).forEach(k => Store.unwatch(k));
    want.forEach(k => Store.watch(k));
  }

  /* =======================================================
     共用：流程動作（大螢幕與後台都呼叫這裡）
     ======================================================= */
  function getS() { return LG.ensureState(); }
  function update(fn) { const s = getS(); fn(s); LG.saveState(s); return s; }

  function startQuestion(g, n) {
    const s0 = getS();
    Store.del(LG.ansKey(s0, g, n));
    Store.del(LG.resKey(s0, g, n));
    update(s => {
      const q = LG.question(g, n);
      Object.assign(s[g], { qi: n, phase: LG.isLyric(g, q) ? 'listen' : 'question', startedAt: LG.now() + LEAD, closedAt: 0 });
    });
  }

  // 下一題要不要先出「第○部分」的標題頁
  function needPart(g, QS, n) {
    const p = LG.partOf(g, QS[n]);
    return !!p && (n === 0 || LG.partOf(g, QS[n - 1]) !== p);
  }

  /* 目前這一步按下去會做什麼
     label：大螢幕按鈕上的短字；full：後台顯示的完整說明 */
  function nextStep(S) {
    if (S.mode === 'lobby') {
      const L = S.lobby, cur = GAMES.find(g => g.key === L.current);
      if (L.cover) return { a: 'uncover', label: '開始', full: '進入節目單' };
      if (L.zoom && cur) return { a: 'game', g: cur.key, label: '開始', full: `開始「${cur.name}」` };
      if (cur && L.opened.includes(cur.key) && !L.played.includes(cur.key)) return { a: 'game', g: cur.key, label: '開始', full: `開始「${cur.name}」` };
      if (!L.ended && GAMES.every(g => L.opened.includes(g.key) && L.played.includes(g.key))) return { a: 'finish', label: '結束', full: '顯示結尾畫面' };
      return null;
    }
    if (!isGame(S.mode)) return null;
    const g = S.mode, st = S[g], QS = LG.questions(g), last = st.qi >= QS.length - 1;
    const goTo = n => needPart(g, QS, n)
      ? { a: 'partGo', n, label: n === 0 ? '開始' : '下一題', full: `進入「${LG.partOf(g, QS[n])}」` }
      : { a: 'go', n, label: n === 0 ? '開始' : '下一題', full: `第 ${n + 1} 題` };
    switch (st.phase) {
      case 'intro': return goTo(0);
      case 'part': return { a: 'go', n: st.next, label: '開始', full: `第 ${st.next + 1} 題` };
      case 'listen': return { a: 'answer', label: '開始作答', full: '開始作答（30 秒）' };
      case 'question': return { a: 'reveal', label: '解答', full: '公布解答' };
      case 'reveal':
        // 知識王題數多：只在每一部分最後一題、和全部結束時看排名
        if (g === 'quiz' && !last && !needPart(g, QS, st.qi + 1)) return goTo(st.qi + 1);
        return { a: 'ranking', label: '排名', full: '看排名' };
      case 'ranking': return last ? { a: 'final', label: '排名', full: '公布最終排名' } : goTo(st.qi + 1);
      default: return { a: 'home', label: '闖關完成', full: '闖關完成，回節目單' };
    }
  }
  const allDone = S => !!S.lobby.ended;

  const SCALE_MIN = 70, SCALE_MAX = 150, SCALE_STEP = 10;
  function getScale() { const v = Store.get('scale'); return typeof v === 'number' ? v : (D.defaultScale || 100); }

  function statusText(S) {
    if (S.mode === 'lobby') return `已翻開 ${S.lobby.opened.length} / ${GAMES.length} 關`;
    if (!isGame(S.mode)) return '';
    const g = S.mode, st = S[g], QS = LG.questions(g);
    const ph = { intro: '遊戲說明', part: '部分標題', listen: '聽歌中', question: '作答中', reveal: '公布解答', ranking: '排名', final: '最終排名' }[st.phase];
    if (st.phase === 'part') return LG.partOf(g, QS[st.next]);
    return st.qi >= 0 && st.phase !== 'intro' ? `第 ${st.qi + 1} / ${QS.length} 題｜${ph}` : ph;
  }

  function run(a, o = {}) {
    const g = getS().mode;
    switch (a) {
      case 'home': update(s => { s.mode = 'lobby'; s.lobby.zoom = false; s.lobby.cover = false; }); break;
      case 'game': update(s => {
        s.mode = o.g; s.lobby.current = o.g; s.lobby.zoom = false; s.lobby.cover = false;
        if (!s.lobby.opened.includes(o.g)) s.lobby.opened.push(o.g);
        if (!s.lobby.played.includes(o.g)) s.lobby.played.push(o.g);
      }); break;
      case 'flipCard': update(s => {
        s.mode = 'lobby'; s.lobby.current = o.g; s.lobby.zoom = true; s.lobby.cover = false;
        if (!s.lobby.opened.includes(o.g)) s.lobby.opened.push(o.g);
      }); break;
      case 'coverCard': update(s => {
        s.lobby.opened = s.lobby.opened.filter(k => k !== o.g);
        s.lobby.played = s.lobby.played.filter(k => k !== o.g);
        if (s.lobby.current === o.g) s.lobby.current = null;
      }); break;
      case 'coverAll': update(s => { s.lobby = { opened: [], played: [], current: null, cover: s.lobby.cover }; }); break;
      case 'uncover': update(s => { s.lobby.cover = false; }); break;
      case 'showCover': update(s => { s.mode = 'lobby'; s.lobby.cover = true; s.lobby.zoom = false; }); break;
      case 'finish': update(s => { s.mode = 'lobby'; s.lobby.ended = true; s.lobby.zoom = false; }); break;
      case 'unzoom': update(s => { s.lobby.zoom = false; }); break;
      case 'unfinish': update(s => { s.lobby.ended = false; }); break;
      case 'tables': update(s => { s.tableCount = o.n; s.tableCustom = true; }); break;
      // ---- 遊戲流程（g＝目前的遊戲） ----
      case 'intro': update(s => { s[g].phase = 'intro'; }); break;
      case 'partGo': update(s => { s[g].phase = 'part'; s[g].next = o.n; }); break;
      case 'go': startQuestion(g, o.n); break;
      case 'answer': update(s => { if (s[g].phase === 'listen') { s[g].phase = 'question'; s[g].startedAt = LG.now() + LEAD; s[g].closedAt = 0; } }); break;
      case 'replay': update(s => { s[g].replay = (s[g].replay || 0) + 1; }); break;
      case 'close': update(s => { if (!s[g].closedAt) s[g].closedAt = LG.now(); }); break;
      case 'reveal': {
        const s = getS();
        if (s[g].phase !== 'question') break;
        if (!s[g].closedAt) s[g].closedAt = Math.min(LG.now(), LG.deadline(s, g) || LG.now());
        Store.set(LG.resKey(s, g, s[g].qi), LG.computeResults(s, g));
        LG.saveRanking(s, g);
        s[g].phase = 'reveal';
        LG.saveState(s);
        break;
      }
      case 'ranking': update(s => { s[g].phase = 'ranking'; }); break;
      case 'final': update(s => { s[g].phase = 'final'; }); break;
      case 'flip': { const s = getS(); LG.flipResult(s, g, s[g].qi, o.who); LG.saveRanking(s, g); break; }
      case 'restart': {
        const s = getS();
        Store.del(`ans:${s.sid}:${g}`); Store.del(LG.resKey(s, g)); Store.del(LG.rankKey(s, g));
        update(x => { x[g] = { phase: 'intro', qi: -1, startedAt: 0, closedAt: 0, next: 0, replay: 0 }; });
        break;
      }
      case 'simulate': simulate(); break;
    }
  }

  const demoWho = {};
  async function simulate() {
    const s = getS(), g = s.mode;
    if (!isGame(g) || s[g].phase !== 'question') return;
    const q = LG.question(g, s[g].qi), now = LG.now();
    const span = Math.max(500, Math.min(now, LG.deadline(s, g)) - s[g].startedAt);
    const at = () => s[g].startedAt + Math.round(Math.random() * span);
    if (g === 'quiz') {
      const ids = Array.from({ length: 40 }, (_, i) => String(i + 1).padStart(2, '0'));
      await Promise.all(ids.map(async n => {
        const k = s.sid + ':' + n;
        if (!demoWho[k]) demoWho[k] = await Store.join(s.sid, '測試' + n, 'demo' + n).catch(() => null);
      }));
      for (const n of ids) {
        const pid = demoWho[s.sid + ':' + n];
        if (!pid || Store.get(LG.ansKey(s, g, s[g].qi, pid)) || Math.random() < .1) continue;
        const c = Math.random() < .6 ? q.answer : LETTERS[Math.floor(Math.random() * 4)];
        Store.set(LG.ansKey(s, g, s[g].qi, pid), { c, at: at() });
      }
      return;
    }
    const right = LG.correctText(g, q);
    const wrong = g === 'drama' ? ['不知道', Array.from(right).reverse().join(''), right.slice(0, -1) + '啦'] : ['不知道', '月亮代表我的心', '甜蜜蜜', '愛的初體驗'];
    for (let t = 1; t <= s.tableCount; t++) {
      const who = LG.tableWho(t);
      if (Store.get(LG.ansKey(s, g, s[g].qi, who)) || Math.random() < .15) continue;
      const text = Math.random() < .6 ? right : wrong[Math.floor(Math.random() * wrong.length)];
      Store.set(LG.ansKey(s, g, s[g].qi, who), { text, at: at() });
      Store.set(`join:${s.sid}:${who}`, now);
    }
  }

  function toast(msg) {
    const t = document.createElement('div');
    t.className = 'toast'; t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 4000);
  }

  const adminPin = () => String(Store.get('pin') || D.adminPin);
  function askPin(onOk) {
    if (sessionStorage.getItem('lg-admin') === '1') { onOk(); return; }
    const back = document.createElement('div');
    back.className = 'pin-back';
    back.innerHTML = `<form class="pin-box"><h3>🔒 工作人員後台</h3>
      <input type="password" inputmode="numeric" autocomplete="off" placeholder="密碼">
      <div class="err"></div><div class="row" style="justify-content:center">
      <button type="button" class="ghost" data-x>取消</button><button>進入</button></div></form>`;
    document.body.appendChild(back);
    const inp = back.querySelector('input');
    inp.focus();
    back.querySelector('[data-x]').onclick = () => back.remove();
    back.querySelector('form').onsubmit = e => {
      e.preventDefault();
      if (inp.value === adminPin()) { sessionStorage.setItem('lg-admin', '1'); back.remove(); onOk(); }
      else { back.querySelector('.err').textContent = '密碼錯誤'; inp.select(); }
    };
  }

  // 八點檔題目：把 ＿ 依序換成答案（解答時用）
  function fillPrompt(prompt, answer) {
    const a = Array.from(answer || '');
    let i = 0;
    return Array.from(prompt || '').map(c => c === '＿' ? `<em>${esc(a[i++] || '＿')}</em>` : esc(c)).join('');
  }
  const blanksHTML = text => `<div class="blanks">${Array.from(text || '').map((c, i) => /\s/.test(c) ? '<span class="gap"></span>' : `<span style="--i:${i}"></span>`).join('')}</div>`;

  /* =======================================================
     大螢幕
     ======================================================= */
  function Show() {
    let S = getS();
    app.innerHTML = `
      <div class="screen">
        <div class="frame"><i class="tl"></i><i class="tr"></i><i class="bl"></i><i class="br"></i></div>
        <div class="topbar"><span class="logo" id="logo"></span><span class="game" id="game"></span></div>
        <main id="stage"></main>
        <div class="bottom">
          <span class="tools"><button class="tool" id="staff" title="工作人員後台">⚙</button><span id="toolsMore"></span></span>
          <span id="homeWrap"></span>
          <div class="ticker"><span class="tag">時光快報</span><div class="ticker-view"><div class="track" id="track"></div></div></div>
          <span id="nextWrap"></span>
        </div>
      </div>
      <canvas id="confetti"></canvas>
      <audio id="clip" preload="auto"></audio>`;
    const stage = $('#stage'), clip = $('#clip');
    const isPreview = params.has('preview');
    if (isPreview) { clip.muted = true; document.body.classList.add('is-preview'); }
    let viewKey = '', wasOpen = false, clipKey = '', replayN = null, openedSeen = null, justFlipped = false;

    stage.addEventListener('click', e => {
      if (S.mode !== 'lobby') return;
      if (S.lobby.cover) { run('uncover'); return; }
      const start = e.target.closest('[data-start]');
      if (start) { run('game', { g: start.dataset.start }); return; }
      if (e.target.closest('.zoom-card')) return;
      if (e.target.closest('[data-unzoom]')) { run('unzoom'); return; }
      const card = e.target.closest('[data-card]');
      if (card) run('flipCard', { g: card.dataset.card });
    });

    $('#staff').onclick = () => askPin(() => window.open(baseUrl + '?admin', 'lg-admin'));
    const toggleFull = () => {
      if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {});
    };

    function renderNext() {
      const st = S.mode === 'lobby' && S.lobby.zoom ? null : nextStep(S);
      $('#nextWrap').innerHTML = st ? `<button class="primary" id="next">${esc(st.label)}</button>` : '';
      const b = $('#next');
      if (b) b.onclick = () => run(st.a, st);
      const onEnding = S.mode === 'lobby' && allDone(S);
      const showHome = S.mode !== 'lobby' || onEnding;
      $('#homeWrap').innerHTML = showHome ? `<button class="home" id="home" title="回節目單（H）"><img src="assets/hanlin-h.png" alt="節目單"></button>` : '';
      $('.bottom').classList.toggle('has-home', showHome);
      $('.bottom').classList.toggle('no-ticker', !(S.mode === 'lobby' && !onEnding));
      $('.screen').classList.toggle('slim', S.mode !== 'lobby');
      const h = $('#home');
      if (h) h.onclick = () => run(onEnding ? 'unfinish' : 'home');
      // 金曲聽歌／作答中：左下多一顆重播音樂
      const canReplay = S.mode === 'song' && ['listen', 'question'].includes(S.song.phase);
      $('#toolsMore').innerHTML = canReplay ? `<button class="tool" id="replay" title="重播音樂（R）">🔁</button>` : '';
      const r = $('#replay'); if (r) r.onclick = () => run('replay');
    }

    /* ---------- 各畫面 ---------- */
    function keyOf() {
      if (isGame(S.mode)) { const st = S[S.mode]; return `${S.mode}:${st.phase}:${st.qi}:${st.startedAt}:${st.next}:${S.tableCount}`; }
      return `lobby:${S.lobby.opened.join(',')}:${S.lobby.played.join(',')}:${S.lobby.current}:${!!S.lobby.ended}:${!!S.lobby.zoom}:${!!S.lobby.cover}`;
    }

    function viewLobby() {
      const L = S.lobby, justOpened = openedSeen ? L.opened.filter(k => !openedSeen.includes(k)) : [];
      openedSeen = L.opened.slice();
      justFlipped = justOpened.includes(L.current);
      if (L.cover) return `<div class="cover enter"><img src="assets/cover.jpg" alt="${esc(B().title)}"></div>
        <div class="cover-hint">點一下畫面或按空白鍵開始</div>`;
      if (allDone(S)) return `<div class="title-wrap ending enter">
          <div class="thanks">今日節目到此結束</div>
          <span class="subline">感謝各位熱情參與・${esc(B().title)}</span>
          <img class="book" src="assets/book-sun.jpg" alt=""></div>`;
      return `<div class="burst"></div>${sidePills()}
        <div class="title-wrap enter">${logoBlocks(B().title)}<span class="bubble">${esc(B().subtitle)}</span></div>
        <div class="program" style="grid-template-columns:repeat(${GAMES.length}, 11em)">${GAMES.map((g, i) => {
          if (!L.opened.includes(g.key)) return `<div class="ticket back" data-card="${g.key}" style="--d:${.2 + i * .08}s" title="點一下翻牌"><span class="q">？</span></div>`;
          const cls = [justOpened.includes(g.key) && !L.zoom ? 'flip' : '', g.key === L.current ? 'current' : '', L.played.includes(g.key) ? 'done' : ''].join(' ');
          return `<div class="ticket ${cls}" data-card="${g.key}" style="--c:${g.c};--c2:${g.c2};--d:${.2 + i * .08}s" title="點一下開始">
            <span class="lvl">第 ${i + 1} 關</span><span class="ic">${g.icon}</span>
            <span class="tx"><span class="nm ${g.name.length > 6 ? 'long' : ''}">${esc(g.name)}</span><span class="ds">${esc(g.desc)}</span></span></div>`;
        }).join('')}</div>${zoomHTML(L)}`;
    }
    const sidePills = () => `<div class="side-pill l">${Array.from('回到那年').map(c => `<span>${c}</span>`).join('')}</div>
      <div class="side-pill r">${Array.from('相聚此刻').map(c => `<span>${c}</span>`).join('')}</div>`;
    function zoomHTML(L) {
      const i = GAMES.findIndex(g => g.key === L.current), g = GAMES[i];
      if (!L.zoom || !g) return '';
      return `<div class="zoom-back" data-unzoom>
        <div class="zoom-card ${justFlipped ? 'flip-in' : ''}" style="--c:${g.c}">
          <div class="zc-band"><span class="lvl">第 ${i + 1} 關</span></div>
          <div class="zc-body"><div class="zc-rays"></div><div class="ic">${g.icon}</div>
            <div class="title-metal">${esc(g.name)}</div><div class="ds">${esc(g.desc)}</div>
            <button class="zoom-go" data-start="${g.key}">▶ 開始</button></div>
          <div class="zc-book"></div>
          <i class="zc-dot tl"></i><i class="zc-dot tr"></i><i class="zc-dot bl"></i><i class="zc-dot br"></i>
        </div></div>`;
    }

    /* ---- 遊戲共用畫面 ---- */
    function viewIntro(g) {
      const per = LG.PER_PERSON[g];
      return `<div class="intro"><div>
          <div class="marquee sign enter"><div class="kicker neon">第 ${GAME[g].no} 關</div><div class="hero pop ${GAME[g].name.length > 7 ? 'long' : ''}">${esc(GAME[g].name)}</div></div>
          <ol class="rules">${D[g].rules.map(r => `<li>${esc(r)}</li>`).join('')}</ol></div>
        <div style="text-align:center"><div class="ticket-qr enter"><div class="tq-head">${per ? '每人掃碼作答' : '每桌掃碼作答'}</div>
          <div class="qr" id="qr"></div>
          <div class="tq-foot">已加入 <b data-joined>0</b>${per ? ' 人' : ` / ${S.tableCount} 桌`}</div></div></div></div>`;
    }
    function viewPart(g) {
      const [a, b] = splitPart(LG.partOf(g, LG.question(g, S[g].next)));
      return `<div class="burst"></div>
        <div class="marquee sign enter"><div class="kicker neon">${esc(a)}</div><div class="hero pop">${esc(b)}</div></div>
        ${S[g].next === 0 && !LG.PER_PERSON[g] ? '' : `<div class="part-qr enter"><div class="qr" id="qr"></div><span>還沒加入的請掃碼</span></div>`}`;
    }
    function head(g, q) {
      const st = S[g], n = LG.questions(g).length, part = splitPart(LG.partOf(g, q))[1];
      return `<div class="qhead enter"><span class="chip">第 ${st.qi + 1} / ${n} 題</span>${part ? `<span class="chip ${g === 'song' && q.type === 'name' ? 'red' : 'line'}">${esc(part)}</span>` : ''}</div>`;
    }
    const timerHTML = g => `<div class="timer-row">
        <div class="answered"><span class="lbl">已作答</span><b data-count>0</b><span> / <i data-total>${LG.PER_PERSON[g] ? 0 : S.tableCount}</i>${LG.PER_PERSON[g] ? ' 人' : ' 桌'}</span></div>
        <div class="tbar"><i data-bar style="width:100%"></i></div>
        <div class="dial" data-dial><span data-sec></span></div></div>`;

    function tableGrid(g, res, unitFn) {
      const cols = g === 'drama' ? Math.min(12, Math.ceil(S.tableCount / 2)) : S.tableCount > 40 ? 10 : S.tableCount > 24 ? 9 : S.tableCount > 12 ? 8 : 4;
      let cells = '';
      for (let t = 1; t <= S.tableCount; t++) {
        const r = res[LG.tableWho(t)];
        const cls = !r ? 'none' : r.correct ? 'ok' : r.points > 0 ? 'part' : 'ng';
        cells += `<div class="tcell ${cls}" style="--i:${t}">
          <div class="tn"><span>${t} 桌</span><span>${r ? (r.points > 0 ? unitFn(r) : '✘') : '—'}</span></div>
          <div class="tx">${r ? esc(r.text) : '未作答'}</div></div>`;
      }
      return `<div class="tgrid" style="--cols:${cols}">${cells}</div>`;
    }

    function viewRanking(g) {
      const st = S[g], list = LG.ranking(S, g), unit = UNIT[g], n = LG.questions(g).length;
      const name = r => esc(LG.whoName(S, r.who));
      if (st.phase === 'ranking') {
        const top = list.slice(0, 8), max = Math.max(1, list[0] ? list[0].score : 1);
        const medal = r => r === 1 ? '🥇' : r === 2 ? '🥈' : r === 3 ? '🥉' : r;
        const topC = ['var(--yellow)', 'var(--cyan)', 'var(--pink)'];
        return `<div class="caption rank-title enter">🏆 目前排行</div>
          <div class="muted">第 ${st.qi + 1} / ${n} 題後</div>
          <div class="rank">${top.map((r, i) => `<div class="r ${r.rank <= 3 ? 'top' : ''}" style="--d:${(top.length - i) * .07}s;--c:${topC[r.rank - 1] || ''}">
            <span class="no">${medal(r.rank)}</span><span class="nm">${name(r)}</span>
            <span class="bar"><i style="width:${r.score / max * 100}%"></i></span>
            <span class="sc">${r.score}</span><span class="gn">${r.gain ? '+' + r.gain : ''}</span></div>`).join('')}</div>`;
      }
      const p = i => list[i] ? `<div class="p p${i + 1}"><div class="crown">${['👑', '🥈', '🥉'][i]}</div>
        <div class="nm">${name(list[i])}</div><div class="sc">${list[i].score} ${unit}</div><div class="blk">${list[i].rank}</div></div>` : '';
      return `<div class="spot l"></div><div class="spot r"></div>
        <div class="caption rank-title enter">👑 最終排名</div>
        <div class="podium">${p(1)}${p(0)}${p(2)}</div>
        <div class="others">${list.slice(3, 8).map(r => `${r.rank}. ${name(r)}（${r.score}）`).join('　')}</div>`;
    }

    /* ---- 金曲 ---- */
    function viewSong() {
      const g = 'song', st = S.song, q = LG.question(g, st.qi);
      if (st.phase === 'intro' || (!q && st.phase !== 'part')) return viewIntro(g);
      if (st.phase === 'part') return viewPart(g);
      if (st.phase === 'ranking' || st.phase === 'final') return viewRanking(g);
      if (st.phase === 'listen') {
        const lines = q.lines || [], timed = (q.times || []).length > 0;
        return `${head(g, q)}<div class="ktv prompter ${timed ? 'timed at-title' : 'all'} enter">
            <div class="pr-title" data-prtitle><span class="t">${esc(q.title)}</span><span class="a">${esc(q.artist || '')}</span></div>
            <div class="pr-view"><div class="pr-lines" data-prlines>${lines.map((l, i) =>
              `<div class="pl ${LG.lineStar(l) ? 'star' : ''}" data-li="${i}">${esc(LG.lineText(l))}${LG.lineStar(l) ? '<i>★</i>' : ''}</div>`).join('')}</div></div>
            ${blanksHTML(q.answers[0])}</div>
          <div class="listen-tip">🎧 仔細聽！歌曲停下來後，打出下一句</div>`;
      }
      if (st.phase === 'question') {
        if (q.type === 'name') return `${head(g, q)}<div class="q-stage enter">
            <div class="vinyl-wrap"><div class="vinyl" id="vinyl"><span class="hole"></span></div><div class="notes"><i>♪</i><i>♫</i><i>♪</i></div></div>
            <div class="caption">聽前奏<br>猜歌名！</div></div>${timerHTML(g)}`;
        const ls = (q.lines || []).slice(-2);
        return `${head(g, q)}<div class="ktv enter"><div class="ktv-song">♪ ${esc(q.title)} ♪</div>
            ${ls.length > 1 ? `<div class="ktv-prev">${esc(LG.lineText(ls[0]))}</div>` : ''}
            <div class="ktv-line">${esc(LG.lineText(ls[ls.length - 1] || ''))}</div>
            ${blanksHTML(q.answers[0])}<div class="muted">下一句是什麼？（${LG.charLen(q.answers[0])} 個字）</div></div>${timerHTML(g)}`;
      }
      const res = Store.children(LG.resKey(S, g, st.qi));
      const okN = Object.values(res).filter(r => r.correct).length;
      return `${head(g, q)}<div class="marquee reveal-sign enter"><div class="lbl">正確答案</div>
          <div class="ans pop">${esc(LG.correctText(g, q))}</div>
          <div class="who">${q.type === 'name' ? esc(q.artist) : `《${esc(q.title)}》${esc(q.artist || '')}`}</div></div>
        <div class="okline">答對 <b>${okN}</b> 桌</div>${tableGrid(g, res, r => '+' + r.points)}`;
    }

    /* ---- 八點檔 ---- */
    function viewDrama() {
      const g = 'drama', st = S.drama, q = LG.question(g, st.qi);
      if (st.phase === 'intro' || !q) return viewIntro(g);
      if (st.phase === 'ranking' || st.phase === 'final') return viewRanking(g);
      const tv = small => `<div class="tv drama-tv ${small ? 'small' : ''} enter"><div class="tv-screen"><img id="di" alt="">
          <div class="placeholder" data-ph hidden><b>第 ${st.qi + 1} 題</b><span class="ph-note">找不到圖片（請到後台題庫管理上傳）</span></div></div></div>`;
      if (st.phase === 'question') return `${head(g, q)}${tv()}
        <div class="drama-hint">只打空格裡的 <b>${LG.charLen(q.answer)}</b> 個字</div>${timerHTML(g)}`;
      const res = Store.children(LG.resKey(S, g, st.qi));
      const okN = Object.values(res).filter(r => r.correct).length;
      return `${head(g, q)}${tv(true)}
        <div class="drama-answer on"><div class="da"><span class="a">${fillPrompt(q.prompt, q.answer)}</span></div></div>
        <div class="okline">全對 <b>${okN}</b> 桌</div>${tableGrid(g, res, r => r.points + ' 字')}`;
    }

    /* ---- 知識王 ---- */
    function viewQuiz() {
      const g = 'quiz', st = S.quiz, q = LG.question(g, st.qi);
      if (st.phase === 'intro' || (!q && st.phase !== 'part')) return viewIntro(g);
      if (st.phase === 'part') return viewPart(g);
      if (st.phase === 'ranking' || st.phase === 'final') return viewRanking(g);
      const reveal = st.phase === 'reveal';
      let counts = [0, 0, 0, 0], res = {};
      if (reveal) {
        res = Store.children(LG.resKey(S, g, st.qi));
        Object.values(res).forEach(r => { const i = LETTERS.indexOf(r.text); if (i >= 0) counts[i]++; });
      }
      const total = Math.max(1, counts.reduce((a, b) => a + b, 0));
      const opts = `<div class="opts">${q.opts.map((o, i) => {
        const cls = reveal ? (LETTERS[i] === q.answer ? 'right' : 'wrong') : '';
        return `<div class="opt o${i} ${cls}" style="--d:${i * .08}s"><b>${LETTERS[i]}</b><span>${esc(o)}</span>
          ${reveal ? `<em class="cnt"><i style="width:${counts[i] / total * 100}%"></i><span>${counts[i]} 人</span></em>` : ''}</div>`;
      }).join('')}</div>`;
      let foot = timerHTML(g);
      if (reveal) {
        const okList = Object.entries(res).filter(([, r]) => r.correct).sort((a, b) => a[1].ms - b[1].ms);
        foot = `<div class="okline">答對 <b>${okList.length}</b> 人${okList.length ? `　⚡ 最快：${okList.slice(0, 3).map(([w, r]) => `${esc(LG.whoName(S, w))}（${(r.ms / 1000).toFixed(1)} 秒）`).join('、')}` : ''}</div>`;
        // 每題公布後顯示目前第一名（同分一起列）
        const rk = LG.ranking(S, g), lead = rk.filter(r => r.rank === 1 && r.score > 0);
        if (lead.length) foot += `<div class="leader enter">👑 目前第一名：<b>${lead.slice(0, 3).map(r => esc(LG.whoName(S, r.who))).join('、')}${lead.length > 3 ? ` 等 ${lead.length} 人` : ''}</b>（${lead[0].score} 分）</div>`;
      }
      return `${head(g, q)}<div class="quiz-q ${q.q.length > 60 ? 'xlong' : q.q.length > 34 ? 'long' : ''} enter">${esc(q.q)}</div>${opts}${foot}`;
    }

    function afterBuild() {
      const qr = $('#qr');
      if (qr) {
        if (window.QRCode) new QRCode(qr, { text: playerUrl, width: 256, height: 256, correctLevel: QRCode.CorrectLevel.M });
        else qr.innerHTML = '<div style="color:#333;padding:2em 1em">QR Code 需要網路</div>';
      }
      const img = $('#di');
      if (img) {
        const q = LG.question('drama', S.drama.qi);
        const fail = () => { img.hidden = true; const p = $('[data-ph]'); if (p) p.hidden = false; };
        img.addEventListener('error', fail);
        LG.Media.url(q.src).then(u => { if (u) img.src = u; else fail(); });
      }
      if (isGame(S.mode) && S[S.mode].phase === 'final') confetti();
      const da = $('.drama-answer .a');
      if (da) { const fit = () => fitOneLine(da, da.parentNode, 1.9); fit(); if (document.fonts) document.fonts.ready.then(fit); }
    }

    function patch() {
      if (!isGame(S.mode)) return;
      const g = S.mode, st = S[g];
      const joined = LG.joinedCount(S, g);
      document.querySelectorAll('[data-joined]').forEach(j => { j.textContent = joined; });
      if (st.phase === 'question') {
        const q = LG.question(g, st.qi), lim = LG.limitOf(g, q), ms = LG.remainingMs(S, g);
        const cnt = $('[data-count]'); if (cnt) cnt.textContent = Object.keys(LG.answersOf(S, g, st.qi)).length;
        const tot = $('[data-total]'); if (tot && LG.PER_PERSON[g]) tot.textContent = joined;
        const b = $('[data-bar]'); if (b) b.style.width = (ms / lim * 100) + '%';
        const dial = $('[data-dial]');
        if (dial) {
          dial.style.setProperty('--p', ms / lim * 100);
          dial.classList.toggle('hurry', ms > 0 && ms <= 5000);
          dial.classList.toggle('done', ms <= 0);
          const pre = LG.preMs(S, g);
          dial.classList.toggle('ready', pre > 0);
          $('[data-sec]').textContent = pre > 0 ? Math.ceil(pre / 1000) : ms > 0 ? Math.ceil(ms / 1000) : '時間到';
          if (pre > 0) { dial.style.setProperty('--p', 100); if (b) b.style.width = '100%'; }
        }
        if (wasOpen && ms <= 0 && g === 'song') { clip.pause(); setVinyl(false); }
        wasOpen = ms > 0;
      }
    }

    addEventListener('resize', () => { const a = $('.drama-answer .a'); if (a) fitOneLine(a, a.parentNode, 1.9); });
    function fitOneLine(el, box, start) {
      let size = start || 1.9;
      el.style.fontSize = size + 'em';
      while (size > 1.1 && el.scrollWidth + 1 > box.clientWidth - 40) { size -= .1; el.style.fontSize = size + 'em'; }
    }

    /* ---------- 音檔與提詞機 ---------- */
    function setVinyl(on) { const v = $('#vinyl'); if (v) v.classList.toggle('playing', on); }
    function prompterAt(sec) {
      const q = LG.question('song', S.song.qi), box = $('.prompter.timed');
      if (!box || !q) return;
      const times = q.times || [];
      let idx = -1;
      times.forEach((t, i) => { if (t != null && sec >= t) idx = i; });
      box.classList.toggle('at-title', idx < 0);
      box.querySelectorAll('.pl').forEach((el, i) => { el.classList.toggle('cur', i === idx); el.classList.toggle('past', i < idx); });
      const cur = box.querySelector('.pl.cur'), lines = $('[data-prlines]');
      if (cur && lines) lines.style.transform = `translateY(${-Math.max(0, cur.offsetTop - cur.offsetHeight)}px)`;
    }
    function fitPrompter() {
      const box = $('.prompter.all .pr-lines'), view = $('.prompter.all .pr-view');
      if (!box || !view) return;
      let size = 1.9;
      box.style.fontSize = size + 'em';
      while (size > .9 && box.scrollHeight > view.clientHeight + 2) { size -= .1; box.style.fontSize = size + 'em'; }
    }
    async function playClip() {
      const st = S.song, q = LG.question('song', st.qi);
      if (!q) return;
      const lyric = q.type === 'lyric';
      if (lyric && st.phase !== 'listen') return;
      setVinyl(true);
      const url = await LG.Media.url(q.src);
      if (!url) { toast(`第 ${st.qi + 1} 題找不到音檔`); return; }
      const start = LG.toSec(q.start) || 0, end = LG.toSec(q.end);
      const myKey = `${st.qi}:${st.startedAt}`;
      clip.ontimeupdate = () => {
        if (!lyric && end != null && end > start && clip.currentTime >= end) { clip.pause(); setVinyl(false); }
        if (lyric) prompterAt(clip.currentTime);
      };
      clip.onended = () => {
        setVinyl(false);
        // 猜歌詞：歌曲播完自動開始 30 秒作答（後台預覽不動作）
        if (lyric && !isPreview) { const s = getS(); if (s.mode === 'song' && s.song.phase === 'listen' && `${s.song.qi}:${s.song.startedAt}` === myKey) run('answer'); }
      };
      clip.onerror = () => toast('音檔無法播放');
      const go = () => { clip.currentTime = start; clip.play().catch(() => toast('請先點一下畫面，瀏覽器才允許播放聲音')); };
      if (clip.getAttribute('src') !== url) { clip.setAttribute('src', url); clip.addEventListener('loadedmetadata', go, { once: true }); clip.load(); }
      else go();
    }

    function confetti() {
      const cv = $('#confetti'), cx = cv.getContext('2d');
      cv.width = innerWidth; cv.height = innerHeight;
      const colors = ['#ffe14d', '#ff3ea5', '#2ee6ff', '#ffffff', '#3ddc84', '#ff8a1f'];
      const ps = Array.from({ length: 220 }, () => ({
        x: Math.random() * cv.width, y: -Math.random() * cv.height, w: 6 + Math.random() * 8, h: 8 + Math.random() * 10,
        vy: 2 + Math.random() * 3, vx: -1 + Math.random() * 2, r: Math.random() * 6, vr: -.15 + Math.random() * .3,
        c: colors[Math.floor(Math.random() * colors.length)]
      }));
      const t0 = performance.now(), mode = S.mode;
      (function frame(t) {
        cx.clearRect(0, 0, cv.width, cv.height);
        ps.forEach(p => {
          p.x += p.vx; p.y += p.vy; p.r += p.vr;
          if (p.y > cv.height && t - t0 < 6000) { p.y = -20; p.x = Math.random() * cv.width; }
          cx.save(); cx.translate(p.x, p.y); cx.rotate(p.r); cx.fillStyle = p.c;
          cx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r))); cx.restore();
        });
        if (t - t0 < 10000 && S.mode === mode && S[mode].phase === 'final') requestAnimationFrame(frame);
        else cx.clearRect(0, 0, cv.width, cv.height);
      })(t0);
    }

    function render() {
      S = getS();
      syncWatch(S);
      const k = keyOf();
      $('#logo').innerHTML = S.mode === 'lobby' ? '' : logoBlocks(B().title);
      document.title = B().title;
      const tk = B().ticker.filter(Boolean), tkHtml = [0, 1].map(() => tk.map(t => `<span>${esc(t)}</span>`).join('')).join('');
      if ($('#track').innerHTML !== tkHtml) {
        const tr = $('#track');
        tr.innerHTML = tkHtml;
        const chars = tk.join('').length + tk.length * 4;
        tr.style.animationDuration = Math.max(20, chars * 0.28) + 's';
      }
      if (k !== viewKey) {
        stage.classList.toggle('calm', viewKey.startsWith('lobby') && k.startsWith('lobby'));
        viewKey = k;
        const keepAudio = S.mode === 'song' && (S.song.phase === 'question' || S.song.phase === 'listen');
        if (!keepAudio) clip.pause();
        stage.innerHTML = { lobby: viewLobby, song: viewSong, drama: viewDrama, quiz: viewQuiz }[S.mode]();
        $('.screen').classList.toggle('on-cover', S.mode === 'lobby' && !!S.lobby.cover);
        $('#game').textContent = S.mode === 'lobby' ? '' : MODE_NAME[S.mode];
        afterBuild();
        fitPrompter();
        if (document.fonts) document.fonts.ready.then(fitPrompter);
      }
      if (S.mode === 'song' && ['question', 'listen'].includes(S.song.phase)) {
        const q = LG.question('song', S.song.qi);
        const ck = `${S.song.qi}:${S.song.phase === 'listen' || q.type === 'name' ? S.song.startedAt : 'lyric'}`;
        if (ck !== clipKey) {
          // 猜歌詞：作答階段不重新播放（沿用聽歌階段）
          const fresh = !(q.type === 'lyric' && S.song.phase === 'question');
          clipKey = ck; replayN = S.song.replay || 0; wasOpen = true;
          // 題目提前發布：等倒數結束才放音樂
          const wait = S.song.startedAt - LG.now(), myCk = ck;
          if (fresh && wait > 0) setTimeout(() => { if (clipKey === myCk) playClip(); }, wait);
          else if (fresh && -wait < 8000) playClip();
        } else if ((S.song.replay || 0) !== replayN) {
          replayN = S.song.replay || 0;
          if (q.type === 'lyric' && S.song.phase === 'question') { clip.currentTime = 0; clip.onended = null; clip.ontimeupdate = null; clip.play().catch(() => {}); }
          else playClip();
        }
      }
      renderNext();
      patch();
    }

    document.addEventListener('keydown', e => {
      if (e.target.matches('input, textarea') || document.querySelector('.pin-back')) return;
      if ([' ', 'Enter', 'ArrowRight', 'PageDown'].includes(e.key)) {
        e.preventDefault();
        const b = $('#next') || $('[data-start]'); if (b) b.click();
      } else if ((e.key === 'h' || e.key === 'H') && $('#home')) $('#home').click();
      else if ((e.key === 'r' || e.key === 'R') && $('#replay')) $('#replay').click();
      else if (e.key === 'f' || e.key === 'F') toggleFull();
      else if (e.key === 'Escape' && !document.fullscreenElement && innerHeight >= screen.height - 2) toast('這是瀏覽器的全螢幕（F11），請再按一次 F11 離開');
    });

    const applyScale = () => { $('.screen').style.setProperty('--scale', getScale() / 100); };
    Store.subscribe(k => {
      if (k === 'brand') viewKey = '';
      // 改判後結果、排名要重畫（作答中、說明頁不重畫，避免 QR Code 閃）
      if (k === 'res' && isGame(S.mode) && ['reveal', 'ranking', 'final'].includes(S[S.mode].phase)) viewKey = '';
      if (k === 'scale' || k === null) applyScale();
      if (k !== 'conn') render();
    });
    setInterval(patch, 250);
    applyScale();
    render();
  }

  /* =======================================================
     工作人員後台
     ======================================================= */
  function Admin() {
    document.title = '工作人員後台｜' + B().title;
    if (sessionStorage.getItem('lg-admin') !== '1') { app.innerHTML = ''; askPin(() => Admin()); return; }
    let tab = 'live', edTab = 'song', ed = null, saveTimer = 0;
    document.documentElement.style.fontSize = '18px';
    app.innerHTML = `<div class="admin">
      <header><h1>${logoBlocks(B().title)}<span>工作人員後台</span></h1>
        <div class="row"><span class="conn" id="conn"></span><span class="save-state" id="saved"></span>
          <button class="ghost small" id="openShow">回到大螢幕</button>
          <button class="ghost small" id="openPlay">開啟手機作答頁（測試）</button></div></header>
      <div class="atabs" id="atabs"></div>
      <div class="live-top" id="liveTop">
        <div class="pv-box"><div class="pv-label">大螢幕即時預覽</div><div class="pv" id="pv"><iframe src="${baseUrl}?preview" tabindex="-1" title="大螢幕預覽"></iframe></div></div>
        <div class="live-now" id="liveNow"></div>
      </div>
      <div id="body"></div></div>`;
    const fitPreview = () => { const pv = $('#pv'); if (pv.offsetWidth) pv.style.setProperty('--pv-scale', pv.offsetWidth / 1600); };
    addEventListener('resize', fitPreview);
    $('#openShow').onclick = () => { window.close(); setTimeout(() => { if (!window.closed) location.href = baseUrl; }, 300); };
    $('#openPlay').onclick = () => window.open(playerUrl, '_blank');
    const body = $('#body');
    const showConn = () => {
      $('#conn').innerHTML = !REMOTE ? '<span class="muted">示範模式（只限這台電腦）</span>'
        : Store.online() ? '<span class="ok-t">● 已連線</span>' : '<span class="ng-t">● 連線中斷</span>';
    };

    const HELP = {
      live: `<ol>
        <li><b>大螢幕即時預覽</b>：左上角顯示觀眾現在看到的畫面。</li>
        <li><b>▶ 下一步大按鈕</b>：和大螢幕右下的金色按鈕（空白鍵）一樣，一步一步往下走。</li>
        <li><b>三關</b>：「翻開」讓大螢幕的問號卡片翻牌；「進入」直接開始那一關；「蓋回」把卡片蓋回問號。</li>
        <li><b>遊戲中</b>：下方會出現該關的題目、答案、即時作答，可以跳題、改判。</li>
        <li><b>猜歌詞</b>：先聽歌，歌播完自動開始 30 秒作答；也可以按「開始作答」提早開始。</li></ol>`,
      bank: `<ol><li>選上方的遊戲，逐題修改，<b>自動儲存</b>。</li>
        <li>金曲猜歌詞：按「⏱ 對歌詞時間」，跟著音樂每唱到一句按一下，提詞機就會跟著歌詞走。</li>
        <li>上傳的檔案只存在這台電腦的瀏覽器裡，大螢幕要用同一台電腦。</li></ol>`,
      settings: `<ol><li>字級、節目名稱、跑馬燈修改後大螢幕會立即更新。</li><li>「全部重設」會清除分數與作答，題庫不受影響。</li></ol>`
    };
    let helpOpen = false;
    function renderTabs() {
      $('#atabs').innerHTML = [['live', '🎬 現場控制'], ['bank', '📝 題庫管理'], ['settings', '⚙ 設定']]
        .map(([k, n]) => `<button class="${tab === k ? 'on' : ''}" data-tab="${k}">${n}</button>`).join('') +
        `<button class="help-btn ${helpOpen ? 'on' : ''}" data-help title="操作說明">？</button>
         <div class="help-pop" ${helpOpen ? '' : 'hidden'}><b>操作說明</b>${HELP[tab]}</div>`;
    }
    $('#atabs').addEventListener('click', e => {
      if (e.target.closest('[data-help]')) { helpOpen = !helpOpen; renderTabs(); return; }
      const b = e.target.closest('[data-tab]');
      if (!b) return;
      tab = b.dataset.tab; ed = null; render();
    });
    function flashSaved(msg) {
      const el = $('#saved'); el.textContent = msg || '✔ 已儲存';
      clearTimeout(el._t); el._t = setTimeout(() => { el.textContent = ''; }, 2000);
    }

    /* ---------- 現場控制 ---------- */
    function liveNowHTML() {
      const S = getS(), st0 = nextStep(S);
      const st = st0 && st0.a !== 'uncover' ? st0 : null;
      const where = S.mode === 'lobby' ? (S.lobby.cover ? '封面' : allDone(S) ? '結尾畫面' : '節目單') : MODE_NAME[S.mode];
      const g = S.mode;
      return `<div class="panel now-panel">
        <div class="now-label">大螢幕現在</div>
        <div class="now-where">${esc(where)}</div>
        <div class="now-step">${S.mode === 'lobby' ? '' : esc(statusText(S))}
          ${isGame(g) && S[g].phase === 'question' ? `　剩 <b class="ok-t" data-remain></b> 秒` : ''}</div>
        ${st ? `<button class="next-big" data-run="${st.a}" data-o='${esc(JSON.stringify(st))}'>▶ ${esc(st.full || st.label)}</button>`
          : `<p class="muted now-hint">${S.mode === 'lobby' && !allDone(S) ? '請在下方選擇要進行的關卡' : ''}</p>`}
        <div class="now-sub">
          <button class="ghost" data-run="${allDone(S) ? 'unfinish' : 'home'}" ${S.mode === 'lobby' && !S.lobby.cover && !allDone(S) ? 'disabled' : ''}>回節目單</button>
          <button class="ghost" data-run="showCover" ${S.mode === 'lobby' && S.lobby.cover ? 'disabled' : ''}>顯示封面</button>
        </div></div>`;
    }

    function roundsHTML(S) {
      const L = S.lobby;
      return `<div class="panel"><div class="rounds-head"><h2>三關</h2>
          <button class="ghost small" data-run="coverAll" data-confirm="三關全部蓋回問號？（已玩紀錄也會清除）">全部蓋回</button></div>
        <div class="rounds" style="grid-template-columns:repeat(${GAMES.length}, 1fr)">${GAMES.map((g, i) => {
          const open = L.opened.includes(g.key), played = L.played.includes(g.key), now = S.mode === g.key;
          const state = now ? ['進行中', 'st-now'] : played ? ['已完成', 'st-done'] : open ? ['已翻開', 'st-open'] : ['未翻開', 'st-closed'];
          let btns = '';
          if (!open) btns = `<button data-run="flipCard" data-o='{"g":"${g.key}"}'>翻開</button>`;
          else if (now) btns = `<button disabled>進行中</button>`;
          else btns = `<button data-run="game" data-o='{"g":"${g.key}"}'>${played ? '再進入' : '進入'}</button>`;
          if (open) btns += `<button class="ghost small" data-run="coverCard" data-o='{"g":"${g.key}"}'>蓋回</button>`;
          return `<div class="round ${state[1]}" style="--c:${g.c}">
            <div class="r-top"><span class="r-no">第 ${i + 1} 關</span><span class="r-st">${state[0]}</span></div>
            <div class="r-ic">${g.icon}</div><div class="r-nm">${esc(g.name)}</div>
            <div class="r-btns">${btns}</div></div>`;
        }).join('')}</div></div>`;
    }

    function liveHTML() {
      const S = getS();
      return roundsHTML(S) + (isGame(S.mode) ? `<div class="game-area">${gameHTML(S, S.mode)}</div>` : '');
    }

    const qLabel = (g, q, i) => g === 'song' ? `${q.type === 'name' ? '猜歌名' : '猜歌詞'}｜${q.title}`
      : g === 'drama' ? `${q.prompt}（${q.answer}）` : q.q;
    function qBox(g, q) {
      if (g === 'song') return q.type === 'name'
        ? `🎵 ${esc(q.artist || '')}<div>答案：<span class="ans">${esc(q.title)}</span></div>`
        : `📝 《${esc(q.title)}》${esc(q.artist || '')}｜${(q.times || []).length ? '✔ 已對歌詞時間' : '<span class="ng-t">尚未對歌詞時間（提詞機會一次顯示全部歌詞）</span>'}
           <div>答案：<span class="ans">${esc(q.answers[0])}</span></div>`;
      if (g === 'drama') return `🖼️ ${esc(q.prompt)}<div>答案：<span class="ans">${esc(q.answer)}</span>（${LG.charLen(q.answer)} 字）</div>`;
      return `💡 ${esc(q.q)}<div>答案：<span class="ans">${q.answer}　${esc(q.opts[LETTERS.indexOf(q.answer)] || '')}</span></div>`;
    }

    function gameHTML(S, g) {
      const st = S[g], QS = LG.questions(g), q = LG.question(g, st.qi), per = LG.PER_PERSON[g];
      let html = `<div class="panel"><h2>${GAME[g].icon} ${esc(GAME[g].name)}</h2>`;
      if (q && !['intro', 'part'].includes(st.phase)) html += `<div class="qbox">${qBox(g, q)}</div>`;
      html += `<div class="row">
        ${g === 'song' && ['listen', 'question'].includes(st.phase) ? `<button class="ghost small" data-run="replay">🔁 重播音樂</button>` : ''}
        ${st.phase === 'listen' ? `<button class="small" data-run="answer">⏩ 開始作答</button>` : ''}
        ${st.phase === 'question' ? `<button class="ghost small" data-run="close" ${st.closedAt ? 'disabled' : ''}>⏹ 提前結束作答</button>
          <button class="ghost small" data-run="simulate">🧪 模擬作答（測試用）</button>` : ''}
        <select id="jump">${QS.map((x, i) => `<option value="${i}" ${i === st.qi ? 'selected' : ''}>第 ${i + 1} 題｜${esc(qLabel(g, x, i).slice(0, 40))}</option>`).join('')}</select>
        <button class="ghost small" data-jump>出這題</button>
        <button class="ghost small" data-run="intro">回遊戲說明</button>
        <button class="ghost small" data-run="restart" data-confirm="清除這一關所有分數與作答，從頭開始？">分數清除重來</button></div>`;
      if (st.phase === 'intro' || st.phase === 'part' || !q) {
        if (per) {
          const ps = Object.values(Store.children(`players:${S.sid}`));
          html += `<h3>已加入 ${ps.length} 人</h3><div class="joined names">${ps.map(p => `<span class="on">${esc(p.name)}</span>`).join('')}</div>`;
        } else {
          const joined = Store.children(`join:${S.sid}`);
          let cells = '';
          for (let t = 1; t <= S.tableCount; t++) cells += `<span class="${joined[LG.tableWho(t)] ? 'on' : ''}">${t}</span>`;
          html += `<h3>已加入 ${Object.keys(joined).length} / ${S.tableCount} 桌</h3><div class="joined">${cells}</div>`;
        }
      } else if (st.phase === 'question' || st.phase === 'listen') {
        const list = Object.entries(LG.answersOf(S, g, st.qi)).map(([who, a]) => ({ who, ...a })).sort((a, b) => a.at - b.at);
        const judge = a => g === 'song' ? LG.judgeSong(q, a.text) : g === 'drama' ? `${LG.dramaChars(q, a.text).chars} 字` : a.c === q.answer;
        const mark = v => v === true ? '<span class="ok-t">✔</span>' : v === false ? '<span class="ng-t">✘</span>' : esc(v);
        html += `<h3>即時作答（${list.length}${per ? ` / ${LG.joinedCount(S, g)} 人` : ` / ${S.tableCount} 桌`}）</h3>
          <div class="ans-scroll"><table class="anslist"><tr><th>${per ? '姓名' : '桌'}</th><th>答案</th><th>系統判定</th><th class="num">秒</th></tr>
          ${list.map(a => `<tr><td>${esc(LG.whoName(S, a.who))}</td><td>${esc(a.text != null ? a.text : a.c)}</td><td>${mark(judge(a))}</td>
          <td class="num">${((a.at - st.startedAt) / 1000).toFixed(1)}</td></tr>`).join('')}</table></div>`;
      } else {
        const rows = Object.entries(Store.children(LG.resKey(S, g, st.qi))).sort((a, b) => a[1].ms - b[1].ms);
        html += `<h3>本題結果（全對 ${rows.filter(r => r[1].correct).length} / 作答 ${rows.length}）</h3>
          <div class="ans-scroll"><table class="anslist"><tr><th>${per ? '姓名' : '桌'}</th><th>答案</th><th>判定</th><th class="num">得分</th><th></th></tr>
          ${rows.map(([who, r]) => `<tr><td>${esc(LG.whoName(S, who))}</td><td>${esc(r.text)}</td>
            <td>${r.correct ? '<span class="ok-t">✔</span>' : r.points > 0 ? '<span class="ok-t">△</span>' : '<span class="ng-t">✘</span>'}${r.override !== undefined ? ' <span class="muted">(改判)</span>' : ''}${r.late ? ' <span class="muted">(逾時)</span>' : ''}</td>
            <td class="num">${r.points}${g === 'drama' ? ' 字' : ''}</td><td><button class="ghost small" data-run="flip" data-o='${esc(JSON.stringify({ who }))}'>${r.correct ? '改判錯' : '改判對'}</button></td></tr>`).join('')}</table></div>
          <p class="note">系統判錯但其實對（同音字、簡體字等），按「改判對」，排名會立即更新。${g === 'drama' ? '八點檔改判對＝給滿字數。' : ''}</p>`;
      }
      return html + '</div>';
    }

    /* ---------- 題庫管理 ---------- */
    const tools = (list, i, n) => `<div class="ed-tools">
      <button class="ghost small" data-ed="up" data-list="${list}" data-i="${i}" ${i === 0 ? 'disabled' : ''} title="上移">↑</button>
      <button class="ghost small" data-ed="down" data-list="${list}" data-i="${i}" ${i === n - 1 ? 'disabled' : ''} title="下移">↓</button>
      <button class="ghost small" data-ed="del" data-list="${list}" data-i="${i}" title="刪除">🗑</button></div>`;
    const field = (label, path, val, opt = {}) => `<label class="field ${opt.wide ? 'wide' : ''}">${label}
      <input data-p="${path}" value="${esc(val == null ? '' : val)}" ${opt.ph ? `placeholder="${esc(opt.ph)}"` : ''} ${opt.num ? 'data-num inputmode="numeric"' : ''}></label>`;
    const fileField = (label, path, accept, src, preview) => `<div class="field wide">${label}
      <div class="file-row"><span class="fname" data-fname="${esc(src || '')}">${src ? '讀取中…' : '尚未上傳'}</span>
        <label class="ghost small" style="padding:.35em .8em;border:1px solid var(--panel-line);border-radius:9px">📁 ${src ? '更換檔案' : '上傳檔案'}
          <input type="file" accept="${accept}" data-file="${path}"></label>
        ${preview ? `<button class="ghost small" data-preview="${preview}">▶ 試聽</button>` : ''}</div></div>`;
    const TEMPLATES = {
      'song.questions': () => ({ type: 'name', title: '', artist: '', src: '', answers: [''], lines: [], times: [] }),
      'drama.items': () => ({ src: '', prompt: '', answer: '' }),
      'quiz.parts': () => ({ name: '新大題', items: [] })
    };
    const tmplFor = list => TEMPLATES[list] ? TEMPLATES[list]() : { q: '', opts: ['', '', '', ''], answer: 'A' };

    function bankHTML() {
      if (!ed) ed = JSON.parse(JSON.stringify(LG.bank()));
      const sub = `<div class="ed-tabs">${GAMES.map(g => `<button class="ghost ${edTab === g.key ? 'on' : ''}" data-edtab="${g.key}">${g.icon} ${esc(g.name)}</button>`).join('')}</div>`;
      let html = `<div class="row" style="margin-bottom:10px">${field('每題作答秒數', edTab + '.timeLimit', ed[edTab].timeLimit, { num: true })}</div>`;
      if (edTab === 'song') {
        const qs = ed.song.questions;
        html += `<div class="ed-list">${qs.map((q, i) => {
          const p = `song.questions.${i}`;
          return `<div class="ed-item"><div class="ed-top"><span class="ed-no">${i + 1}</span>
              <select data-p="${p}.type" data-rerender><option value="name" ${q.type === 'name' ? 'selected' : ''}>🎵 猜歌名</option>
                <option value="lyric" ${q.type === 'lyric' ? 'selected' : ''}>📝 猜歌詞</option></select>
              ${tools('song.questions', i, qs.length)}</div>
            <div class="ed-grid">${field('歌名', p + '.title', q.title)}${field('歌手', p + '.artist', q.artist)}
              ${fileField('音檔（mp3）', p + '.src', 'audio/*', q.src, p)}
              ${q.type === 'name'
                ? field('片段開始（分:秒，空白＝從頭）', p + '.start', q.start, { ph: '0:00' }) + field('片段結束（空白＝播到完）', p + '.end', q.end, { ph: '' })
                : `<label class="field wide">提詞機歌詞（一行一句；句尾加 * ＝快要猜了）<textarea data-lines="${p}" rows="${Math.max(4, (q.lines || []).length)}">${esc((q.lines || []).join('\n'))}</textarea></label>
                   <div class="field wide">歌詞時間<div class="file-row"><span class="fname">${(q.times || []).length ? `✔ 已對 ${q.times.length} 句` : '尚未對時間（一次顯示全部歌詞）'}</span>
                     <button class="ghost small" data-timing="${p}">⏱ 對歌詞時間</button></div></div>
                   <label class="field wide">正確答案（要猜的下一句）<input data-ans0="${p}" value="${esc(q.answers[0] || '')}"></label>`}
              <label class="field wide">其他也算對的寫法（用 ／ 分隔，可空白）<input data-extra="${p}" value="${esc(q.answers.slice(1).join('／'))}"></label></div></div>`;
        }).join('')}<button class="add-btn" data-ed="add" data-list="song.questions">＋ 新增題目</button></div>`;
      }
      if (edTab === 'drama') {
        const its = ed.drama.items;
        html += `<div class="ed-list">${its.map((it, i) => {
          const p = `drama.items.${i}`;
          return `<div class="ed-item"><div class="ed-top"><span class="ed-no">${i + 1}</span>${tools('drama.items', i, its.length)}</div><div class="ed-grid">
            ${field('題目（＿ 是要猜的字）', p + '.prompt', it.prompt, { wide: true })}
            ${field('答案（只放空格裡的字）', p + '.answer', it.answer)}
            ${fileField('圖片（jpg / png）', p + '.src', 'image/*', it.src)}</div></div>`;
        }).join('')}<button class="add-btn" data-ed="add" data-list="drama.items">＋ 新增題目</button></div>`;
      }
      if (edTab === 'quiz') {
        html += ed.quiz.parts.map((pt, pi) => {
          const p = `quiz.parts.${pi}`;
          return `<div class="bank-head"><input data-p="${p}.name" value="${esc(pt.name)}" style="max-width:420px">${tools('quiz.parts', pi, ed.quiz.parts.length)}</div>
            <div class="ed-list">${pt.items.map((q, ii) => {
              const ip = `${p}.items.${ii}`;
              return `<div class="ed-item"><div class="ed-top"><span class="ed-no">${ii + 1}</span>
                <label class="field" style="flex-direction:row;align-items:center;gap:6px">答案<select data-p="${ip}.answer">${LETTERS.map(L => `<option ${q.answer === L ? 'selected' : ''}>${L}</option>`).join('')}</select></label>
                ${tools(p + '.items', ii, pt.items.length)}</div><div class="ed-grid">
                ${field('題目', ip + '.q', q.q, { wide: true })}
                ${LETTERS.map((L, k) => field('選項 ' + L, `${ip}.opts.${k}`, q.opts[k])).join('')}</div></div>`;
            }).join('')}<button class="add-btn" data-ed="add" data-list="${p}.items">＋ 新增題目到「${esc(pt.name)}」</button></div>`;
        }).join('') + `<button class="add-btn" style="margin-top:14px" data-ed="add" data-list="quiz.parts">＋ 新增大題</button>`;
      }
      return `<div class="panel">${sub}<p class="note" style="margin:0 0 12px">修改會自動儲存，大螢幕與手機會立即使用新題目。上傳的檔案只存在這台電腦的瀏覽器裡。</p>${html}</div>`;
    }

    function saveEd(now) {
      clearTimeout(saveTimer);
      const go = () => { LG.saveBank(JSON.parse(JSON.stringify(ed))); flashSaved(); };
      if (now) go(); else saveTimer = setTimeout(go, 400);
    }
    function fillFileNames() {
      body.querySelectorAll('[data-fname]').forEach(el => {
        const src = el.dataset.fname;
        if (!src) return;
        if (src.startsWith('idb:')) { LG.Media.name(src).then(n => { el.textContent = '✔ ' + (n || src); }); return; }
        el.textContent = '資料夾檔案：' + src;
      });
    }
    let previewAudio = null;
    async function preview(path) {
      const q = LG.getPath(ed, path);
      const url = await LG.Media.url(q.src);
      if (!url) return;
      if (previewAudio) previewAudio.pause();
      const a = previewAudio = new Audio(url);
      const s = LG.toSec(q.start) || 0, e = LG.toSec(q.end);
      a.addEventListener('loadedmetadata', () => { a.currentTime = s; a.play(); }, { once: true });
      a.ontimeupdate = () => { if (e != null && e > s && a.currentTime >= e) a.pause(); };
    }

    /* 對歌詞時間：播放音檔，每唱到一句按一下（或空白鍵） */
    async function timingTool(path) {
      const q = LG.getPath(ed, path), lines = q.lines || [];
      if (!lines.length) { alert('請先填提詞機歌詞'); return; }
      const url = await LG.Media.url(q.src);
      if (!url) { alert('找不到音檔'); return; }
      const times = [];
      const back = document.createElement('div');
      back.className = 'pin-back';
      back.innerHTML = `<div class="pin-box timing"><h3>⏱ 對歌詞時間｜${esc(q.title)}</h3>
        <p class="note">按「開始」播放，每唱到下一句的第一個字就按「這句開始」（或空白鍵）。全部按完後按「儲存」。</p>
        <audio controls src="${esc(url)}"></audio>
        <ol class="tm-lines">${lines.map((l, i) => `<li data-tl="${i}"><span>${esc(LG.lineText(l))}</span><b></b></li>`).join('')}</ol>
        <div class="row" style="justify-content:center">
          <button class="ghost" data-x>取消</button><button class="ghost" data-again>重來</button>
          <button data-mark>這句開始（空白鍵）</button><button class="ok" data-save>儲存</button></div></div>`;
      document.body.appendChild(back);
      const au = back.querySelector('audio');
      const paint = () => back.querySelectorAll('[data-tl]').forEach((li, i) => {
        li.classList.toggle('done', i < times.length); li.classList.toggle('next', i === times.length);
        li.querySelector('b').textContent = times[i] != null ? times[i].toFixed(1) + ' 秒' : '';
      });
      const mark = () => { if (times.length < lines.length) { if (au.paused) au.play(); times.push(+au.currentTime.toFixed(2)); paint(); } };
      const key = e => { if (e.key === ' ') { e.preventDefault(); mark(); } };
      const close = () => { au.pause(); back.remove(); removeEventListener('keydown', key, true); };
      addEventListener('keydown', key, true);
      back.querySelector('[data-mark]').onclick = mark;
      back.querySelector('[data-again]').onclick = () => { times.length = 0; au.currentTime = 0; au.play(); paint(); };
      back.querySelector('[data-x]').onclick = close;
      back.querySelector('[data-save]').onclick = () => {
        if (times.length && times.length < lines.length && !confirm(`只對了 ${times.length} / ${lines.length} 句，還是要儲存嗎？`)) return;
        q.times = times.slice(); saveEd(true); close(); render();
      };
      paint();
    }

    /* ---------- 設定 ---------- */
    function settingsHTML() {
      const S = getS(), sc = getScale();
      return `<div class="cols"><div class="panel"><h2>大螢幕字級調整</h2>
          <div class="font-ctl"><span class="tt">T<small>T</small></span>
            <button class="ghost" data-scale="-1" ${sc <= SCALE_MIN ? 'disabled' : ''}>A−</button>
            <span class="pct">${sc}%</span>
            <button class="ghost" data-scale="1" ${sc >= SCALE_MAX ? 'disabled' : ''}>A+</button>
            <button class="ghost small" data-scale="0" ${sc === (D.defaultScale || 100) ? 'disabled' : ''}>恢復預設 ${D.defaultScale || 100}%</button></div>
          <p class="note">放大或縮小大螢幕上的標題、題目和卡片（${SCALE_MIN}%～${SCALE_MAX}%）。</p>
          <h2 style="margin-top:1.2rem">節目名稱</h2>
          <label class="field">主標題<input data-brand="title" value="${esc(B().title)}"></label>
          <label class="field" style="margin-top:8px">小標<input data-brand="subtitle" value="${esc(B().subtitle)}"></label>
          <label class="field" style="margin-top:8px">底部跑馬燈（一行一句）<textarea data-brand="ticker" rows="7">${esc(B().ticker.join('\n'))}</textarea></label>
          <h2 style="margin-top:1.2rem">現場設定</h2>
          <label class="field" style="max-width:220px">參賽桌數<input id="tables" type="number" min="2" max="60" value="${S.tableCount}"></label>
          <h3>連線方式</h3><p>${REMOTE ? 'Google Apps Script（手機、大螢幕、後台跨裝置連動）' : '示範模式：只有這台電腦的分頁會連動，手機連不進來。要正式使用請在 js/server-config.js 填 GAS 網址。'}</p>
          <h3>手機作答網址</h3><p style="word-break:break-all">${esc(playerUrl)}</p>
          <p class="note">各關說明頁的 QR Code 就是這個網址。</p></div>
        <div class="panel"><h2>重設</h2>
          <div class="row"><button class="red" data-reset="all">全部重設（分數、作答、加入名單、揭曉進度）</button></div>
          <p class="note">題庫不會被清除。正式開始前按一次，清掉排練的資料。</p>
          <div class="row" style="margin-top:1rem"><button class="ghost" data-reset="bank">還原預設題庫</button></div>
          <p class="note">把題庫換回 data.js 裡的預設題目，後台改過的題目、上傳的檔案設定、歌詞時間都會清掉。</p>
          <h3>後台密碼</h3>
          <div class="pin-form">
            <label class="field">目前密碼<input type="password" id="pinOld" autocomplete="off" inputmode="numeric"></label>
            <label class="field">新密碼<input type="password" id="pinNew" autocomplete="off" inputmode="numeric"></label>
            <label class="field">再輸入一次新密碼<input type="password" id="pinNew2" autocomplete="off" inputmode="numeric"></label>
            <button class="small" data-pin>變更密碼</button><span class="pin-msg" id="pinMsg"></span></div>
          <p class="note">忘記密碼時，可在 js/data.js 的 adminPin 看到原本的預設密碼，並按「還原預設密碼」。</p>
          <button class="ghost small" data-pin-reset ${Store.get('pin') ? '' : 'disabled'}>還原預設密碼</button></div></div>`;
    }

    function render() {
      syncWatch(getS());
      renderTabs(); showConn();
      $('#liveTop').hidden = tab !== 'live';
      if (tab === 'live') { $('#liveNow').innerHTML = liveNowHTML(); fitPreview(); }
      const sc = body.querySelector('.ans-scroll'), top = sc ? sc.scrollTop : 0;
      body.innerHTML = tab === 'live' ? liveHTML() : tab === 'bank' ? bankHTML() : settingsHTML();
      const sc2 = body.querySelector('.ans-scroll'); if (sc2) sc2.scrollTop = top;
      if (tab === 'bank') fillFileNames();
      tick();
    }
    $('#liveNow').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (b && !b.disabled && b.dataset.run) run(b.dataset.run, b.dataset.o ? JSON.parse(b.dataset.o) : {});
    });
    function tick() {
      const el = $('[data-remain]'), S = getS();
      if (el && isGame(S.mode)) { const pre = LG.preMs(S, S.mode); el.textContent = pre > 0 ? `（倒數 ${Math.ceil(pre / 1000)}）` : Math.ceil(LG.remainingMs(S, S.mode) / 1000); }
    }

    body.addEventListener('click', async e => {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      if (b.dataset.confirm && !confirm(b.dataset.confirm)) return;
      if (b.dataset.run) { run(b.dataset.run, b.dataset.o ? JSON.parse(b.dataset.o) : {}); return; }
      if (b.dataset.jump !== undefined) { run('go', { n: +$('#jump').value }); return; }
      if (b.dataset.edtab) { edTab = b.dataset.edtab; render(); return; }
      if (b.dataset.preview) { preview(b.dataset.preview); return; }
      if (b.dataset.timing) { timingTool(b.dataset.timing); return; }
      if (b.dataset.scale !== undefined) {
        const d = +b.dataset.scale, cur = getScale();
        const next = d === 0 ? (D.defaultScale || 100) : Math.min(SCALE_MAX, Math.max(SCALE_MIN, cur + d * SCALE_STEP));
        Store.set('scale', next); flashSaved(`✔ 字級 ${next}%`); render(); return;
      }
      if (b.dataset.pin !== undefined) {
        const o = $('#pinOld').value, n = $('#pinNew').value.trim(), n2 = $('#pinNew2').value.trim(), msg = $('#pinMsg');
        if (o !== adminPin()) { msg.textContent = '目前密碼不正確'; msg.className = 'pin-msg ng-t'; return; }
        if (n.length < 4) { msg.textContent = '新密碼至少 4 碼'; msg.className = 'pin-msg ng-t'; return; }
        if (n !== n2) { msg.textContent = '兩次輸入的新密碼不一樣'; msg.className = 'pin-msg ng-t'; return; }
        Store.set('pin', n); flashSaved('✔ 密碼已變更'); render(); return;
      }
      if (b.dataset.pinReset !== undefined && confirm('還原成預設密碼（js/data.js 的 adminPin）？')) { Store.del('pin'); flashSaved('✔ 已還原預設密碼'); render(); return; }
      if (b.dataset.reset === 'all' && confirm('全部重設？分數、作答紀錄、加入名單、節目單揭曉進度都會清除。')) { LG.resetAll(getS().tableCount); flashSaved('✔ 已重設'); render(); return; }
      if (b.dataset.reset === 'bank' && confirm('還原成預設題庫？目前題庫的修改會消失。')) { LG.resetBank(); ed = null; flashSaved('✔ 已還原'); render(); return; }
      if (b.dataset.ed) {
        const list = LG.getPath(ed, b.dataset.list), i = +b.dataset.i;
        if (b.dataset.ed === 'add') list.push(tmplFor(b.dataset.list));
        if (b.dataset.ed === 'del') { if (!confirm('確定刪除這一項？')) return; list.splice(i, 1); }
        if (b.dataset.ed === 'up' && i > 0) [list[i - 1], list[i]] = [list[i], list[i - 1]];
        if (b.dataset.ed === 'down' && i < list.length - 1) [list[i + 1], list[i]] = [list[i], list[i + 1]];
        saveEd(true); render();
      }
    });

    body.addEventListener('input', e => {
      const t = e.target;
      if (t.dataset.brand) {
        const v = t.dataset.brand === 'ticker' ? t.value.split('\n').map(s => s.trim()).filter(Boolean) : t.value;
        const b = { ...B(), [t.dataset.brand]: v, tickerVer: D.tickerVer };
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => { Store.set('brand', b); flashSaved(); }, 400);
        return;
      }
      if (tab !== 'bank') return;
      if (t.dataset.p !== undefined && t.dataset.rerender === undefined) {
        let v = t.value;
        if (t.dataset.num !== undefined) v = v === '' ? undefined : Math.max(5, parseInt(v, 10) || 0) || undefined;
        LG.setPath(ed, t.dataset.p, v);
        const m = t.dataset.p.match(/^(song\.questions\.\d+)\.title$/);
        if (m) { const q = LG.getPath(ed, m[1]); if (q.type === 'name') q.answers[0] = t.value; }
        saveEd();
      }
      if (t.dataset.lines) { LG.getPath(ed, t.dataset.lines).lines = t.value.split('\n').map(s => s.trim()).filter(Boolean); saveEd(); }
      if (t.dataset.ans0) { LG.getPath(ed, t.dataset.ans0).answers[0] = t.value; saveEd(); }
      if (t.dataset.extra) {
        const q = LG.getPath(ed, t.dataset.extra);
        q.answers = [q.answers[0] || ''].concat(t.value.split(/[／\/]/).map(s => s.trim()).filter(Boolean));
        saveEd();
      }
    });
    body.addEventListener('change', async e => {
      const t = e.target;
      if (t.dataset.rerender !== undefined) {
        LG.setPath(ed, t.dataset.p, t.value);
        const m = t.dataset.p.match(/^(song\.questions\.\d+)\.type$/);
        if (m) { const q = LG.getPath(ed, m[1]); q.answers[0] = t.value === 'name' ? q.title : ''; }
        saveEd(true); render();
      }
      if (t.tagName === 'SELECT' && t.dataset.p && t.dataset.rerender === undefined) { LG.setPath(ed, t.dataset.p, t.value); saveEd(true); }
      if (t.dataset.file && t.files[0]) {
        flashSaved('上傳中…');
        const id = await LG.Media.put(t.files[0]);
        LG.setPath(ed, t.dataset.file, id);
        saveEd(true); render();
      }
      if (t.id === 'tables') { const n = parseInt(t.value, 10); if (n >= 2 && n <= 60) { run('tables', { n }); flashSaved(); } }
    });

    Store.subscribe(k => {
      if (k === 'conn') { showConn(); return; }
      if (tab !== 'live') return;
      if (document.activeElement && document.activeElement.matches('#body input, #body select')) return;
      if (['state', 'ans', 'res', 'join', 'players', null].includes(k)) render();
    });
    setInterval(tick, 250);
    render();
  }

  /* =======================================================
     手機作答頁
     ======================================================= */
  function Player() {
    const LS = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} }, del: k => { try { localStorage.removeItem(k); } catch (e) {} } };
    let me = parseInt(params.get('t'), 10) || parseInt(LS.get('lg-table'), 10) || 0;
    let pid = LS.get('lg-pid');
    if (!pid) { pid = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); LS.set('lg-pid', pid); }
    let pname = LS.get('lg-pname') || '';
    let S = null, viewKey = '', sig = '', shownSig = '', mine = {}, regSid = '', joinSid = '', joining = false;
    // 知識王：GAS 給的代號（每一場 sid 不同）
    const myWho = sid => LS.get('lg-who:' + sid);
    app.innerHTML = '<div class="player" id="pl"></div>';
    const pl = $('#pl');

    // 自己的作答、結果、排名：需要時才向資料庫讀一次（不訂閱全部人的資料）
    function need(key) {
      if (key in mine) return mine[key];
      mine[key] = undefined;
      const mySig = sig;
      Store.fetch(key).then(v => { if (sig !== mySig) return; mine[key] = v == null ? null : v; render(); }).catch(() => {});
      return undefined;
    }
    const whoFor = g => LG.PER_PERSON[g] ? myWho(S.sid) : LG.tableWho(me);

    const header = g => LG.PER_PERSON[g]
      ? `<header><span class="tbadge"><i>👤</i>${esc(pname)}</span><button class="ghost small" data-rename>改名字</button></header>`
      : `<header><span class="tbadge"><i>${me}</i>第 ${me} 桌</span><button class="ghost small" data-change>換桌號</button></header>`;
    const center = (g, icon, big, small) => `${g !== null ? header(g) : ''}<div class="pcenter">
      <div class="icon">${icon}</div><div class="big caption">${big}</div><div class="small">${small || ''}</div></div>`;

    function viewPick() {
      let b = '';
      for (let t = 1; t <= S.tableCount; t++) b += `<button data-t="${t}">${t}</button>`;
      return `<div class="p-hero">${logoBlocks(B().title)}<br><span class="bubble">午宴遊戲</span></div>
        <p class="muted" style="text-align:center;margin:18px 0 0;font-weight:700">請選擇你的桌號<br>（金曲、猜台詞每桌只要一支手機作答）</p>
        <div class="tpick">${b}</div>`;
    }
    function viewName() {
      return `<div class="p-hero">${logoBlocks(B().title)}<br><span class="bubble">${esc(D.quiz.title)}</span></div>
        <p class="muted" style="text-align:center;margin:18px 0 6px;font-weight:700">每個人都可以玩！請輸入你的名字<br>（會顯示在大螢幕排行榜）</p>
        <input id="pname" maxlength="10" placeholder="例如：數位部 小明" value="${esc(pname)}" style="font-size:1.3rem;text-align:center">
        <button class="send" id="nameOk">加入</button>`;
    }
    function rankLine(g) {
      const r = need(LG.rankKey(S, g, whoFor(g)));
      return r ? `目前第 <b style="color:var(--yellow)">${r.rank}</b> 名・總分 <b style="color:var(--yellow)">${r.score}</b> ${UNIT[g]}` : '';
    }

    function viewGame(g) {
      const st = S[g], q = LG.question(g, st.qi), n = LG.questions(g).length, who = whoFor(g);
      if (st.phase === 'intro' || (!q && st.phase !== 'part')) return center(g, GAME[g].icon, '準備好了嗎？', `${esc(GAME[g].name)}<br>題目開始後，這裡會出現作答畫面`);
      if (st.phase === 'part') return center(g, '📣', esc(splitPart(LG.partOf(g, LG.question(g, st.next)))[1]), esc(splitPart(LG.partOf(g, LG.question(g, st.next)))[0]) + '　準備開始');
      if (st.phase === 'listen') return center(g, '🎧', '仔細聽歌', `《${esc(q.title)}》<br>歌曲停下來後，要打出下一句（${LG.charLen(q.answers[0])} 個字）`);
      const chips = `<div class="chips"><span class="chip">第 ${st.qi + 1} / ${n} 題</span>${LG.partOf(g, q) ? `<span class="chip line">${esc(splitPart(LG.partOf(g, q))[1])}</span>` : ''}</div>`;
      if (st.phase === 'question') {
        const ms = LG.remainingMs(S, g);
        const a = need(LG.ansKey(S, g, st.qi, who));
        const timer = `<div class="ptimer" data-pt><span>剩餘時間</span><b data-sec></b></div><div class="pbar"><i data-bar></i></div>`;
        if (a === undefined) return center(g, '⏳', '讀取中…', '');
        if (LG.preMs(S, g) > 0) return `${header(g)}<div class="pq">${chips}${g === 'quiz' ? `<div class="ask">${esc(q.q)}</div>` : g === 'drama' ? `<div class="ask">${fillPrompt(q.prompt, '')}</div>` : ''}</div>
          <div class="pcenter"><div class="icon">⏱</div><div class="big caption" data-pre></div><div class="small">倒數結束就可以作答</div></div>`;
        if (a) {
          const txt = g === 'quiz' ? `${a.c}　${esc(q.opts[LETTERS.indexOf(a.c)] || '')}` : esc(a.text);
          return `${header(g)}<div class="pq">${chips}${g === 'quiz' ? `<div class="ask">${esc(q.q)}</div>` : ''}</div>${timer}
            <div class="sent"><div class="muted">✅ 已送出</div><b>${txt}</b><div class="muted" style="font-size:.9rem">等待公布解答…</div></div>`;
        }
        if (ms <= 0) return center(g, '⏰', '時間到', '這題已停止作答，等待下一題…');
        if (g === 'quiz') return `${header(g)}<div class="pq">${chips}<div class="ask">${esc(q.q)}</div></div>${timer}
          <div class="popts">${q.opts.map((o, i) => `<button class="popt o${i}" data-c="${LETTERS[i]}"><b>${LETTERS[i]}</b><span>${esc(o)}</span></button>`).join('')}</div>`;
        let ask;
        if (g === 'song' && q.type === 'name') ask = `<div class="ask">🎧 聽前奏，打出歌名</div>`;
        else if (g === 'song') ask = `<div class="muted">《${esc(q.title)}》</div><div class="lyric-s">${esc(LG.lineText((q.lines || []).slice(-1)[0] || ''))}</div>
          <div class="muted" style="font-size:.9rem;margin-top:4px">請打出下一句（${LG.charLen(q.answers[0])} 個字）</div>`;
        else ask = `<div class="ask">${fillPrompt(q.prompt, '')}</div>
          <div class="muted" style="font-size:.9rem;margin-top:4px">只打空格裡的 ${LG.charLen(q.answer)} 個字，不用空格和標點</div>`;
        return `${header(g)}<div class="pq">${chips}${ask}</div>${timer}
          <textarea id="ans" maxlength="60" placeholder="${g === 'song' ? (q.type === 'name' ? '輸入歌名' : '輸入歌詞') : '輸入台詞'}"></textarea>
          <button class="send" id="send">送出答案</button>
          <p class="muted" style="font-size:.85rem;text-align:center">每題只能送出一次，送出後不能修改</p>`;
      }
      if (st.phase === 'reveal') {
        const r = need(LG.resKey(S, g, st.qi, who));
        const ans = g === 'quiz' ? `${q.answer}　${esc(q.opts[LETTERS.indexOf(q.answer)] || '')}` : esc(LG.correctText(g, q));
        if (r === undefined) return center(g, '⏳', '公布解答中…', '');
        if (!r) return center(g, '⌛', '這題沒作答', `正確答案：${ans}`);
        if (g === 'drama') return r.correct
          ? center(g, '🎉', `全對！<br><span class="pts">+${r.points} 字</span>`, `用時 ${(r.ms / 1000).toFixed(1)} 秒`)
          : center(g, r.points ? '👍' : '😢', r.points ? `答對 ${r.points} / ${r.full} 字` : '答錯了', `你的答案：${esc(r.text)}<br>正確答案：${ans}`);
        return r.correct
          ? center(g, '🎉', `答對了！<br><span class="pts">+${r.points}</span>`, `用時 ${(r.ms / 1000).toFixed(1)} 秒`)
          : center(g, '😢', '答錯了', `你的答案：${esc(r.text)}<br>正確答案：${ans}`);
      }
      if (st.phase === 'ranking') return center(g, '🏆', '看大螢幕排名！', rankLine(g));
      return center(g, '👑', '遊戲結束', rankLine(g));
    }

    function render() {
      S = LG.getState();
      if (!S) { pl.innerHTML = `<div class="pcenter"><div class="icon">⏳</div><div class="big caption">等待主持人開始</div></div>`; return; }
      if (me > S.tableCount) me = 0;
      const g = isGame(S.mode) ? S.mode : null, st = g ? S[g] : null;
      // 題目或階段換了 → 清掉之前讀的資料
      const newSig = g ? `${S.sid}:${g}:${st.phase}:${st.qi}:${st.startedAt}` : S.sid;
      if (newSig !== sig) { sig = newSig; mine = {}; }
      const per = g && LG.PER_PERSON[g];
      // 加入：每桌記一次桌號；知識王記名字
      if (!per && me && joinSid !== S.sid) { joinSid = S.sid; Store.set(`join:${S.sid}:${LG.tableWho(me)}`, LG.now()); }
      if (per && pname && regSid !== S.sid && !joining) {
        joining = true;
        const sid = S.sid, old = myWho(sid), slot = old ? +old.slice(1) : 0;
        Store.join(sid, pname, pid, slot).then(w => { LS.set('lg-who:' + sid, w); regSid = sid; })
          .catch(() => setTimeout(() => { viewKey = ''; render(); }, 1500))
          .finally(() => { joining = false; viewKey = ''; render(); });
      }
      const timeUp = g && st.phase === 'question' && LG.remainingMs(S, g) <= 0;
      const before = g && LG.preMs(S, g) > 0;
      let html;
      if (per && !pname) html = viewName();
      else if (per && !myWho(S.sid)) html = center(null, '⏳', '加入中…', '請稍等，馬上就好');
      else if (!per && !me) html = viewPick();
      else if (!g) html = center(null, '📺', '請看大螢幕', `${me ? `第 ${me} 桌已加入<br>` : ''}遊戲開始時，這裡會出現作答畫面`);
      else html = viewGame(g);
      const k = `${sig}:${me}:${pname}:${timeUp}:${before}:${myWho(S.sid)}:${JSON.stringify(mine)}:${html.length}`;
      if (k !== viewKey) {
        // 正在打字時不要重畫（避免打到一半被清掉）
        const box = $('#ans'), sameQ = shownSig === sig;
        const typing = box && document.activeElement === box && sameQ && html.includes('id="ans"');
        if (!typing) {
          const draft = box && sameQ ? box.value : '';
          viewKey = k; shownSig = sig; pl.innerHTML = html;
          if (draft && $('#ans')) $('#ans').value = draft;
        }
      }
      tick();
    }

    function submit(choice) {
      const s = LG.getState(), g = s && s.mode;
      if (!isGame(g)) return;
      const st = s[g], who = whoFor(g), key = LG.ansKey(s, g, st.qi, who);
      if (st.phase !== 'question' || LG.remainingMs(s, g) <= 0) { alert('時間到了，無法送出'); return; }
      if (LG.preMs(s, g) > 0 || !who) return;
      if (mine[key]) return;
      let val;
      if (g === 'quiz') val = { c: choice, at: LG.now() };
      else {
        const box = $('#ans'), text = box ? box.value.trim() : '';
        if (!text) { if (box) box.focus(); return; }
        val = { text, at: LG.now() };
      }
      Store.set(key, val);
      mine[key] = val;
      viewKey = ''; render();
    }

    let lastUp = false, lastPre = false;
    function tick() {
      if (!S || !isGame(S.mode) || S[S.mode].phase !== 'question') return;
      const g = S.mode, q = LG.question(g, S[g].qi), ms = LG.remainingMs(S, g);
      const pre = LG.preMs(S, g), pe = $('[data-pre]');
      if (pe) pe.textContent = pre > 0 ? Math.ceil(pre / 1000) : '開始！';
      if ((pre > 0) !== lastPre) { lastPre = pre > 0; render(); return; }
      const sec = $('[data-sec]'); if (sec) sec.textContent = ms > 0 ? Math.ceil(Math.min(ms, LG.limitOf(g, q)) / 1000) + ' 秒' : '時間到';
      const pt = $('[data-pt]'); if (pt) pt.classList.toggle('hurry', ms <= 5000);
      const bar = $('[data-bar]'); if (bar) bar.style.width = Math.min(100, ms / LG.limitOf(g, q) * 100) + '%';
      // 時間到：換成不可作答的畫面
      const up = ms <= 0;
      if (up !== lastUp) { lastUp = up; if (up) { if (document.activeElement) document.activeElement.blur(); render(); } }
    }

    pl.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.t) { me = +b.dataset.t; LS.set('lg-table', me); joinSid = ''; viewKey = ''; render(); }
      if (b.dataset.change !== undefined) { me = 0; LS.del('lg-table'); viewKey = ''; render(); }
      if (b.dataset.rename !== undefined) { pname = ''; viewKey = ''; render(); }
      if (b.id === 'nameOk') {
        const v = ($('#pname').value || '').trim().slice(0, 10);
        if (!v) { $('#pname').focus(); return; }
        pname = v; LS.set('lg-pname', v); regSid = ''; viewKey = ''; render();
        return;
      }
      if (b.id === 'send') submit();
      if (b.dataset.c) submit(b.dataset.c);
    });
    pl.addEventListener('keydown', e => {
      if (e.target.id === 'ans' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
      if (e.target.id === 'pname' && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('#nameOk').click(); }
    });

    Store.subscribe(k => { if (k === 'state' || k === 'bank' || k === null) render(); });
    setInterval(tick, 250);
    render();
  }
  boot();
})();
