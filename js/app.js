/* =========================================================
   尾牙午宴遊戲｜單一網址
   電腦開啟         → 大螢幕（台上筆電操作：右下「下一步」、左下工具鈕）
   手機開啟／?play  → 作答頁（金曲、猜台詞每桌一支；知識王每人一支）
   題目：Google 試算表「金曲猜歌」「猜台詞」「知識王」分頁（GAS 讀），沒有就用 data.js
   ========================================================= */
(function () {
  'use strict';
  const { D, Store, esc, $ } = LG;
  const app = $('#app');
  const params = new URLSearchParams(location.search);
  const isPhone = matchMedia('(pointer: coarse)').matches && innerWidth < 760;
  const role = (params.has('play') || isPhone) ? 'play' : 'show';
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
      Store.setPollMs(role === 'play' ? 2500 : 1000);
      app.innerHTML = `<div class="pcenter boot"><div class="icon">⏳</div><div class="big caption">連線中…</div></div>`;
      const keys = role === 'play' ? ['state', 'bank', 'brand'] : ['state', 'bank', 'brand', 'scale'];
      await Promise.race([Store.ready(keys), new Promise(r => setTimeout(r, 8000))]);
    }
    ({ show: Show, play: Player })[role]();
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
      case 'question': return { a: 'reveal', label: '公布解答', full: '公布解答' };
      case 'reveal':
        // 知識王題數多：只在每一部分最後一題、和全部結束時看排名
        if (g === 'quiz' && !last && !needPart(g, QS, st.qi + 1)) return goTo(st.qi + 1);
        return { a: 'ranking', label: '看排名', full: '看排名' };
      case 'ranking': return last ? { a: 'final', label: '最終排名', full: '公布最終排名' } : goTo(st.qi + 1);
      default: return { a: 'home', label: '回節目單', full: '闖關完成，回節目單' };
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
      case 'resetAll': LG.resetAll(getS().tableCount); break;
      case 'restart': {
        const s = getS();
        Store.del(`ans:${s.sid}:${g}`); Store.del(LG.resKey(s, g)); Store.del(LG.rankKey(s, g));
        update(x => { x[g] = { phase: 'intro', qi: -1, startedAt: 0, closedAt: 0, next: 0, replay: 0 }; });
        break;
      }
    }
  }

  function toast(msg) {
    const t = document.createElement('div');
    t.className = 'toast'; t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 4000);
  }

  // 八點檔題目：把 ＿ 依序換成答案（解答時用）
  function fillPrompt(prompt, answer) {
    const a = Array.from(answer || '');
    let i = 0;
    // 有答案：空格填紅字；沒答案：每個空格畫成一格，方便數字數
    return Array.from(prompt || '').map(c => c !== '＿' ? esc(c) : a.length ? `<em>${esc(a[i++] || '＿')}</em>` : '<em class="bl"></em>').join('');
  }
  const blanksHTML = text => `<div class="blanks">${Array.from(text || '').map((c, i) => /\s/.test(c) ? '<span class="gap"></span>' : `<span style="--i:${i}"></span>`).join('')}</div>`;

  /* =======================================================
     大螢幕
     ======================================================= */
  function Show() {
    let S = getS();
    app.innerHTML = `
      <div class="screen">
        <div class="ticker top" id="tickerTop" hidden><span class="tag">時光快報</span><div class="ticker-view"><div class="track" id="track"></div></div></div>
        <div class="frame"><i class="tl"></i><i class="tr"></i><i class="bl"></i><i class="br"></i></div>
        <div class="topbar"><span class="logo" id="logo"></span><span class="game" id="game"></span></div>
        <main id="stage"></main>
        <div class="bottom">
          <span class="tools" id="toolsMore"></span>
          <span id="homeWrap"></span>
          <span class="spacer"></span>
          <span id="nextWrap"></span>
        </div>
      </div>
      <canvas id="confetti"></canvas>
      <audio id="clip" preload="auto"></audio>`;
    const stage = $('#stage'), clip = $('#clip');
    let viewKey = '', wasOpen = false, clipKey = '', replayN = null, openedSeen = null, justFlipped = false;

    stage.addEventListener('click', e => {
      // 解答畫面：點某一桌改判對／錯（系統判錯但其實對，例如同音字）
      const fl = e.target.closest('[data-flip]');
      if (fl && isGame(S.mode) && S[S.mode].phase === 'reveal') {
        const t = fl.querySelector('.tn span').textContent, ok = fl.classList.contains('ok');
        if (confirm(`${t}改判為「${ok ? '錯' : '對'}」？${S.mode === 'drama' && !ok ? '（給滿字數）' : ''}`)) run('flip', { who: fl.dataset.flip });
        return;
      }
      if (S.mode !== 'lobby') return;
      if (S.lobby.cover) { run('uncover'); return; }
      const start = e.target.closest('[data-start]');
      if (start) { run('game', { g: start.dataset.start }); return; }
      if (e.target.closest('.zoom-card')) return;
      if (e.target.closest('[data-unzoom]')) { run('unzoom'); return; }
      const card = e.target.closest('[data-card]');
      if (card) run('flipCard', { g: card.dataset.card });
    });

    const toggleFull = () => {
      if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {});
    };

    function renderNext() {
      const st = S.mode === 'lobby' && S.lobby.zoom ? null : nextStep(S);
      $('#nextWrap').innerHTML = st ? `<button class="primary" id="next" title="空白鍵／→／簡報筆">${esc(st.label)} ▶</button>` : '';
      const b = $('#next');
      if (b) b.onclick = () => run(st.a, st);
      const onEnding = S.mode === 'lobby' && allDone(S);
      const showHome = S.mode !== 'lobby' || onEnding;
      $('#homeWrap').innerHTML = showHome ? `<button class="tool txt" id="home" title="回節目單（H）">${onEnding ? '↩ 返回' : '🏠 節目單'}</button>` : '';
      $('.bottom').classList.toggle('has-home', showHome);
      // 時光快報：節目單時放在畫面最上面
      const showTicker = S.mode === 'lobby' && !onEnding && !S.lobby.cover;
      $('#tickerTop').hidden = !showTicker;
      $('.screen').classList.toggle('has-ticker', showTicker);
      $('.screen').classList.add('slim');
      const h = $('#home');
      if (h) h.onclick = () => run(onEnding ? 'unfinish' : 'home');
      // 左下工具：只放現在用得到的
      const g = isGame(S.mode) ? S.mode : null, ph = g ? S[g].phase : '';
      const tools = [];
      if (g === 'song' && ['listen', 'question'].includes(ph)) tools.push(['replay', '🔁 重播', '重播音樂（R）']);
      if (g && ph === 'question' && !S[g].closedAt) tools.push(['close', '⏹ 停止作答', '時間還沒到就先停止作答']);
      if (g && ['listen', 'question', 'reveal'].includes(ph)) tools.push(['redo', '↻ 重出這題', '這題重新出題（已收到的答案會清掉）']);
      if (g && ph !== 'intro') tools.push(['restart', '↺ 這關重來', '清除這一關的分數，從遊戲說明重新開始']);
      if (!g && !S.lobby.cover) tools.push(['resetAll', '↺ 全部重來', '清除全部分數與加入名單，回到封面（正式開始前用）']);
      tools.push(['full', '⛶ 全螢幕', '全螢幕（F）']);
      $('#toolsMore').innerHTML = tools.map(([k, t, tip]) => `<button class="tool txt" data-tool="${k}" title="${tip}">${t}</button>`).join('');
      $('#toolsMore').querySelectorAll('[data-tool]').forEach(b => {
        b.onclick = () => {
          const k = b.dataset.tool;
          if (k === 'full') { toggleFull(); return; }
          if (k === 'restart' && !confirm(`「${GAME[g].name}」這關重來？這一關的分數和作答會清除。`)) return;
          if (k === 'resetAll' && !confirm('全部重來？所有分數、作答、加入名單都會清除，回到封面。\n（正式開始前用）')) return;
          if (k === 'resetAll') { run('resetAll'); return; }
          if (k === 'redo') { if (confirm(`重出第 ${S[g].qi + 1} 題？這題已收到的答案會清掉。`)) run('go', { n: S[g].qi }); return; }
          run(k);
        };
      });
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
        cells += `<div class="tcell ${cls}" style="--i:${t}" ${r ? `data-flip="${LG.tableWho(t)}" title="點一下改判"` : ''}>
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
      const tv = small => `<div class="tv drama-tv ${small || ''} enter"><div class="tv-screen"><img id="di" alt="">
          <div class="placeholder" data-ph hidden><b>第 ${st.qi + 1} 題</b><span class="ph-note">找不到圖片（請到後台題庫管理上傳）</span></div></div></div>`;
      if (st.phase === 'question') return `${head(g, q)}${tv('ask')}
        <div class="drama-answer on"><div class="da"><span class="a">${fillPrompt(q.prompt, '')}</span></div></div>
        <div class="drama-hint">只打空格裡的 <b>${LG.charLen(q.answer)}</b> 個字</div>${timerHTML(g)}`;
      const res = Store.children(LG.resKey(S, g, st.qi));
      const okN = Object.values(res).filter(r => r.correct).length;
      return `${head(g, q)}${tv('small')}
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
        if (lyric) { const s = getS(); if (s.mode === 'song' && s.song.phase === 'listen' && `${s.song.qi}:${s.song.startedAt}` === myKey) run('answer'); }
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
      else if ((e.key === 'r' || e.key === 'R') && $('[data-tool="replay"]')) $('[data-tool="replay"]').click();
      else if (e.key === 'f' || e.key === 'F') toggleFull();
      else if (e.key === 'Escape' && !document.fullscreenElement && innerHeight >= screen.height - 2) toast('這是瀏覽器的全螢幕（F11），請再按一次 F11 離開');
    });

    // 比較矮的螢幕（1366×768、1280×720）底部按鈕列占比較大，內容縮一點避免壓到
    const applyScale = () => { $('.screen').style.setProperty('--scale', getScale() / 100 * (innerHeight < 820 ? .92 : 1)); };
    addEventListener('resize', applyScale);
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
