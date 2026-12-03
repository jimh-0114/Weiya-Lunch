/* =========================================================
   尾牙午宴遊戲｜共用核心
   Store：js/server-config.js 有填 GAS 網址 → 透過 Google Apps Script 連線（手機、大螢幕、後台跨裝置連動）
          沒填 → 示範模式，只有同一台電腦的分頁互相連動
   資料位置用「a:b:c」表示；GAS 那邊依類別切成小包存放
   ========================================================= */
(function () {
  'use strict';
  const D = window.GAME_DATA;
  const clone = o => o == null ? o : JSON.parse(JSON.stringify(o));
  const subs = [];
  const notify = k => subs.forEach(f => f(k));
  const top = k => String(k).split(':')[0];

  function getIn(tree, parts) {
    let o = tree;
    for (const p of parts) { if (o == null || typeof o !== 'object') return undefined; o = o[p]; }
    return o;
  }
  function setIn(tree, parts, v) {
    let o = tree;
    for (let i = 0; i < parts.length - 1; i++) {
      if (o[parts[i]] == null || typeof o[parts[i]] !== 'object') o[parts[i]] = {};
      o = o[parts[i]];
    }
    if (v == null) delete o[parts[parts.length - 1]]; else o[parts[parts.length - 1]] = v;
  }

  /* ---------- 示範模式：localStorage ---------- */
  function LocalStore() {
    const NS = 'lg6:';
    const all = () => { const o = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(NS)) o.push(k.slice(NS.length)); } return o; };
    function get(k) {
      const raw = localStorage.getItem(NS + k);
      if (raw != null) { try { return JSON.parse(raw); } catch (e) { return null; } }
      // 上層整包存的（例如 res:sid:song:3 整包，讀其中一桌）
      const parts = k.split(':');
      for (let i = parts.length - 1; i > 0; i--) {
        const up = localStorage.getItem(NS + parts.slice(0, i).join(':'));
        if (up != null) { const v = getIn(JSON.parse(up), parts.slice(i)); return v === undefined ? null : v; }
      }
      // 下層一筆一筆存的（例如 ans:sid:song:3:t5），組成一包
      const pre = k + ':';
      let out = null;
      all().filter(x => x.startsWith(pre)).forEach(x => {
        out = out || {};
        try { setIn(out, x.slice(pre.length).split(':'), JSON.parse(localStorage.getItem(NS + x))); } catch (e) {}
      });
      return out;
    }
    function del(k) {
      all().filter(x => x === k || x.startsWith(k + ':')).forEach(x => localStorage.removeItem(NS + x));
    }
    // 先寫新值、再清下層，避免其他分頁在中間讀到「沒有資料」
    function set(k, v) {
      if (v == null) { del(k); notify(top(k)); return; }
      localStorage.setItem(NS + k, JSON.stringify(v));
      all().filter(x => x.startsWith(k + ':')).forEach(x => localStorage.removeItem(NS + x));
      notify(top(k));
    }
    addEventListener('storage', e => { if (!e.key) notify(null); else if (e.key.startsWith(NS)) notify(top(e.key.slice(NS.length))); });
    return {
      mode: 'local', get, set, del: k => { del(k); notify(top(k)); },
      join: (sid, name, pid) => { set(`players:${sid}:${pid}`, { name, pid, at: Date.now() }); return Promise.resolve(pid); },
      fetch: k => Promise.resolve(get(k)), watch() {}, unwatch() {}, ready: () => Promise.resolve(),
      now: () => Date.now(), online: () => true, setPollMs() {}, watchingKeys: () => []
    };
  }

  /* ---------- 正式模式：Google Apps Script（GAS） ----------
     網頁定時問 GAS「這幾包資料有沒有更新」；寫入時依序送出，不會亂序 */
  function GasStore(url) {
    const DEPTH = { ans: 4, res: 4, rank: 3, join: 2, players: 2 };
    const chunkOf = k => { const p = String(k).split(':'); return p.slice(0, DEPTH[p[0]] || 1).join(':'); };
    const cache = {}, vers = {}, watching = new Set(), pending = {};
    let offset = 0, lastOk = 0, queue = Promise.resolve(), pollMs = 1500, timer = 0, polling = false;
    async function call(body, tries = 3) {
      for (let i = 0; ; i++) {
        try {
          const t0 = Date.now();
          const r = await window.fetch(url, { method: 'POST', body: JSON.stringify(body) });
          const j = await r.json(), t1 = Date.now();
          if (!j.ok) throw new Error(j.msg || '伺服器錯誤');
          // 用來回時間的中點估算和 GAS 的時間差（來回太久的不採用）
          if (j.now && t1 - t0 < 3000) offset = j.now - (t0 + t1) / 2;
          lastOk = t1; notify('conn');
          return j;
        } catch (e) {
          if (i >= tries - 1) { notify('conn'); throw e; }
          await new Promise(r => setTimeout(r, 600 * (i + 1)));
        }
      }
    }
    const isPending = nm => Object.keys(pending).some(p => pending[p] > 0 && (p === nm || nm.startsWith(p + ':') || p.startsWith(nm + ':')));
    function get(k) { const v = getIn(cache, k.split(':')); return v === undefined ? null : clone(v); }
    function set(k, v) {
      v = clone(v);
      setIn(cache, k.split(':'), v);
      notify(top(k));
      const c = chunkOf(k).length < k.length ? chunkOf(k) : k;
      pending[c] = (pending[c] || 0) + 1;
      queue = queue.then(() => call({ op: 'set', k, d: v }, 5))
        .catch(e => { console.error('寫入失敗', k, e); notify('fail'); })
        .finally(() => { pending[c]--; });
      return queue;
    }
    function fetch(k) {
      return call({ op: 'get', k }).then(j => { setIn(cache, k.split(':'), j.d); return j.d; });
    }
    async function pollOnce() {
      if (polling || !watching.size) return;
      polling = true;
      try {
        const w = [...watching], have = {};
        Object.keys(vers).forEach(nm => { if (w.some(p => nm === p || nm.startsWith(p + ':'))) have[nm] = vers[nm]; });
        const j = await call({ op: 'poll', w, v: have }, 1);
        const changed = new Set();
        Object.entries(j.c || {}).forEach(([nm, o]) => {
          if (isPending(nm)) return;
          vers[nm] = o.v; setIn(cache, nm.split(':'), o.d); changed.add(top(nm));
        });
        (j.del || []).forEach(nm => {
          if (isPending(nm)) return;
          delete vers[nm]; setIn(cache, nm.split(':'), null); changed.add(top(nm));
        });
        changed.forEach(notify);
      } catch (e) { /* 下一輪再試 */ }
      finally { polling = false; }
    }
    function loop() {
      clearTimeout(timer);
      // 加一點隨機，避免所有手機同一瞬間一起問
      timer = setTimeout(() => pollOnce().finally(loop), pollMs * (0.85 + Math.random() * 0.3));
    }
    return {
      mode: 'gas', get, set, del: k => set(k, null), fetch,
      // 知識王加入：GAS 幫忙找一個空格，回傳代號（p＋格號）
      join: (sid, name, pid, slot) => call({ op: 'join', sid, name, pid, slot }, 4).then(j => { setIn(cache, ['players', sid, j.who], { name, pid }); notify('players'); return j.who; }),
      watch(k) { if (!watching.has(k)) { watching.add(k); setTimeout(pollOnce, 50); } },
      unwatch(k) { watching.delete(k); },
      ready: async keys => { keys.forEach(k => watching.add(k)); await pollOnce(); loop(); },
      setPollMs(ms) { pollMs = ms; },
      now: () => Date.now() + offset, online: () => Date.now() - lastOk < 8000,
      watchingKeys: () => [...watching]
    };
  }

  const gasUrl = String(window.GAS_URL || '').trim();
  const Store = /^https:\/\/script\.google\.com\//.test(gasUrl) ? GasStore(gasUrl) : LocalStore();
  Store.subscribe = f => subs.push(f);
  Store.children = k => Store.get(k) || {};
  const now = () => Store.now();

  /* ---------- 狀態 ---------- */
  const GAME_KEYS = ['song', 'drama', 'quiz'];
  const newSid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const gameState = () => ({ phase: 'intro', qi: -1, startedAt: 0, closedAt: 0, next: 0, replay: 0 });
  function defaultState(tableCount) {
    const s = {
      sid: newSid(),
      tableCount: tableCount || D.tableCount,
      mode: 'lobby',
      lobby: { opened: [], played: [], current: null, cover: true }
    };
    GAME_KEYS.forEach(g => { s[g] = gameState(); });
    return s;
  }
  // 讀回來的資料補齊預設欄位
  function fixState(s) {
    if (!s) return s;
    s.lobby = Object.assign({ opened: [], played: [], current: null, cover: false }, s.lobby || {});
    s.lobby.opened = s.lobby.opened || []; s.lobby.played = s.lobby.played || [];
    GAME_KEYS.forEach(g => { s[g] = Object.assign(gameState(), s[g] || {}); });
    return s;
  }

  /* ---------- 題庫 ---------- */
  function defaultBank() {
    return {
      ver: D.bankVer,
      song: { timeLimit: D.song.timeLimit, questions: clone(D.song.questions) },
      drama: { timeLimit: D.drama.timeLimit, items: clone(D.drama.items) },
      quiz: { timeLimit: D.quiz.timeLimit, parts: clone(D.quiz.parts) }
    };
  }
  function fixBank(b) {
    b.song.questions = (b.song.questions || []).map(q => Object.assign({ answers: [''], lines: [], times: [] }, q));
    // 歌詞輪播秒數：試算表沒填就用 data.js 對好的
    b.song.questions.forEach(q => {
      const t = (D.song.lyricTimes || {})[String(q.src || '').split('/').pop()];
      if (q.type === 'lyric' && !(q.times || []).length && t && t.length === q.lines.length) q.times = t.slice();
    });
    b.drama.items = b.drama.items || [];
    b.quiz.parts = (b.quiz.parts || []).map(p => Object.assign({ items: [] }, p));
    b.quiz.parts.forEach(p => p.items.forEach(q => { q.opts = q.opts || ['', '', '', '']; }));
    return b;
  }
  // 題目以 Google 試算表為準（GAS 讀「金曲猜歌」「猜台詞」「知識王」分頁送來，sheet: true）；
  // 試算表沒填的關卡、或示範模式，用 data.js 的題目
  const fixSrc = (src, dir) => { src = String(src || '').trim(); return !src || /[\/:]/.test(src) ? src : dir + src; };
  let bankMemo = { saved: undefined, b: null };
  function bank() {
    const saved = Store.get('bank'), key = saved && saved.sheet ? JSON.stringify(saved) : '';
    if (bankMemo.b && bankMemo.saved === key) return bankMemo.b;
    const b = defaultBank();
    bankMemo = { saved: key, b };
    if (saved && saved.sheet) {
      if (saved.song && saved.song.length) b.song.questions = saved.song.map(q => Object.assign(q, { src: fixSrc(q.src, 'audio/') }));
      if (saved.drama && saved.drama.length) b.drama.items = saved.drama.map(q => Object.assign(q, { src: fixSrc(q.src, 'media/') }));
      if (saved.quiz && saved.quiz.length) b.quiz.parts = saved.quiz;
    }
    return fixBank(b);
  }
  function saveBank(b) { b.ver = D.bankVer; Store.set('bank', b); }
  function resetBank() { Store.del('bank'); }

  const getState = () => fixState(Store.get('state'));
  const saveState = s => Store.set('state', s);
  function ensureState() {
    let s = getState();
    if (!s) { s = defaultState(); saveState(s); }
    if (!s.tableCustom && s.tableCount !== D.tableCount) { s.tableCount = D.tableCount; saveState(s); }
    return s;
  }
  function resetAll(tableCount) {
    ['ans', 'res', 'rank', 'join', 'players'].forEach(k => Store.del(k));
    const s = defaultState(tableCount);
    s.tableCustom = !!tableCount && tableCount !== D.tableCount;
    saveState(s);
    return s;
  }

  /* ---------- 題目 ---------- */
  function questions(g) {
    const b = bank();
    if (g === 'song') return b.song.questions;
    if (g === 'drama') return b.drama.items;
    if (g === 'quiz') return b.quiz.parts.flatMap(p => p.items.map(q => Object.assign({ part: p.name }, q)));
    return [];
  }
  const question = (g, i) => questions(g)[i];
  // 分部分：金曲依題型、知識王依大題；八點檔不分
  function partOf(g, q) {
    if (!q) return '';
    if (g === 'song') return D.song.parts[q.type] || '';
    if (g === 'quiz') return q.part || '';
    return '';
  }
  const limitOf = (g, q) => ((q && q.timeLimit) || bank()[g].timeLimit || 30) * 1000;
  const isLyric = (g, q) => g === 'song' && q && q.type === 'lyric';
  const correctText = (g, q) => !q ? '' : g === 'song' ? (q.type === 'name' ? q.title : q.answers[0]) : g === 'drama' ? q.answer : q.answer;

  /* ---------- 作答者 ----------
     每桌：t1、t2…（加 t 是為了不讓資料庫把它變成陣列）；知識王每人：p 開頭的代號 */
  const PER_PERSON = { quiz: D.quizPerPerson !== false };
  const tableWho = t => 't' + t;
  function whoList(s, g) {
    if (PER_PERSON[g]) return Object.keys(Store.children(`players:${s.sid}`));
    return Array.from({ length: s.tableCount }, (_, i) => tableWho(i + 1));
  }
  function whoName(s, who) {
    if (/^t\d+$/.test(who)) return `第 ${who.slice(1)} 桌`;
    const p = Store.get(`players:${s.sid}:${who}`);
    return p && p.name ? p.name : '（未命名）';
  }
  // 加入名單：金曲一份；從金曲換到猜台詞要重新選桌號，所以猜台詞另一份
  const joinKey = (s, g) => g === 'drama' ? `join:${s.sid}-drama` : `join:${s.sid}`;
  const joinedTables = (s, g) => Object.keys(Store.children(joinKey(s, g)));
  const joinedCount = (s, g) => PER_PERSON[g] ? Object.keys(Store.children(`players:${s.sid}`)).length : joinedTables(s, g).length;

  const ansKey = (s, g, qi, who) => `ans:${s.sid}:${g}:${qi}` + (who ? ':' + who : '');
  const resKey = (s, g, qi, who) => `res:${s.sid}:${g}` + (qi != null ? ':' + qi : '') + (who ? ':' + who : '');
  const rankKey = (s, g, who) => `rank:${s.sid}:${g}` + (who ? ':' + who : '');
  const answersOf = (s, g, qi) => Store.children(ansKey(s, g, qi));

  /* ---------- 時間 ---------- */
  function deadline(s, g) {
    const st = s[g], q = question(g, st.qi);
    if (!q || st.phase !== 'question') return 0;
    let d = st.startedAt + limitOf(g, q);
    if (st.closedAt) d = Math.min(d, st.closedAt);
    return d;
  }
  const remainingMs = (s, g) => Math.max(0, deadline(s, g) - now());
  // 題目提前發布：還沒到開始時間時，剩幾毫秒開始
  const preMs = (s, g) => s[g].phase === 'question' ? Math.max(0, s[g].startedAt - now()) : 0;
  function toSec(v) {
    if (v === '' || v == null) return null;
    if (typeof v === 'number') return v;
    const p = String(v).split(':').map(Number);
    return p.length === 2 ? p[0] * 60 + p[1] : p[0];
  }

  /* ---------- 判分 ---------- */
  const VARIANTS = {
    '癡': '痴', '臺': '台', '妳': '你', '祢': '你', '她': '他', '祂': '他', '牠': '他', '複': '復',
    '裏': '裡', '爲': '為', '着': '著', '喫': '吃', '麽': '麼', '么': '麼', '衆': '眾', '羣': '群', '份': '分'
  };
  function normalize(str) {
    const s = String(str || '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}ˉˊˇˋ˙]/gu, '');
    return Array.from(s).map(c => VARIANTS[c] || c).join('');
  }
  function lev(a, b) {
    a = Array.from(a); b = Array.from(b);
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  }
  function judgeSong(q, text) {
    let input = normalize(text);
    if (!input) return false;
    // 猜歌詞：要跟答案完全一樣（不算空格、標點），少打、打錯一個字都不給分
    if (q.type === 'lyric') return (q.answers || []).filter(Boolean).some(ans => normalize(ans) === input);
    String(q.artist || '').split(/[、,，&＆\/]/).map(normalize).filter(Boolean)
      .forEach(a => { if (input !== a) input = input.split(a).join(''); });
    return (q.answers || []).filter(Boolean).some(ans => {
      const a = normalize(ans);
      if (input === a) return true;
      if (D.song.fuzzy === false) return false;
      const len = Array.from(a).length, tol = len >= 10 ? 2 : len >= 5 ? 1 : 0;
      return tol > 0 && lev(input, a) <= tol;
    });
  }
  // 猜台詞：逐字比對。同位置同字算一個字；少打或多打一個字，後面照順序對得上也算
  // q.alt：其他也算對的寫法（例如 ㄟ／欸／耶），取對最多字的那個
  function matchChars(a, b) {
    let pos = 0;
    a.forEach((c, i) => { if (b[i] === c) pos++; });
    if (b.length > a.length + 2) return pos;           // 亂打一長串不給順序分
    const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
      dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
    return Math.max(pos, dp[a.length][b.length]);
  }
  function dramaChars(q, text) {
    const b = Array.from(normalize(text)), full = Array.from(normalize(q.answer)).length;
    let best = 0;
    [q.answer, ...(q.alt || [])].filter(Boolean).forEach(ans => {
      const a = Array.from(normalize(ans));
      if (!a.length) return;
      const n = matchChars(a, b);
      const exact = n === a.length && b.length === a.length;
      best = Math.max(best, exact ? full : Math.min(full - 1, Math.round(n / a.length * full)));
    });
    return { chars: best, full };
  }
  const pointsFor = (ms, lim) => Math.round(1000 - 500 * Math.min(Math.max(ms / lim, 0), 1));
  const charLen = str => Array.from(normalize(str)).length;
  const secsLeft = (ms, lim) => Math.max(0, Math.ceil((lim - ms) / 1000));
  const songPoints = (q, ms, lim) => secsLeft(ms, lim) + charLen(q.answers[0]);

  function grade(g, q, a, ms, lim) {
    // 金曲：答對＝送出時剩下的秒數＋答案字數（一個字一分）；猜歌詞要完全打對
    if (g === 'song') { const ok = judgeSong(q, a.text); return { correct: ok, points: ok ? songPoints(q, ms, lim) : 0 }; }
    // 猜台詞：跟金曲一樣，全對才得分＝剩下的秒數＋字數
    if (g === 'drama') { const r = dramaChars(q, a.text), ok = r.chars === r.full; return { correct: ok, points: ok ? secsLeft(ms, lim) + r.full : 0, full: r.full }; }
    if (g === 'quiz') { const ok = a.c === q.answer; return { correct: ok, points: ok ? pointsFor(ms, lim) : 0 }; }
    return { correct: false, points: 0 };
  }
  function pointsWhen(g, q, r, correct, lim) {
    if (g === 'drama') return correct ? secsLeft(r.ms, lim) + (r.full || charLen(q.answer)) : 0;
    if (g === 'song') return correct ? songPoints(q, r.ms, lim) : 0;
    return correct ? pointsFor(r.ms, lim) : 0;
  }

  /* 依收到的答案算出這題結果（保留主持人的改判） */
  function computeResults(s, g) {
    const st = s[g], q = question(g, st.qi), lim = limitOf(g, q);
    const end = deadline(s, g) + 800;   // 網路延遲寬限
    const prev = Store.children(resKey(s, g, st.qi));
    const res = {};
    Object.entries(answersOf(s, g, st.qi)).forEach(([who, a]) => {
      const ms = Math.max(0, a.at - st.startedAt), late = a.at > end;
      const auto = late ? { correct: false, points: 0, full: g === 'drama' ? charLen(q.answer) : undefined } : grade(g, q, a, ms, lim);
      const r = { text: a.text != null ? a.text : a.c, ms, late, auto: auto.correct, correct: auto.correct, points: auto.points, full: auto.full };
      const o = prev[who] ? prev[who].override : undefined;
      if (o !== undefined) { r.override = o; r.correct = o; r.points = o ? pointsWhen(g, q, r, true, lim) : 0; }
      res[who] = r;
    });
    return res;
  }
  function flipResult(s, g, qi, who) {
    const all = Store.children(resKey(s, g, qi)), r = all[who];
    if (!r) return;
    const q = question(g, qi), want = !r.correct;
    if (want === r.auto) {   // 改回系統判定
      delete r.override;
      const a = Store.get(ansKey(s, g, qi, who)) || { text: r.text, c: r.text };
      const gr = r.late ? { correct: false, points: 0 } : grade(g, q, a, r.ms, limitOf(g, q));
      r.correct = gr.correct; r.points = gr.points;
    } else { r.override = want; r.correct = want; r.points = want ? pointsWhen(g, q, r, true, limitOf(g, q)) : 0; }
    Store.set(resKey(s, g, qi), all);
  }

  /* 排名：總分高者在前；同分比答對題的總作答時間（短者在前） */
  function ranking(s, g) {
    const all = Store.children(resKey(s, g));
    const cur = Store.children(resKey(s, g, s[g].qi));
    const tot = {};
    whoList(s, g).forEach(w => { tot[w] = { score: 0, ms: 0 }; });
    Object.values(all).forEach(res => res && Object.entries(res).forEach(([w, r]) => {
      if (!tot[w]) tot[w] = { score: 0, ms: 0 };
      tot[w].score += r.points || 0;
      if (r.points > 0) tot[w].ms += r.ms || 0;
    }));
    const list = Object.entries(tot).map(([who, v]) => ({ who, score: v.score, ms: v.ms, gain: cur[who] ? cur[who].points : 0 }))
      .sort((a, b) => b.score - a.score || a.ms - b.ms || String(a.who).localeCompare(String(b.who), 'en', { numeric: true }));
    list.forEach((r, i) => { r.rank = i > 0 && list[i - 1].score === r.score && list[i - 1].ms === r.ms ? list[i - 1].rank : i + 1; });
    return list;
  }
  function saveRanking(s, g) {
    const map = {};
    ranking(s, g).forEach(r => { map[r.who] = { rank: r.rank, score: r.score }; });
    Store.set(rankKey(s, g), map);
  }

  /* ---------- 上傳的檔案（存在這台電腦的瀏覽器 IndexedDB） ---------- */
  const Media = (() => {
    let dbp = null;
    const urls = {};
    function db() {
      if (!dbp) dbp = new Promise((res, rej) => {
        const r = indexedDB.open('lg-media', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('files');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      return dbp;
    }
    async function put(file) {
      const id = 'idb:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      const d = await db();
      await new Promise((res, rej) => {
        const tx = d.transaction('files', 'readwrite');
        tx.objectStore('files').put({ blob: file, name: file.name, type: file.type }, id);
        tx.oncomplete = res; tx.onerror = () => rej(tx.error);
      });
      return id;
    }
    async function get(id) {
      const d = await db();
      return new Promise((res, rej) => {
        const r = d.transaction('files').objectStore('files').get(id);
        r.onsuccess = () => res(r.result || null); r.onerror = () => rej(r.error);
      });
    }
    async function url(src) {
      if (!src) return '';
      // Google 雲端硬碟的圖片分享連結 → 可以直接顯示的網址（檔案要設「知道連結的任何人」）
      const dv = /drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?.*id=)([\w-]{20,})/.exec(src);
      if (dv) return 'https://lh3.googleusercontent.com/d/' + dv[1];
      if (!src.startsWith('idb:')) return src;
      if (urls[src]) return urls[src];
      const rec = await get(src).catch(() => null);
      if (!rec) return '';
      return (urls[src] = URL.createObjectURL(rec.blob));
    }
    async function name(src) {
      if (!src || !src.startsWith('idb:')) return src || '';
      const rec = await get(src).catch(() => null);
      return rec ? rec.name : '（檔案遺失）';
    }
    return { put, url, name };
  })();

  /* ---------- 小工具 ---------- */
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const getPath = (o, p) => p.split('.').reduce((a, k) => a == null ? a : a[k], o);
  function setPath(o, p, v) { const ks = p.split('.'), last = ks.pop(); getPath(o, ks.join('.'))[last] = v; }
  const $ = (sel, root) => (root || document).querySelector(sel);
  // 歌詞句尾的 * ＝快要猜了
  const lineText = l => String(l || '').replace(/\*\s*$/, '');
  const lineStar = l => /\*\s*$/.test(String(l || ''));

  window.LG = {
    D, Store, now, GAME_KEYS, PER_PERSON, getState, saveState, ensureState, resetAll, defaultState,
    bank, saveBank, resetBank, defaultBank, Media,
    questions, question, partOf, limitOf, isLyric, correctText,
    tableWho, whoList, whoName, joinKey, joinedTables, joinedCount, ansKey, resKey, rankKey, answersOf,
    deadline, remainingMs, preMs, toSec, normalize, judgeSong, dramaChars, charLen, pointsFor,
    computeResults, flipResult, ranking, saveRanking,
    esc, $, getPath, setPath, lineText, lineStar
  };
})();
