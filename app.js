/* ============================================================
   Truth & Dare  —  serverless multiplayer party game
   Host-authoritative: the room creator owns the state and
   publishes it retained; everyone else sends actions.
   ============================================================ */

const $  = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));

const NS = 'tnd8x';
const BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt'
];

const CATS = {
  truth:     { ico:'💬', nm:'Truth',       ds:'Tell the truth',   key:'t' },
  dare:      { ico:'🔥', nm:'Dare',        ds:'Do it, prove it',  key:'d' },
  situation: { ico:'⚖️', nm:'Situation',   ds:'Save only one',    key:'s' },
  blooper:   { ico:'🎭', nm:'Blooper',     ds:'Sort the names',   key:'b' },
  likely:    { ico:'🫵', nm:'Most Likely', ds:'Name one of us',   key:'l' },
  rank:      { ico:'🪜', nm:'Rank It',     ds:'Rank everyone',    key:'r' }
};
const CATKEYS = ['truth','dare','situation','blooper','likely','rank'];

const SLOTS = [
  { k:'heart',  ico:'❤️', nm:'Heart' },
  { k:'brain',  ico:'🧠', nm:'Brain' },
  { k:'dog',    ico:'🐶', nm:'Dog Face' },
  { k:'friend', ico:'🤝', nm:'Friend' },
  { k:'poop',   ico:'💩', nm:'Poop' }
];

const REAX = ['😂','🔥','💀','👏','😳'];
const MEDALS = ['🥇','🥈','🥉','4️⃣','5️⃣','6️⃣','7️⃣','8️⃣'];
const AVC = ['#ff7a4d','#ffc93c','#4db8ff','#b07cff','#3ddc97','#ff5a6e','#6fd3ff','#ffa6d2'];

/* ---------------- ready-made prompts ---------------- */
const BANK = {
  truth: [
    "What is the most embarrassing thing on your phone right now?",
    "What is a lie you told someone this week?",
    "Who was the last person you searched for online?",
    "What is the dumbest reason you have ever cried?",
    "Rate everyone here out of 10. Be honest.",
    "What is the worst thing you have said about a friend?",
    "What is one habit of yours that nobody here knows about?",
    "Which person here would you never share a room with?",
    "What is the biggest secret you keep from your parents?",
    "What is something you pretend to like but actually hate?"
  ],
  dare: [
    "Do 15 pushups and send a photo in the middle of them.",
    "Send a selfie with the weirdest face you can make.",
    "Take a photo of your room exactly as it is. No cleaning.",
    "Show a photo of the last thing you ate.",
    "Put a towel on your head and take a serious passport photo.",
    "Hold ice on your face for 20 seconds, photo as proof.",
    "Show us your screen time for today.",
    "Take a photo standing on one leg holding a book on your head.",
    "Photo of you holding the ugliest item in your house.",
    "Take a photo of your last 3 search results."
  ],
  situation: [
    ["Your mom","Your best friend"],
    ["Your phone","Your pet"],
    ["Your crush","All your money"],
    ["Your laptop","Your sibling"],
    ["WiFi forever","Your closest friend"],
    ["Your favourite food","Your favourite person"],
    ["Your memories","Your future"],
    ["Your pet","Your savings"]
  ],
  blooper: [
    ["Your maths teacher","Your neighbour","Your ex","Your boss","Your cousin"],
    ["Your school principal","The group topper","Your landlord","Your first crush","Your gym trainer"],
    ["Your best friend","A random stranger","Your worst enemy","Your childhood friend","Your roommate"],
    ["Your favourite actor","Your least favourite teacher","Your barber","Your doctor","Your driver"]
  ],
  likely: [
    "Most likely to get arrested for something stupid",
    "Most likely to become famous",
    "Most likely to ghost the group chat",
    "Most likely to get married first",
    "Most likely to cry during a movie",
    "Most likely to forget their own birthday",
    "Most likely to fail and still brag about it",
    "Most likely to fight a stranger online",
    "Most likely to spend their whole salary in one day",
    "Most likely to fall asleep in a meeting"
  ],
  rank: [
    "Rank everyone on who would survive a zombie apocalypse",
    "Rank everyone on who lies the most",
    "Rank everyone on who would be the worst roommate",
    "Rank everyone on who spends the most money",
    "Rank everyone on who would make the best parent",
    "Rank everyone on who is actually the funniest",
    "Rank everyone on who panics first in an emergency",
    "Rank everyone on who is the most dramatic"
  ]
};

/* ---------------- identity ---------------- */
function uid(n){ const c='ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s=''; for(let i=0;i<n;i++) s+=c[Math.floor(Math.random()*c.length)]; return s; }
function pick(arr){ return arr[Math.floor(Math.random()*arr.length)]; }
let myId = localStorage.getItem('tnd_id');
if(!myId){ myId = uid(10)+Date.now().toString(36); localStorage.setItem('tnd_id', myId); }
let myName = localStorage.getItem('tnd_name') || '';

/* ---------------- runtime ---------------- */
let client = null, room = null, isHost = false;
let S = null;                 // game state
let imgs = {};                // imgId -> dataURL
let pendingImg = null;        // proof image I picked but have not sent
let rankPick = [];            // local ranking order while I build it
let lastRoundId = null;
let lastStateAt = 0;
let joinTries = 0, joinTimer = null, hbTimer = null, watchTimer = null;
let DRAFT = {};               // text kept across re-renders

const T = (leaf) => `${NS}/${room}/${leaf}`;

/* ============================================================
   NETWORK
   ============================================================ */
function setConn(txt, cls){
  const el = $('#conn'); el.textContent = txt; el.className = 'conn ' + (cls||'');
}

function connect(onReady){
  let i = 0;
  const tryOne = () => {
    if(i >= BROKERS.length){ setConn('could not connect — refresh the page','bad'); return; }
    const url = BROKERS[i++];
    setConn('connecting…','');
    let settled = false, c;
    try{
      c = mqtt.connect(url, {
        clientId: 'tnd_' + myId.slice(0,8) + '_' + uid(5),
        clean: true, keepalive: 30, reconnectPeriod: 3000, connectTimeout: 7000, protocolVersion: 4
      });
    }catch(e){ tryOne(); return; }

    const bail = setTimeout(() => {
      if(settled) return; settled = true;
      try{ c.end(true); }catch(e){}
      tryOne();
    }, 8000);

    c.on('connect', () => {
      if(settled && client !== c) return;
      settled = true; clearTimeout(bail);
      client = c; setConn('connected','ok');
      onReady();
    });
    c.on('reconnect', () => setConn('reconnecting…',''));
    c.on('close',   () => { if(client === c) setConn('offline','bad'); });
    c.on('error',   () => {
      if(settled) return; settled = true; clearTimeout(bail);
      try{ c.end(true); }catch(e){}
      tryOne();
    });
    c.on('message', onMessage);
  };
  tryOne();
}

function pub(topic, payload, retain){
  if(!client || !client.connected) return;
  try{ client.publish(topic, payload, { qos:0, retain: !!retain }); }catch(e){}
}
function sub(topic){ if(client) try{ client.subscribe(topic, {qos:0}); }catch(e){} }
function act(o){ o.from = myId; pub(T('act'), JSON.stringify(o), false); }

function onMessage(topic, buf){
  const parts = topic.split('/');
  const leaf = parts[2];
  if(leaf === 'img'){
    const id = parts[3], d = buf.toString();
    if(d){ imgs[id] = d; render(); }
    return;
  }
  if(leaf === 'state' && !isHost){
    let st; try{ st = JSON.parse(buf.toString()); }catch(e){ return; }
    if(!st || st.code !== room) return;
    lastStateAt = Date.now();
    S = st;
    if(joinTimer && S.players.some(p => p.id === myId)){ clearInterval(joinTimer); joinTimer = null; }
    render();
    return;
  }
  if(leaf === 'act' && isHost){
    let a; try{ a = JSON.parse(buf.toString()); }catch(e){ return; }
    if(applyAct(a)) pushState();
  }
}

function pushState(){
  if(!isHost || !S) return;
  S.ts = Date.now();
  const m = JSON.stringify(S);
  try{ localStorage.setItem('tnd_host_' + room, m); }catch(e){}
  pub(T('state'), m, true);
  lastStateAt = Date.now();
  render();
}

/* ============================================================
   HOST REDUCER
   ============================================================ */
function others(){ return S.players.filter(p => p.id !== S.round.actorId); }
function pByid(id){ return S.players.find(p => p.id === id); }
function nameOf(id){ const p = pByid(id); return p ? p.name : '—'; }

function newState(code){
  return { v:2, code, hostId:myId, started:false, players:[], turnIdx:0, round:null, history:[], ts:Date.now() };
}

const ACTOR_PHASES = ['answer','proof','choose','assign','nominate','ranking'];

function applyAct(a){
  if(!S || !a || !a.t) return false;
  const R = S.round;

  switch(a.t){

  case 'join': {
    const ex = S.players.find(p => p.id === a.from);
    if(ex){ const n = String(a.name||'').slice(0,14); if(n && n !== ex.name){ ex.name = n; return true; } return false; }
    S.players.push({ id:a.from, name:String(a.name||'Player').slice(0,14), used:[], chicken:0 });
    return true;
  }

  case 'leave': {
    const i = S.players.findIndex(p => p.id === a.from);
    if(i < 0) return false;
    S.players.splice(i,1);
    if(R && R.actorId === a.from) S.round = null;
    if(S.turnIdx >= S.players.length) S.turnIdx = 0;
    return true;
  }

  case 'start': {
    if(a.from !== S.hostId || S.started || S.players.length < 2) return false;
    S.started = true; S.turnIdx = 0; S.round = null;
    return true;
  }

  case 'pick': {
    if(!S.started || R) return false;
    const cur = S.players[S.turnIdx];
    if(!cur || cur.id !== a.from || !CATS[a.cat]) return false;
    if(cur.used.length >= CATKEYS.length) cur.used = [];
    if(cur.used.includes(a.cat)) return false;
    cur.used.push(a.cat);
    S.round = { id: uid(6), type:a.cat, actorId:a.from, phase:'collect', subs:{}, picked:null, reax:{} };
    return true;
  }

  case 'submit': {
    if(!R || R.phase !== 'collect' || a.from === R.actorId || !pByid(a.from)) return false;
    const p = a.p || {};
    if(R.type === 'situation'){
      const x = String(p.a||'').trim().slice(0,40), y = String(p.b||'').trim().slice(0,40);
      if(!x || !y) return false;
      R.subs[a.from] = { a:x, b:y };
    } else if(R.type === 'blooper'){
      const ns = (p.names||[]).map(n => String(n||'').trim().slice(0,24));
      if(ns.length !== 5 || ns.some(n => !n)) return false;
      R.subs[a.from] = { names: ns };
    } else {
      const q = String(p.q||'').trim().slice(0,300);
      if(!q) return false;
      R.subs[a.from] = { q };
    }
    if(others().every(o => R.subs[o.id])) pickOne();
    return true;
  }

  case 'picknow': {
    if(!R || R.phase !== 'collect' || a.from === R.actorId) return false;
    if(!Object.keys(R.subs).length) return false;
    pickOne(); return true;
  }

  case 'answer': {
    if(!R || R.phase !== 'answer' || a.from !== R.actorId) return false;
    const t = String(a.text||'').trim().slice(0,600); if(!t) return false;
    R.answer = t; R.phase = 'reveal'; return true;
  }

  case 'proof': {
    if(!R || R.phase !== 'proof' || a.from !== R.actorId || !a.imgId) return false;
    R.imgId = a.imgId; R.phase = 'approve'; return true;
  }

  case 'approve': {
    if(!R || R.phase !== 'approve' || a.from === R.actorId) return false;
    if(a.from !== R.picked.from && a.from !== S.hostId) return false;
    R.approvedBy = a.from; R.phase = 'reveal'; return true;
  }

  case 'choose': {
    if(!R || R.phase !== 'choose' || a.from !== R.actorId) return false;
    if(a.pick !== 'a' && a.pick !== 'b') return false;
    R.saved  = a.pick === 'a' ? R.picked.a : R.picked.b;
    R.burned = a.pick === 'a' ? R.picked.b : R.picked.a;
    R.phase = 'reveal'; return true;
  }

  case 'assign': {
    if(!R || R.phase !== 'assign' || a.from !== R.actorId) return false;
    const m = a.map || {};
    const vals = SLOTS.map(s => m[s.k]);
    if(vals.some(v => !v) || new Set(vals).size !== 5) return false;
    R.map = {}; SLOTS.forEach(s => R.map[s.k] = m[s.k]);
    R.phase = 'reveal'; return true;
  }

  case 'nominate': {
    if(!R || R.phase !== 'nominate' || a.from !== R.actorId) return false;
    if(!pByid(a.pid)) return false;
    R.chosen = a.pid; R.phase = 'reveal'; return true;
  }

  case 'rank': {
    if(!R || R.phase !== 'ranking' || a.from !== R.actorId) return false;
    const o = a.order || [];
    if(o.length !== S.players.length) return false;
    if(new Set(o).size !== o.length) return false;
    if(o.some(id => !pByid(id))) return false;
    R.order = o; R.phase = 'reveal'; return true;
  }

  case 'chicken': {
    if(!R || !ACTOR_PHASES.includes(R.phase) || a.from !== R.actorId) return false;
    const p = pByid(a.from); if(p) p.chicken = (p.chicken||0) + 1;
    R.chicken = true; R.phase = 'reveal'; return true;
  }

  case 'reax': {
    if(!R || R.phase !== 'reveal' || !REAX.includes(a.e) || !pByid(a.from)) return false;
    if(R.reax[a.from] === a.e) delete R.reax[a.from]; else R.reax[a.from] = a.e;
    return true;
  }

  case 'next': {
    if(!R || R.phase !== 'reveal') return false;
    S.history.unshift(buildHistory(R));
    if(S.history.length > 200) S.history.length = 200;
    S.round = null;
    if(S.players.length) S.turnIdx = (S.turnIdx + 1) % S.players.length;
    return true;
  }
  }
  return false;
}

function pickOne(){
  const R = S.round;
  const ids = Object.keys(R.subs);
  const f = ids[Math.floor(Math.random() * ids.length)];
  R.picked = Object.assign({ from:f }, R.subs[f]);
  R.phase = { truth:'answer', dare:'proof', situation:'choose',
              blooper:'assign', likely:'nominate', rank:'ranking' }[R.type];
}

function buildHistory(R){
  const h = { id:R.id, type:R.type, ts:Date.now(),
              actor:nameOf(R.actorId), from:nameOf(R.picked.from),
              reax:Object.values(R.reax||{}) };
  if(R.chicken){ h.chicken = true; h.q = R.picked.q || 'this turn'; return h; }
  if(R.type === 'truth'){ h.q = R.picked.q; h.a = R.answer; }
  if(R.type === 'dare'){ h.q = R.picked.q; h.imgId = R.imgId; h.ok = nameOf(R.approvedBy); }
  if(R.type === 'situation'){ h.saved = R.saved; h.burned = R.burned; }
  if(R.type === 'blooper'){ h.map = R.map; }
  if(R.type === 'likely'){ h.q = R.picked.q; h.chosen = nameOf(R.chosen); }
  if(R.type === 'rank'){ h.q = R.picked.q; h.order = R.order.map(nameOf); }
  return h;
}

/* ============================================================
   ROOM LIFECYCLE
   ============================================================ */
function startHeartbeat(){
  clearInterval(hbTimer);
  hbTimer = setInterval(() => { if(isHost && S) pushState(); }, 25000);
  clearInterval(watchTimer);
  watchTimer = setInterval(() => {
    if(isHost || !room) return;
    if(lastStateAt && Date.now() - lastStateAt > 75000) setConn('host looks offline','bad');
  }, 10000);
}

function createRoom(){
  const n = readName(); if(!n) return;
  room = uid(5); isHost = true;
  S = newState(room);
  S.players.push({ id:myId, name:n, used:[], chicken:0 });
  connect(() => { sub(T('act')); sub(T('img') + '/#'); pushState(); startHeartbeat(); });
  show('lobby'); render();
}

function joinRoom(){
  const n = readName(); if(!n) return;
  const code = ($('#in-code').value || '').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,5);
  if(code.length !== 5){ $('#home-err').textContent = 'Enter the 5 letter code'; return; }
  room = code; isHost = false; S = null; lastStateAt = 0;
  connect(() => {
    sub(T('state')); sub(T('img') + '/#');
    joinTries = 0;
    clearInterval(joinTimer);
    joinTimer = setInterval(() => {
      if(S && S.players.some(p => p.id === myId)){ clearInterval(joinTimer); joinTimer = null; return; }
      act({ t:'join', name:n });
      if(++joinTries > 12){
        clearInterval(joinTimer); joinTimer = null;
        if(!S){ show('home'); $('#home-err').textContent = 'Room not found. Check the code, and make sure the host still has the game open.'; }
      }
    }, 1500);
    act({ t:'join', name:n });
    startHeartbeat();
  });
  show('lobby'); render();
}

function leaveRoom(){
  if(room) act({ t:'leave' });
  setTimeout(() => {
    try{ if(client) client.end(true); }catch(e){}
    client = null; room = null; S = null; isHost = false;
    imgs = {}; pendingImg = null; rankPick = []; lastRoundId = null;
    clearInterval(joinTimer); clearInterval(hbTimer); clearInterval(watchTimer);
    setConn('connecting…',''); show('home');
  }, 200);
}

function readName(){
  const n = ($('#in-name').value || '').trim().slice(0,14);
  if(!n){ $('#home-err').textContent = 'Type your name first'; return null; }
  $('#home-err').textContent = '';
  myName = n; localStorage.setItem('tnd_name', n);
  return n;
}

/* ============================================================
   RENDER
   ============================================================ */
function show(id){
  $$('.screen').forEach(s => s.classList.remove('active'));
  $('#scr-' + id).classList.add('active');
  window.scrollTo(0,0);
}
function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function avc(n){ let h=0; for(let i=0;i<n.length;i++) h=(h*31+n.charCodeAt(i))>>>0; return AVC[h%AVC.length]; }
function av(n){ return `<div class="av" style="background:${avc(n)}">${esc((n||'?')[0].toUpperCase())}</div>`; }
function spin(){ return `<div class="spin"><i></i><i></i><i></i></div>`; }

function render(){
  if(!S) return;
  if(S.round && S.round.id !== lastRoundId){ lastRoundId = S.round.id; rankPick = []; pendingImg = null; }
  if(!S.round) lastRoundId = null;

  if(S.started){
    if($('#scr-history').classList.contains('active')){ renderHistory(); return; }
    if(!$('#scr-game').classList.contains('active')) show('game');
    $('#game-code').textContent = S.code;
    renderGame();
  } else {
    if(!$('#scr-lobby').classList.contains('active')) show('lobby');
    renderLobby();
  }
}

function renderLobby(){
  $('#lobby-code').textContent = S.code;
  $('#lobby-count').textContent = S.players.length;
  $('#lobby-players').innerHTML = S.players.map(p => `
    <div class="prow">${av(p.name)}
      <div class="pname">${esc(p.name)}</div>
      ${p.id === S.hostId ? '<span class="pill host">host</span>' : ''}
      ${p.id === myId ? '<span class="pill me">you</span>' : ''}
    </div>`).join('') || '<div class="hint">nobody here yet…</div>';

  const b = $('#btn-start');
  if(isHost){
    b.style.display = 'block';
    b.disabled = S.players.length < 2;
    b.textContent = S.players.length < 2 ? 'Waiting for players…' : 'Start Game';
    $('#lobby-hint').textContent = 'Share the code, let everyone join, then start.';
  } else {
    b.style.display = 'none';
    $('#lobby-hint').textContent = 'Waiting for the host to start…';
  }
}

function saveDrafts(){ $$('[data-d]').forEach(el => { DRAFT[el.getAttribute('data-d')] = el.value; }); }
function loadDrafts(){
  $$('[data-d]').forEach(el => {
    const k = el.getAttribute('data-d');
    if(DRAFT[k] != null && el.value !== DRAFT[k]) el.value = DRAFT[k];
  });
}
function clearDrafts(){ DRAFT = {}; }

function turnbar(){
  return `<div class="turnbar">` + S.players.map((p,i) => {
    const on = S.started && i === S.turnIdx && !S.round;
    const act = S.round && S.round.actorId === p.id;
    const dots = CATKEYS.map(c => `<i class="dot ${p.used.includes(c) ? CATS[c].key : 'u'}"></i>`).join('');
    return `<div class="tchip ${on||act?'on':''}">${av(p.name)}<span>${esc(p.name)}</span>
      ${p.chicken ? `<span class="chk">🐔${p.chicken}</span>` : ''}
      <span class="tdots">${dots}</span></div>`;
  }).join('') + `</div>`;
}

function waitChips(R){
  return `<div class="waitlist">` + others().map(o =>
    `<div class="wchip ${R.subs[o.id]?'done':''}">${R.subs[o.id]?'✓':'…'} ${esc(o.name)}</div>`
  ).join('') + `</div>`;
}

function reaxBar(R){
  const mine = R.reax ? R.reax[myId] : null;
  const counts = {};
  Object.values(R.reax||{}).forEach(e => counts[e] = (counts[e]||0)+1);
  return `<div class="reax">` + REAX.map(e =>
    `<button class="rx ${mine===e?'on':''}" data-reax="${e}">${e}${counts[e]?`<b>${counts[e]}</b>`:''}</button>`
  ).join('') + `</div>`;
}

function chickenBtn(){ return `<button class="btn text chicken" id="chicken">🐔 Chicken out (everyone will see)</button>`; }

function renderGame(){
  saveDrafts();
  const R = S.round;
  const cur = S.players[S.turnIdx];
  const meActor = R ? R.actorId === myId : (cur && cur.id === myId);
  let h = turnbar();

  /* ---------- choose a category ---------- */
  if(!R){
    const used = cur ? (cur.used.length >= CATKEYS.length ? [] : cur.used) : [];
    const left = CATKEYS.length - used.length;
    h += `<div class="stage">
      <div class="who">${meActor ? 'YOUR TURN' : esc(cur ? cur.name : '') + "'S TURN"}</div>
      <div class="title">${meActor ? 'What will you pick?' : 'Picking…'}</div>
      <p class="sub">${left === CATKEYS.length ? 'All 6 are open' : `${left} of 6 left in this round`}</p>
    </div>
    <div class="cats">` + CATKEYS.map(c => {
      const u = used.includes(c);
      return `<div class="cat ${c} ${u||!meActor?'used':''}" ${meActor&&!u?`data-pick="${c}"`:''}>
        <span class="ico">${CATS[c].ico}</span><span class="nm">${CATS[c].nm}</span><span class="ds">${CATS[c].ds}</span></div>`;
    }).join('') + `</div>`;
    if(!meActor) h += spin();
    return paint(h);
  }

  const C = CATS[R.type];
  h += `<div class="stage"><span class="badge ${R.type}">${C.nm}</span>
    <div class="title">${meActor ? 'You' : esc(nameOf(R.actorId))}</div></div>`;

  /* ---------- collecting ---------- */
  if(R.phase === 'collect'){
    const noun = R.type==='situation' ? 'two names' : R.type==='blooper' ? 'five names' : 'a question';
    if(meActor){
      h += `<div class="card"><p class="sub" style="text-align:center">Everyone else is writing ${noun}…</p>${waitChips(R)}${spin()}</div>`;
    } else if(R.subs[myId]){
      h += `<div class="card"><p class="sub" style="text-align:center">✓ Sent. Waiting for the rest…</p>${waitChips(R)}
        <button class="btn ghost" id="pick-now">Pick one now, don't wait</button></div>`;
    } else {
      h += `<div class="card">` + collectForm(R) + `</div>`;
    }
    return paint(h);
  }

  /* ---------- chickened out ---------- */
  if(R.chicken){
    h += `<div class="card"><div class="chickbox">🐔<div>${esc(nameOf(R.actorId))} chickened out</div></div>
      ${R.picked.q ? `<div class="qbox">${esc(R.picked.q)}<div class="qfrom">— from ${esc(nameOf(R.picked.from))}</div></div>` : ''}
      ${reaxBar(R)}<button class="btn primary" id="next">Next Turn &rarr;</button></div>`;
    return paint(h);
  }

  const P = R.picked;

  /* ---------- TRUTH ---------- */
  if(R.type === 'truth'){
    h += `<div class="card"><div class="qbox">${esc(P.q)}<div class="qfrom">— asked by ${esc(nameOf(P.from))}</div></div>`;
    if(R.phase === 'answer'){
      if(meActor) h += `<label>Your answer</label><textarea data-d="ans" placeholder="be honest…"></textarea>
        <button class="btn primary" id="sub-answer">Submit Answer</button>${chickenBtn()}`;
      else h += `<p class="sub" style="text-align:center">${esc(nameOf(R.actorId))} is typing an answer…</p>${spin()}`;
    } else {
      h += `<div class="abox">${esc(R.answer)}</div>
        <div class="qfrom" style="text-align:center">— ${esc(nameOf(R.actorId))}</div>
        ${reaxBar(R)}<button class="btn primary" id="next">Next Turn &rarr;</button>`;
    }
    return paint(h + `</div>`);
  }

  /* ---------- DARE ---------- */
  if(R.type === 'dare'){
    h += `<div class="card"><div class="qbox">${esc(P.q)}<div class="qfrom">— dared by ${esc(nameOf(P.from))}</div></div>`;
    if(R.phase === 'proof'){
      if(meActor){
        h += `<input type="file" accept="image/*" id="f-proof" style="display:none">
          <div class="upl ${pendingImg?'has':''}" id="upl-box">${pendingImg ? '✓ Photo ready — now submit it' : '📷 Add a photo as proof (required)'}</div>
          ${pendingImg ? `<img class="proof" src="${pendingImg.data}" alt="proof">` : ''}
          <button class="btn primary" id="sub-proof" ${pendingImg?'':'disabled'}>Submit Proof</button>${chickenBtn()}`;
      } else {
        h += `<p class="sub" style="text-align:center">${esc(nameOf(R.actorId))} is doing the dare. Waiting for proof…</p>${spin()}`;
      }
    } else {
      const im = imgs[R.imgId];
      h += im ? `<img class="proof" src="${im}" alt="proof" data-zoom="1">` : `<div class="upl">loading the photo…</div>`;
      if(R.phase === 'approve'){
        const canOk = !meActor && (myId === P.from || myId === S.hostId);
        h += canOk
          ? `<button class="btn ok" id="approve">✅ Dare completed</button>
             <div class="hint">you gave this dare, so you decide</div>`
          : `<p class="sub" style="text-align:center">Waiting for ${esc(nameOf(P.from))} to approve…</p>${spin()}`;
      } else {
        h += `<div class="verdict">✅ Done — approved by ${esc(nameOf(R.approvedBy))}</div>
              ${reaxBar(R)}<button class="btn primary" id="next">Next Turn &rarr;</button>`;
      }
    }
    return paint(h + `</div>`);
  }

  /* ---------- SITUATION ---------- */
  if(R.type === 'situation'){
    h += `<div class="card"><p class="sub" style="text-align:center">You can save only <b>one</b> of them.</p>
      <div class="qfrom" style="text-align:center">— situation by ${esc(nameOf(P.from))}</div>`;
    if(R.phase === 'choose'){
      if(meActor){
        h += `<div class="sit-pair">
          <div class="sit-card" data-choose="a"><div class="nm">${esc(P.a)}</div><div class="hintt">SAVE</div></div>
          <div class="sit-card" data-choose="b"><div class="nm">${esc(P.b)}</div><div class="hintt">SAVE</div></div></div>${chickenBtn()}`;
      } else {
        h += `<div class="sit-pair">
          <div class="sit-card"><div class="nm">${esc(P.a)}</div></div>
          <div class="sit-card"><div class="nm">${esc(P.b)}</div></div></div>
          <p class="sub" style="text-align:center">${esc(nameOf(R.actorId))} is deciding…</p>${spin()}`;
      }
    } else {
      const aSaved = R.saved === P.a;
      h += `<div class="sit-pair">
        <div class="sit-card ${aSaved?'saved':'burn'}"><div class="nm">${esc(P.a)}</div><div class="fx">${aSaved?'🛟':'🔥'}</div></div>
        <div class="sit-card ${aSaved?'burn':'saved'}"><div class="nm">${esc(P.b)}</div><div class="fx">${aSaved?'🔥':'🛟'}</div></div></div>
        <div class="verdict">🛟 <b>${esc(R.saved)}</b> saved &nbsp;·&nbsp; 💀 <b>${esc(R.burned)}</b> burned</div>
        ${reaxBar(R)}<button class="btn primary" id="next">Next Turn &rarr;</button>`;
    }
    return paint(h + `</div>`);
  }

  /* ---------- BLOOPER ---------- */
  if(R.type === 'blooper'){
    h += `<div class="card"><div class="qfrom" style="text-align:center;margin:0 0 6px">— five names from ${esc(nameOf(P.from))}</div>`;
    if(R.phase === 'assign'){
      h += `<div class="namechips">${P.names.map(n=>`<span class="nchip">${esc(n)}</span>`).join('')}</div>`;
      if(meActor){
        h += SLOTS.map(s => `<div class="slot"><span class="si">${s.ico}</span><span class="sl">${s.nm}</span>
          <select data-slot="${s.k}" data-d="sl_${s.k}"><option value="">— choose —</option>
          ${P.names.map(n=>`<option value="${esc(n)}">${esc(n)}</option>`).join('')}</select></div>`).join('');
        h += `<button class="btn primary" id="sub-assign">Lock it in</button>
              <div class="hint">each name goes in exactly one place</div>${chickenBtn()}`;
      } else {
        h += `<p class="sub" style="text-align:center">${esc(nameOf(R.actorId))} is sorting them…</p>${spin()}`;
      }
    } else {
      h += SLOTS.map(s => `<div class="slot"><span class="si">${s.ico}</span><span class="sl">${s.nm}</span>
        <span class="sv">${esc(R.map[s.k])}</span></div>`).join('');
      h += `${reaxBar(R)}<button class="btn primary" id="next">Next Turn &rarr;</button>`;
    }
    return paint(h + `</div>`);
  }

  /* ---------- MOST LIKELY ---------- */
  if(R.type === 'likely'){
    h += `<div class="card"><div class="qbox">${esc(P.q)}<div class="qfrom">— written by ${esc(nameOf(P.from))}</div></div>`;
    if(R.phase === 'nominate'){
      if(meActor){
        h += `<label>Point at one person</label><div class="nomlist">` + S.players.map(p =>
          `<button class="nom" data-nom="${p.id}">${av(p.name)}<span>${esc(p.name)}</span>${p.id===myId?'<em>yourself</em>':''}</button>`).join('') + `</div>${chickenBtn()}`;
      } else {
        h += `<p class="sub" style="text-align:center">${esc(nameOf(R.actorId))} is choosing someone…</p>${spin()}`;
      }
    } else {
      h += `<div class="bigpick">${av(nameOf(R.chosen))}<div class="bn">${esc(nameOf(R.chosen))}</div>
        <div class="bs">${esc(nameOf(R.actorId))} says it's you 🫵</div></div>
        ${reaxBar(R)}<button class="btn primary" id="next">Next Turn &rarr;</button>`;
    }
    return paint(h + `</div>`);
  }

  /* ---------- RANK IT ---------- */
  if(R.type === 'rank'){
    h += `<div class="card"><div class="qbox">${esc(P.q)}<div class="qfrom">— written by ${esc(nameOf(P.from))}</div></div>`;
    if(R.phase === 'ranking'){
      if(meActor){
        h += `<label>Tap in order — first tap is number 1</label><div class="ranklist">` + S.players.map(p => {
          const i = rankPick.indexOf(p.id);
          return `<button class="rnk ${i>=0?'on':''}" data-rank="${p.id}">
            <span class="pos">${i>=0 ? MEDALS[i]||(i+1) : '–'}</span>${av(p.name)}<span class="rn">${esc(p.name)}</span></button>`;
        }).join('') + `</div>
          <div class="btn-row">
            <button class="btn ghost" id="rank-reset">Reset</button>
            <button class="btn primary" id="sub-rank" ${rankPick.length===S.players.length?'':'disabled'}>Lock ranking</button>
          </div>${chickenBtn()}`;
      } else {
        h += `<p class="sub" style="text-align:center">${esc(nameOf(R.actorId))} is ranking everyone…</p>${spin()}`;
      }
    } else {
      h += `<div class="podium">` + R.order.map((id,i) =>
        `<div class="prow podrow"><span class="pos">${MEDALS[i]||(i+1)}</span>${av(nameOf(id))}
          <div class="pname">${esc(nameOf(id))}</div></div>`).join('') + `</div>
        ${reaxBar(R)}<button class="btn primary" id="next">Next Turn &rarr;</button>`;
    }
    return paint(h + `</div>`);
  }
}

function collectForm(R){
  const who = esc(nameOf(R.actorId));
  const sp = `<button class="btn ghost surprise" id="sfill">💡 Surprise me</button>`;
  if(R.type === 'truth')
    return `<label>A truth question for ${who}</label>
      <textarea data-d="q" placeholder="ask something they would rather not answer…"></textarea>
      ${sp}<button class="btn primary" id="sub-collect">Send</button>`;
  if(R.type === 'dare')
    return `<label>A dare for ${who}</label>
      <textarea data-d="q" placeholder="something they can photograph as proof…"></textarea>
      ${sp}<button class="btn primary" id="sub-collect">Send</button>`;
  if(R.type === 'likely')
    return `<label>Finish this for ${who} to answer</label>
      <textarea data-d="q" placeholder="Most likely to…"></textarea>
      ${sp}<button class="btn primary" id="sub-collect">Send</button>`;
  if(R.type === 'rank')
    return `<label>What should ${who} rank everyone on?</label>
      <textarea data-d="q" placeholder="Rank everyone on who…"></textarea>
      ${sp}<button class="btn primary" id="sub-collect">Send</button>`;
  if(R.type === 'situation')
    return `<label>Two names — ${who} can save only one</label>
      <input type="text" data-d="a" maxlength="40" placeholder="Name 1">
      <input type="text" data-d="b" maxlength="40" placeholder="Name 2" style="margin-top:9px">
      ${sp}<button class="btn primary" id="sub-collect">Send</button>`;
  return `<label>Five names — ${who} will put them on Heart, Brain, Dog Face, Friend and Poop</label>` +
    [0,1,2,3,4].map(i => `<input type="text" data-d="n${i}" maxlength="24" placeholder="Name ${i+1}" style="margin-top:9px">`).join('') +
    `${sp}<button class="btn primary" id="sub-collect">Send</button>`;
}

function paint(html){ $('#game-body').innerHTML = html; loadDrafts(); }

/* ---------------- history ---------------- */
function renderHistory(){
  const H = (S && S.history) || [];
  if(!H.length){ $('#hist-body').innerHTML = `<div class="empty">Nothing yet.<br>Play a few turns and it all shows up here.</div>`; return; }
  $('#hist-body').innerHTML = H.map(h => {
    let body = '';
    if(h.chicken)
      body = `<div class="hq">🐔 chickened out of: ${esc(h.q)}</div>`;
    else if(h.type === 'truth')
      body = `<div class="hq">${esc(h.q)}</div><div class="ha">${esc(h.a)}</div>`;
    else if(h.type === 'dare')
      body = `<div class="hq">${esc(h.q)}</div>` +
             (imgs[h.imgId] ? `<img class="proof" src="${imgs[h.imgId]}" data-zoom="1" alt="proof">` : `<div class="ha">photo not loaded</div>`) +
             `<div class="ha">✅ approved by ${esc(h.ok)}</div>`;
    else if(h.type === 'situation')
      body = `<div class="hq">🛟 ${esc(h.saved)} saved &nbsp;·&nbsp; 💀 ${esc(h.burned)} burned</div>`;
    else if(h.type === 'blooper')
      body = `<div class="hmap">${SLOTS.map(s=>`<span>${s.ico} ${esc(h.map[s.k])}</span>`).join('')}</div>`;
    else if(h.type === 'likely')
      body = `<div class="hq">${esc(h.q)}</div><div class="ha">🫵 ${esc(h.chosen)}</div>`;
    else
      body = `<div class="hq">${esc(h.q)}</div><div class="hmap">${h.order.map((n,i)=>`<span>${MEDALS[i]||(i+1)} ${esc(n)}</span>`).join('')}</div>`;
    const rx = (h.reax||[]).length ? `<div class="hrx">${h.reax.join(' ')}</div>` : '';
    return `<div class="hitem"><div class="hhead">
      <span class="badge ${h.type}">${CATS[h.type].nm}</span>
      <span class="hn">${esc(h.actor)}</span>
      <span class="ht">by ${esc(h.from)}</span></div>${body}${rx}</div>`;
  }).join('');
}

/* ============================================================
   IMAGE
   ============================================================ */
function compress(file, cb){
  const fr = new FileReader();
  fr.onload = () => {
    const im = new Image();
    im.onload = () => {
      const max = 900;
      let w = im.width, hh = im.height;
      if(w > hh && w > max){ hh = Math.round(hh * max / w); w = max; }
      else if(hh >= w && hh > max){ w = Math.round(w * max / hh); hh = max; }
      const cv = document.createElement('canvas'); cv.width = w; cv.height = hh;
      cv.getContext('2d').drawImage(im, 0, 0, w, hh);
      let q = 0.6, out = cv.toDataURL('image/jpeg', q);
      while(out.length > 480000 && q > 0.25){ q -= 0.12; out = cv.toDataURL('image/jpeg', q); }
      cb(out);
    };
    im.onerror = () => cb(null);
    im.src = fr.result;
  };
  fr.onerror = () => cb(null);
  fr.readAsDataURL(file);
}

/* ============================================================
   EVENTS
   ============================================================ */
$('#in-name').value = myName;
$('#btn-create').onclick = createRoom;
$('#btn-join').onclick = joinRoom;
$('#btn-leave').onclick = leaveRoom;
$('#btn-leave2').onclick = leaveRoom;
$('#btn-copy').onclick = () => {
  navigator.clipboard && navigator.clipboard.writeText(S ? S.code : '');
  $('#btn-copy').textContent = 'Copied'; setTimeout(()=>$('#btn-copy').textContent='Copy', 1200);
};
$('#btn-start').onclick = () => act({ t:'start' });
$('#btn-hist').onclick = () => { show('history'); renderHistory(); };
$('#btn-back').onclick = () => { show('game'); render(); };
$('#in-code').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g,''); });
$('#lightbox').onclick = () => $('#lightbox').classList.remove('on');

function surpriseFill(type){
  if(type === 'situation'){
    const [a,b] = pick(BANK.situation);
    $('[data-d="a"]').value = a; $('[data-d="b"]').value = b;
  } else if(type === 'blooper'){
    pick(BANK.blooper).forEach((n,i) => { $(`[data-d="n${i}"]`).value = n; });
  } else {
    $('[data-d="q"]').value = pick(BANK[type]);
  }
  saveDrafts();
}

document.addEventListener('click', e => {
  const z = e.target.closest('[data-zoom]');
  if(z){ $('#lightbox-img').src = z.getAttribute('src'); $('#lightbox').classList.add('on'); return; }

  const pk = e.target.closest('[data-pick]');
  if(pk){ clearDrafts(); act({ t:'pick', cat: pk.getAttribute('data-pick') }); return; }

  const ch = e.target.closest('[data-choose]');
  if(ch){ act({ t:'choose', pick: ch.getAttribute('data-choose') }); return; }

  const nm = e.target.closest('[data-nom]');
  if(nm){ act({ t:'nominate', pid: nm.getAttribute('data-nom') }); return; }

  const rk = e.target.closest('[data-rank]');
  if(rk){
    const id = rk.getAttribute('data-rank');
    const at = rankPick.indexOf(id);
    if(at >= 0) rankPick.splice(at, 1); else rankPick.push(id);
    render(); return;
  }

  const rx = e.target.closest('[data-reax]');
  if(rx){ act({ t:'reax', e: rx.getAttribute('data-reax') }); return; }

  const id = e.target.id;
  if(!id) return;
  const R = S && S.round;

  if(id === 'sfill' && R){ surpriseFill(R.type); return; }

  if(id === 'sub-collect' && R){
    let p;
    if(R.type === 'situation'){
      const a = ($('[data-d="a"]').value||'').trim(), b = ($('[data-d="b"]').value||'').trim();
      if(!a || !b) return flash('fill in both names');
      p = { a, b };
    } else if(R.type === 'blooper'){
      const names = [0,1,2,3,4].map(i => ($(`[data-d="n${i}"]`).value||'').trim());
      if(names.some(n => !n)) return flash('fill in all five names');
      p = { names };
    } else {
      const q = ($('[data-d="q"]').value||'').trim();
      if(!q) return flash('write something first');
      p = { q };
    }
    clearDrafts(); act({ t:'submit', p }); return;
  }

  if(id === 'pick-now'){ act({ t:'picknow' }); return; }

  if(id === 'sub-answer'){
    const t = ($('[data-d="ans"]').value||'').trim();
    if(!t) return flash('write an answer');
    clearDrafts(); act({ t:'answer', text:t }); return;
  }

  if(id === 'upl-box'){ $('#f-proof').click(); return; }

  if(id === 'sub-proof'){
    if(!pendingImg) return;
    pub(`${NS}/${room}/img/${pendingImg.id}`, pendingImg.data, true);
    const pid = pendingImg.id;
    setTimeout(() => act({ t:'proof', imgId: pid }), 350);
    return;
  }

  if(id === 'approve'){ act({ t:'approve' }); return; }

  if(id === 'sub-assign'){
    const map = {};
    for(const s of SLOTS){
      const v = $(`[data-slot="${s.k}"]`).value;
      if(!v) return flash('fill in all five');
      map[s.k] = v;
    }
    if(new Set(Object.values(map)).size !== 5) return flash('each name in a different place');
    clearDrafts(); act({ t:'assign', map }); return;
  }

  if(id === 'rank-reset'){ rankPick = []; render(); return; }
  if(id === 'sub-rank'){
    if(rankPick.length !== S.players.length) return flash('rank everyone first');
    act({ t:'rank', order: rankPick.slice() }); return;
  }

  if(id === 'chicken'){
    if(confirm('Chicken out? Everyone will see it, and it stays in the history.')) act({ t:'chicken' });
    return;
  }

  if(id === 'next'){ clearDrafts(); pendingImg = null; act({ t:'next' }); return; }
});

document.addEventListener('change', e => {
  if(e.target.id === 'f-proof' && e.target.files && e.target.files[0]){
    const box = $('#upl-box'); if(box) box.textContent = 'preparing the photo…';
    compress(e.target.files[0], d => {
      if(!d){ flash('could not read that photo'); return; }
      pendingImg = { id: uid(8), data: d };
      render();
    });
  }
});

function flash(msg){ setConn(msg,'bad'); setTimeout(()=>setConn('connected','ok'), 1800); }

document.addEventListener('visibilitychange', () => { if(!document.hidden && isHost && S) pushState(); });

show('home');
