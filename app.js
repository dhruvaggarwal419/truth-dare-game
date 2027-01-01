/* ============================================================
   Truth & Dare  —  serverless multiplayer party game
   Host-authoritative: the room creator owns the state and
   publishes it retained; everyone else sends actions.
   Refreshing the page rejoins the same room automatically.
   ============================================================ */

const $  = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));

const NS = 'tnd9x';
const BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt'
];

const CATS = {
  truth:     { ico:'💬', nm:'Truth',     ds:'Tell the truth',  key:'t' },
  dare:      { ico:'🔥', nm:'Dare',      ds:'Do it, prove it', key:'d' },
  situation: { ico:'⚖️', nm:'Situation', ds:'Save only one',   key:'s' },
  blooper:   { ico:'🎭', nm:'Blooper',   ds:'Sort the names',  key:'b' },
  anonymous: { ico:'❓', nm:'Anonymous', ds:'Nobody knows',    key:'a' },
  /* not cards — these are what Anonymous turns into */
  likely:    { ico:'🗳️', nm:'Most Likely', ds:'Everyone votes', key:'a' },
  oneword:   { ico:'💭', nm:'One Word',    ds:'One word only',  key:'a' }
};
const CATKEYS = ['truth','dare','situation','blooper','anonymous'];
const ANON = ['likely','oneword'];

const SLOTS = [
  { k:'heart',  ico:'❤️', nm:'Heart' },
  { k:'brain',  ico:'🧠', nm:'Brain' },
  { k:'dog',    ico:'🐶', nm:'Dog Face' },
  { k:'friend', ico:'🤝', nm:'Friend' },
  { k:'poop',   ico:'💩', nm:'Poop' }
];

const REAX = ['😂','🔥','💀','👏','😳'];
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
    "What is something you pretend to like but actually hate?",
    "Who here would you call first in real trouble, and who last?",
    "What is the longest you have gone without a bath?"
  ],
  dare: [
    "Do 15 pushups and send a photo in the middle of them.",
    "Send a selfie with the weirdest face you can make.",
    "Take a photo of your room exactly as it is. No cleaning.",
    "Show a photo of the last thing you ate.",
    "Put a towel on your head and take a serious passport photo.",
    "Hold ice on your face for 20 seconds, photo as proof.",
    "Show us your screen time for today.",
    "Take a photo standing on one leg with a book on your head.",
    "Photo of you holding the ugliest item in your house.",
    "Take a photo of your last 3 search results.",
    "Wear every jacket you own at once and take a photo.",
    "Photo of your feet right now, no editing."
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
    ["Your school principal","The class topper","Your landlord","Your first crush","Your gym trainer"],
    ["Your best friend","A random stranger","Your worst enemy","Your childhood friend","Your roommate"],
    ["Your favourite actor","Your least favourite teacher","Your barber","Your doctor","Your driver"]
  ],
  likely: [
    "Who here will get married first?",
    "Who is most likely to get arrested for something stupid?",
    "Who is most likely to become rich?",
    "Who is most likely to ghost the group chat?",
    "Who is most likely to cry during a movie?",
    "Who is most likely to forget their own birthday?",
    "Who would survive longest in a zombie apocalypse?",
    "Who is the biggest liar here?",
    "Who is most likely to fight a stranger online?",
    "Who is most likely to fall asleep in a meeting?",
    "Who would make the best parent?",
    "Who is most likely to spend their whole salary in one day?"
  ],
  oneword: ["Chaotic","Loyal","Dramatic","Sleepy","Savage","Honest","Lazy","Golden",
            "Stubborn","Soft","Reckless","Sharp","Clingy","Fearless","Messy","Kind"]
};

function shuffle(a){ a = a.slice(); for(let i=a.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; } return a; }

/* ---------------- identity ---------------- */
function uid(n){ const c='ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s=''; for(let i=0;i<n;i++) s+=c[Math.floor(Math.random()*c.length)]; return s; }
function pick(a){ return a[Math.floor(Math.random()*a.length)]; }
let myId = localStorage.getItem('tnd_id');
if(!myId){ myId = uid(10)+Date.now().toString(36); localStorage.setItem('tnd_id', myId); }
let myName = localStorage.getItem('tnd_name') || '';

/* ---------------- runtime ---------------- */
let client = null, room = null, isHost = false;
let S = null;                 // game state
let imgs = {};                // imgId -> dataURL
let pendingImg = null;        // proof image picked but not sent yet
let lastRoundId = null;
let lastStateAt = 0;
let joinTries = 0, joinTimer = null, hbTimer = null, watchTimer = null;
let DRAFT = {};               // text kept across re-renders
let reelDone = {}, reelActive = null, reelTimer = null;   // "picking…" suspense reel
let diceSpin = false, diceTimer = null;                   // 🎲 let fate decide
let anonDone = {}, anonActive = null, anonTimer = null;   // ❓ anonymous game reveal

const T = (leaf) => `${NS}/${room}/${leaf}`;

/* ============================================================
   SESSION — survives a refresh
   ============================================================ */
function saveSession(){
  try{ localStorage.setItem('tnd_sess', JSON.stringify({ room, name:myName, host:isHost })); }catch(e){}
}
function clearSession(){
  try{
    localStorage.removeItem('tnd_sess');
    if(room) localStorage.removeItem('tnd_host_' + room);
  }catch(e){}
}

/* ============================================================
   NETWORK
   ============================================================ */
function setConn(txt, cls){ const el = $('#conn'); el.textContent = txt; el.className = 'conn ' + (cls||''); }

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
   HOST REDUCER  — the game rules live here
   ============================================================ */
function others(){ return S.players.filter(p => p.id !== S.round.actorId); }
function pByid(id){ return S.players.find(p => p.id === id); }
function nameOf(id){ const p = pByid(id); return p ? p.name : '—'; }

function newState(code){
  return { v:3, code, hostId:myId, started:false, players:[], turnIdx:0, round:null, history:[], ts:Date.now() };
}

function applyAct(a){
  const rid0 = S && S.round ? S.round.id : null;
  const ph0  = S && S.round ? S.round.phase : null;
  const r = applyAct0(a);
  const R2 = S && S.round;
  if(R2 && (R2.id !== rid0 || R2.phase !== ph0)) R2.phaseAt = Date.now();
  return r;
}

/* how long everyone must be given before anyone can cut the waiting short */
const WAIT_MS = 30000;
function waitedLongEnough(R){ return !!R.phaseAt && (Date.now() - R.phaseAt) >= WAIT_MS - 2000; }

function applyAct0(a){
  if(!S || !a || !a.t) return false;
  const R = S.round;

  switch(a.t){

  case 'join': {
    const ex = S.players.find(p => p.id === a.from);
    if(ex){ const n = String(a.name||'').slice(0,14); if(n && n !== ex.name){ ex.name = n; return true; } return false; }
    S.players.push({ id:a.from, name:String(a.name||'Player').slice(0,14), used:[] });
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
    const real = a.cat === 'anonymous' ? ANON[Math.floor(Math.random()*ANON.length)] : a.cat;
    S.round = { id: uid(6), type:real, via:a.cat, actorId:a.from,
                phase:'collect', subs:{}, picked:null, reax:{}, votes:{} };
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
    } else if(R.type === 'oneword'){
      const w = String(p.w||'').trim().split(/\s+/)[0].slice(0,18);
      if(!w) return false;
      R.subs[a.from] = { w };
    } else {
      const q = String(p.q||'').trim().slice(0,300);
      if(!q) return false;
      R.subs[a.from] = { q };
    }
    if(others().every(o => R.subs[o.id])) closeCollect();
    return true;
  }

  case 'picknow': {
    if(!R || R.phase !== 'collect' || a.from === R.actorId) return false;
    if(!Object.keys(R.subs).length) return false;
    if(others().every(o => R.subs[o.id])) return false;
    if(!waitedLongEnough(R)) return false;
    R.early = true;
    R.missed = others().filter(o => !R.subs[o.id]).map(o => o.name);
    closeCollect(); return true;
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

  case 'vote': {
    if(!R || R.phase !== 'vote') return false;
    if(!pByid(a.from) || !pByid(a.pid)) return false;
    if(R.votes[a.from] === a.pid) return false;
    R.votes[a.from] = a.pid;
    if(S.players.every(p => R.votes[p.id])) R.phase = 'reveal';
    return true;
  }

  case 'revealnow': {
    if(!R || R.phase !== 'vote') return false;
    if(!Object.keys(R.votes).length) return false;
    if(S.players.every(p => R.votes[p.id])) return false;
    if(!waitedLongEnough(R)) return false;
    R.early = true;
    R.missed = S.players.filter(p => !R.votes[p.id]).map(p => p.name);
    R.phase = 'reveal'; return true;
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

function closeCollect(){
  const R = S.round;
  if(R.type === 'oneword'){
    R.words = shuffle(Object.values(R.subs).map(x => x.w));
    R.phase = 'reveal';
    return;
  }
  pickOne();
}

function pickOne(){
  const R = S.round;
  const ids = Object.keys(R.subs);
  const f = ids[Math.floor(Math.random() * ids.length)];
  R.picked = Object.assign({ from:f }, R.subs[f]);
  R.phase = { truth:'answer', dare:'proof', situation:'choose', blooper:'assign', likely:'vote' }[R.type];
}

function tally(R){
  const c = {};
  S.players.forEach(p => c[p.id] = 0);
  Object.values(R.votes||{}).forEach(t => { if(c[t] != null) c[t]++; });
  return S.players.map(p => ({ id:p.id, name:p.name, n:c[p.id] })).sort((x,y) => y.n - x.n);
}

function buildHistory(R){
  const h = { id:R.id, type:R.type, via:R.via, ts:Date.now(),
              actor:nameOf(R.actorId), from:R.picked ? nameOf(R.picked.from) : 'everyone',
              reax:Object.values(R.reax||{}) };
  if(R.type === 'oneword'){ h.words = R.words || []; return h; }
  if(R.type === 'truth'){ h.q = R.picked.q; h.a = R.answer; }
  if(R.type === 'dare'){ h.q = R.picked.q; h.imgId = R.imgId; h.ok = nameOf(R.approvedBy); }
  if(R.type === 'situation'){ h.saved = R.saved; h.burned = R.burned; }
  if(R.type === 'blooper'){ h.map = R.map; }
  if(R.type === 'likely'){ h.q = R.picked.q; h.tally = tally(R).map(t => ({ name:t.name, n:t.n })); }
  if(R.early){ h.early = true; h.missed = R.missed || []; }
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

function joinLoop(n){
  joinTries = 0;
  clearInterval(joinTimer);
  joinTimer = setInterval(() => {
    if(S && S.players.some(p => p.id === myId)){ clearInterval(joinTimer); joinTimer = null; return; }
    act({ t:'join', name:n });
    if(++joinTries > 12){
      clearInterval(joinTimer); joinTimer = null;
      if(!S){ clearSession(); room = null; show('home');
        $('#home-err').textContent = 'Room not found. Check the code, and make sure the host still has the game open.'; }
    }
  }, 1500);
  act({ t:'join', name:n });
}

function createRoom(){
  const n = readName(); if(!n) return;
  room = uid(5); isHost = true;
  S = newState(room);
  S.players.push({ id:myId, name:n, used:[] });
  saveSession();
  connect(() => { sub(T('act')); sub(T('img') + '/#'); pushState(); startHeartbeat(); });
  show('lobby'); render();
}

function joinRoom(){
  const n = readName(); if(!n) return;
  const code = ($('#in-code').value || '').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,5);
  if(code.length !== 5){ $('#home-err').textContent = 'Enter the 5 letter code'; return; }
  room = code; isHost = false; S = null; lastStateAt = 0;
  saveSession();
  showReconnect('Joining ' + code + '…');
  connect(() => { sub(T('state')); sub(T('img') + '/#'); joinLoop(n); startHeartbeat(); });
}

/* called once on page load — this is what makes a refresh safe */
function resumeSession(){
  let sess = null;
  try{ sess = JSON.parse(localStorage.getItem('tnd_sess') || 'null'); }catch(e){}
  if(!sess || !sess.room){ show('home'); return false; }

  room = sess.room; isHost = !!sess.host; myName = sess.name || myName;

  if(isHost){
    let raw = null;
    try{ raw = localStorage.getItem('tnd_host_' + room); }catch(e){}
    if(!raw){ clearSession(); room = null; show('home'); return false; }
    try{ S = JSON.parse(raw); }catch(e){ clearSession(); room = null; show('home'); return false; }
    S.hostId = myId;
    showReconnect('Reopening your room…');
    connect(() => { sub(T('act')); sub(T('img') + '/#'); pushState(); startHeartbeat(); });
  } else {
    S = null; lastStateAt = 0;
    showReconnect('Rejoining ' + room + '…');
    connect(() => { sub(T('state')); sub(T('img') + '/#'); joinLoop(myName || 'Player'); startHeartbeat(); });
  }
  return true;
}

function showReconnect(msg){
  show('lobby');
  $('#lobby-code').textContent = room || '—';
  $('#lobby-count').textContent = '…';
  $('#lobby-players').innerHTML = `<div class="hint">${esc(msg)}</div>` +
    `<div class="spin"><i></i><i></i><i></i></div>`;
  $('#lobby-hint').textContent = 'This takes a second or two.';
  $('#btn-start').style.display = 'none';
}

function leaveRoom(){
  if(!confirm('Leave the game?')) return;
  if(room) act({ t:'leave' });
  clearSession();
  setTimeout(() => {
    try{ if(client) client.end(true); }catch(e){}
    client = null; room = null; S = null; isHost = false;
    imgs = {}; pendingImg = null; lastRoundId = null;
    reelDone = {}; reelActive = null; anonDone = {}; anonActive = null; diceSpin = false;
    clearInterval(joinTimer); clearInterval(hbTimer); clearInterval(watchTimer);
    clearInterval(reelTimer); clearInterval(diceTimer); clearInterval(anonTimer); nag(false);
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
   SOUND + EFFECTS  (no audio files — all generated in browser)
   ============================================================ */
let AC = null;
let muted = localStorage.getItem('tnd_mute') === '1';

function ac(){
  try{
    if(!AC) AC = new (window.AudioContext || window.webkitAudioContext)();
    if(AC.state === 'suspended') AC.resume();
  }catch(e){}
  return AC;
}

function beep(o){
  if(muted) return;
  const C = ac(); if(!C) return;
  const t0 = C.currentTime + (o.at || 0), d = o.d || 0.15;
  const g = C.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(o.v || 0.2, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
  const osc = C.createOscillator();
  osc.type = o.type || 'sine';
  osc.frequency.setValueAtTime(o.f, t0);
  if(o.f2) osc.frequency.exponentialRampToValueAtTime(o.f2, t0 + d);
  osc.connect(g); g.connect(C.destination);
  osc.start(t0); osc.stop(t0 + d + 0.03);
}

function noise(o){
  if(muted) return;
  const C = ac(); if(!C) return;
  const d = o.d || 0.6, t0 = C.currentTime + (o.at || 0);
  const buf = C.createBuffer(1, Math.max(1, Math.ceil(C.sampleRate * d)), C.sampleRate);
  const ch = buf.getChannelData(0);
  for(let i = 0; i < ch.length; i++) ch[i] = (Math.random()*2 - 1) * (1 - i/ch.length);
  const src = C.createBufferSource(); src.buffer = buf;
  const f = C.createBiquadFilter(); f.type = 'lowpass';
  f.frequency.setValueAtTime(o.f || 2400, t0);
  f.frequency.exponentialRampToValueAtTime(o.f2 || 180, t0 + d);
  const g = C.createGain();
  g.gain.setValueAtTime(o.v || 0.22, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
  src.connect(f); f.connect(g); g.connect(C.destination);
  src.start(t0); src.stop(t0 + d);
}

function buzz(p){ if(muted) return; try{ navigator.vibrate && navigator.vibrate(p); }catch(e){} }

function sfx(n){
  switch(n){
    case 'click':  beep({f:520,f2:760,d:.07,type:'square',v:.10}); break;
    case 'pop':    beep({f:340,f2:1000,d:.11,v:.18}); break;
    case 'tick':   beep({f:1150,d:.03,type:'square',v:.06}); break;
    case 'land':   beep({f:660,d:.18,type:'triangle',v:.22});
                   beep({f:990,d:.32,type:'triangle',v:.16,at:.07}); buzz(45); break;
    case 'turn':   beep({f:392,d:.14,type:'triangle',v:.17});
                   beep({f:587,d:.24,type:'triangle',v:.17,at:.12}); buzz(120); break;
    case 'start':  [523,659,784,1046].forEach((f,i)=>beep({f,d:.22,type:'triangle',v:.18,at:i*.1})); break;
    case 'ding':   beep({f:880,f2:1320,d:.3,v:.2}); break;
    case 'win':    [523,659,784,1046,1318].forEach((f,i)=>beep({f,d:.3,type:'triangle',v:.19,at:i*.09}));
                   buzz([30,40,70]); break;
    case 'burn':   noise({d:.95,f:3200,f2:140,v:.26});
                   beep({f:190,f2:55,d:.85,type:'sawtooth',v:.11}); buzz([60,50,140]); break;
    case 'drum':   for(let i=0;i<12;i++) beep({f:150,d:.05,type:'square',v:.12,at:i*.06}); break;
    case 'whoosh': noise({d:.3,f:600,f2:2600,v:.1}); break;
  }
}

function confetti(set){
  const box = document.createElement('div'); box.className = 'confetti';
  const e = set || ['🎉','✨','🔥','💥','⭐'];
  for(let i = 0; i < 28; i++){
    const sp = document.createElement('span');
    sp.textContent = e[i % e.length];
    sp.style.left = (Math.random()*100) + '%';
    sp.style.animationDelay = (Math.random()*0.45) + 's';
    sp.style.animationDuration = (1.7 + Math.random()*1.2) + 's';
    sp.style.fontSize = (14 + Math.random()*20) + 'px';
    box.appendChild(sp);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 3400);
}

function floatEmoji(e){
  const sp = document.createElement('div');
  sp.className = 'floatem'; sp.textContent = e || '😂';
  sp.style.left = (25 + Math.random()*50) + '%';
  document.body.appendChild(sp);
  setTimeout(() => sp.remove(), 1600);
}

function shake(){
  document.body.classList.add('shake');
  setTimeout(() => document.body.classList.remove('shake'), 620);
}

/* fires sounds when the game state actually moves on */
const FX = { round:null, phase:null, reax:0, players:0, started:false, myTurn:false };

function fxCheck(){
  if(!S) return;
  if(S.started && !FX.started){ FX.started = true; sfx('start'); confetti(['🔥','🎉']); }
  if(FX.players && S.players.length > FX.players) sfx('pop');
  FX.players = S.players.length;

  const R = S.round;
  const rid = R ? R.id : null, ph = R ? R.phase : 'none';

  if(rid !== FX.round || ph !== FX.phase){
    if(!R){
      const cur = S.players[S.turnIdx];
      const mine = !!(cur && cur.id === myId);
      if(FX.round) sfx(mine ? 'turn' : 'whoosh');
      FX.myTurn = mine;
    } else if(ph === 'collect'){
      sfx('whoosh');
    } else if(ph === 'reveal'){
      if(R.type === 'truth'){ sfx('ding'); }
      else if(R.type === 'dare'){ sfx('win'); confetti(['✅','🎉','🔥']); }
      else if(R.type === 'situation'){ sfx('burn'); shake(); }
      else if(R.type === 'blooper'){ sfx('pop'); confetti(['🎭','💩','🐶','🧠','❤️']); }
      else if(R.type === 'oneword'){ sfx('pop'); confetti(['💭','✨']); }
      else if(R.type === 'likely'){ sfx('drum'); setTimeout(() => { sfx('win'); confetti(['👑','🎉','🗳️']); }, 780); }
    } else if(ph === 'vote' || ph === 'approve'){
      sfx('ding');
    }
    FX.round = rid; FX.phase = ph;
    FX.reax = R ? Object.keys(R.reax||{}).length : 0;
  } else if(R){
    const n = Object.keys(R.reax||{}).length;
    if(n > FX.reax){
      sfx('pop');
      const vals = Object.values(R.reax); floatEmoji(vals[vals.length-1]);
    }
    FX.reax = n;
  }
}

function updateSoundBtn(){
  const b = document.getElementById('btn-sound');
  if(b) b.textContent = muted ? '🔇' : '🔊';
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
  fxCheck();
  if(S.round && S.round.id !== lastRoundId){ lastRoundId = S.round.id; pendingImg = null; }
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
    const on = (S.round ? S.round.actorId === p.id : i === S.turnIdx);
    const dots = CATKEYS.map(c => `<i class="dot ${p.used.includes(c) ? CATS[c].key : 'u'}"></i>`).join('');
    return `<div class="tchip ${on?'on':''}">${av(p.name)}<span>${esc(p.name)}</span>
      <span class="tdots">${dots}</span></div>`;
  }).join('') + `</div>`;
}

let nagTimer = null;
function nag(on){
  if(nagTimer){ clearInterval(nagTimer); nagTimer = null; }
  if(on) nagTimer = setInterval(() => { if(S && S.round) render(); }, 1000);
}
function secsLeft(R){
  if(!R.phaseAt) return Math.ceil(WAIT_MS/1000);
  return Math.max(0, Math.ceil((WAIT_MS - (Date.now() - R.phaseAt)) / 1000));
}
function earlyNote(R, verb){
  if(!R.early || !(R.missed||[]).length) return '';
  return `<div class="earlynote">⚠️ Opened early — ${esc(R.missed.join(', '))} ${R.missed.length>1?'did':'did'} not ${verb}</div>`;
}
/* the shared "still waiting" footer: no skip button until everyone has had WAIT_MS */
function waitFooter(R, missing, btnId, btnLabel){
  if(!missing.length) return '';
  const left = secsLeft(R);
  if(left > 0){
    nag(true);
    return `<div class="hint">waiting for <b>${esc(missing.join(', '))}</b><br>
      nothing opens until everyone is in · skip available in ${left}s</div>`;
  }
  nag(false);
  return `<button class="btn ghost warn" id="${btnId}">${btnLabel}</button>
    <div class="hint">${esc(missing.join(', '))} still haven't answered</div>`;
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

function renderGame(){
  const R = S.round;
  const cur = S.players[S.turnIdx];
  const meActor = R ? R.actorId === myId : (cur && cur.id === myId);

  /* ---------- 🎲 dice spin overlay ---------- */
  if(diceSpin){
    return paint(turnbar() + `<div class="card spinbox">
      <div class="spinlabel">Fate is deciding…</div>
      <div class="bigreel" id="dice-nm">🎲</div></div>`);
  }

  /* ---------- ❓ Anonymous reveals which game it is ---------- */
  if(R && R.via === 'anonymous' && !anonDone[R.id]){
    if(anonActive === R.id) return;
    anonActive = R.id;
    paint(turnbar() + `<div class="card spinbox anon">
      <div class="spinlabel">❓ Anonymous is picking a game…</div>
      <div class="bigreel" id="anon-nm">❓</div></div>`);
    let i = 0;
    clearInterval(anonTimer);
    anonTimer = setInterval(() => {
      const el = document.getElementById('anon-nm');
      const c = ANON[(i++) % ANON.length];
      if(el) el.textContent = CATS[c].ico + ' ' + CATS[c].nm;
      sfx('tick');
    }, 115);
    setTimeout(() => {
      clearInterval(anonTimer);
      const el = document.getElementById('anon-nm');
      if(el){ el.textContent = CATS[R.type].ico + ' ' + CATS[R.type].nm; el.classList.add('landed'); }
      sfx('land'); confetti(['❓','✨']);
      setTimeout(() => { anonDone[R.id] = true; anonActive = null; render(); }, 950);
    }, 1700);
    return;
  }

  /* ---------- "picking a question…" suspense reel ---------- */
  if(R && R.picked && !reelDone[R.id]){
    if(reelActive === R.id) return;
    reelActive = R.id;
    const names = Object.keys(R.subs).map(nameOf);
    paint(turnbar() + `<div class="card spinbox">
      <div class="spinlabel">Choosing whose one to use…</div>
      <div class="bigreel" id="reel-nm">${esc(names[0])}</div></div>`);
    let i = 0;
    clearInterval(reelTimer);
    reelTimer = setInterval(() => {
      const el = document.getElementById('reel-nm');
      if(el) el.textContent = names[(i++) % names.length];
      sfx('tick');
    }, 100);
    setTimeout(() => {
      clearInterval(reelTimer);
      const el = document.getElementById('reel-nm');
      if(el){ el.textContent = nameOf(R.picked.from); el.classList.add('landed'); }
      sfx('land');
      setTimeout(() => { reelDone[R.id] = true; reelActive = null; render(); }, 750);
    }, names.length > 1 ? 1500 : 500);
    return;
  }

  saveDrafts();
  let h = turnbar();

  /* ---------- choose a category ---------- */
  if(!R){
    const used = cur ? (cur.used.length >= CATKEYS.length ? [] : cur.used) : [];
    const left = CATKEYS.filter(c => !used.includes(c));
    h += `<div class="stage">
      <div class="who">${meActor ? 'YOUR TURN' : esc(cur ? cur.name : '') + "'S TURN"}</div>
      <div class="title">${meActor ? 'What will you pick?' : 'Picking…'}</div>
      <p class="sub">${left.length === CATKEYS.length ? `All ${CATKEYS.length} are open` : `${left.length} of ${CATKEYS.length} left in this round`}</p>
    </div>
    <div class="cats">` + CATKEYS.map(c => {
      const u = used.includes(c);
      return `<div class="cat ${c} ${u||!meActor?'used':''}" ${meActor&&!u?`data-pick="${c}"`:''}>
        <span class="ico">${CATS[c].ico}</span><span class="nm">${CATS[c].nm}</span><span class="ds">${CATS[c].ds}</span></div>`;
    }).join('') + `</div>`;
    if(meActor) h += `<button class="btn dice" id="dice">🎲 Can't decide? Let fate pick</button>`;
    else h += spin();
    return paintQ(h);
  }

  const C = CATS[R.type];
  h += `<div class="stage"><span class="badge ${R.type}">${C.nm}</span>
    <div class="title">${meActor ? 'You' : esc(nameOf(R.actorId))}</div></div>`;

  /* ---------- collecting ---------- */
  if(R.phase === 'collect'){
    const noun = R.type==='situation' ? 'two names' : R.type==='blooper' ? 'five names'
               : R.type==='oneword' ? 'one word about you' : 'a question';
    if(meActor){
      h += `<div class="card"><p class="sub" style="text-align:center">Everyone else is writing ${noun}…</p>${waitChips(R)}${spin()}</div>`;
    } else if(R.subs[myId]){
      const missing = others().filter(o => !R.subs[o.id]).map(o => o.name);
      h += `<div class="card"><p class="sub" style="text-align:center">✓ Sent. Waiting for the rest…</p>${waitChips(R)}
        ${waitFooter(R, missing, 'pick-now', R.type==='oneword' ? 'Show the words without them' : 'Go ahead without them')}</div>`;
    } else {
      nag(false);
      h += `<div class="card">` + collectForm(R) + `</div>`;
    }
    return paint(h);
  }

  const P = R.picked;

  /* ---------- TRUTH ---------- */
  if(R.type === 'truth'){
    h += `<div class="card"><div class="qbox">${esc(P.q)}<div class="qfrom">— asked by ${esc(nameOf(P.from))}</div></div>`;
    if(R.phase === 'answer'){
      if(meActor) h += `<label>Your answer</label><textarea data-d="ans" placeholder="be honest…"></textarea>
        <button class="btn primary" id="sub-answer">Submit Answer</button>`;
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
          <button class="btn primary" id="sub-proof" ${pendingImg?'':'disabled'}>Submit Proof</button>`;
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
          <div class="sit-card" data-choose="b"><div class="nm">${esc(P.b)}</div><div class="hintt">SAVE</div></div></div>`;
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

  /* ---------- ONE WORD ---------- */
  if(R.type === 'oneword'){
    const who = esc(nameOf(R.actorId));
    h += `<div class="card"><p class="sub" style="text-align:center">What everyone thinks of <b>${who}</b></p>
      <div class="words">` + (R.words||[]).map((w,i) =>
        `<span class="wordchip" style="animation-delay:${i*0.14}s">${esc(w)}</span>`).join('') + `</div>
      <div class="hint">anonymous — no names attached</div>
      ${earlyNote(R,'send a word')}${reaxBar(R)}<button class="btn primary" id="next">Next Turn &rarr;</button>`;
    return paint(h + `</div>`);
  }

  /* ---------- MOST LIKELY (everyone votes) ---------- */
  if(R.type === 'likely'){
    h += `<div class="card"><div class="qbox">${esc(P.q)}<div class="qfrom">— asked by ${esc(nameOf(P.from))}</div></div>`;
    if(R.phase === 'vote'){
      const mine = R.votes[myId];
      const done = Object.keys(R.votes).length;
      h += `<label>${mine ? 'You voted. Tap another name to change it.' : 'Vote for one person'}</label>
        <div class="nomlist">` + S.players.map(p =>
          `<button class="nom ${mine===p.id?'on':''}" data-vote="${p.id}">${av(p.name)}<span>${esc(p.name)}</span>
            ${mine===p.id?'<em>your vote</em>':p.id===myId?'<em>yourself</em>':''}</button>`).join('') + `</div>
        <div class="waitlist">` + S.players.map(p =>
          `<div class="wchip ${R.votes[p.id]?'done':''}">${R.votes[p.id]?'✓':'…'} ${esc(p.name)}</div>`).join('') + `</div>
        <div class="hint">${done} of ${S.players.length} voted · nobody sees any vote until everyone is in</div>
        ${mine ? waitFooter(R, S.players.filter(p => !R.votes[p.id]).map(p => p.name),
                            'reveal-now', 'Show results without them') : ''}`;
    } else {
      const t = tally(R), top = t.length ? t[0].n : 0;
      h += `<div class="votes">` + t.map(x => `
        <div class="vrow ${x.n===top && top>0 ? 'win' : ''}">
          ${av(x.name)}<div class="vn">${esc(x.name)}${x.n===top&&top>0?' 👑':''}</div>
          <div class="vbarw"><div class="vbar" style="width:${top ? Math.round(x.n/top*100) : 0}%"></div></div>
          <div class="vc">${x.n}</div>
        </div>`).join('') + `</div>
        ${earlyNote(R,'vote')}${reaxBar(R)}<button class="btn primary" id="next">Next Turn &rarr;</button>`;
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
              <div class="hint">each name goes in exactly one place</div>`;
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
  if(R.type === 'oneword')
    return `<label>One word for ${who}</label>
      <input type="text" data-d="w" maxlength="18" placeholder="one word only…">
      ${sp}<button class="btn primary" id="sub-collect">Send</button>`;
  if(R.type === 'likely')
    return `<label>A "who here…" question — everyone will vote on it</label>
      <textarea data-d="q" placeholder="Who here will get married first?"></textarea>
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
function paintQ(html){ nag(false); return paint(html); }

/* ---------------- history ---------------- */
function renderHistory(){
  const H = (S && S.history) || [];
  if(!H.length){ $('#hist-body').innerHTML = `<div class="empty">Nothing yet.<br>Play a few turns and it all shows up here.</div>`; return; }
  $('#hist-body').innerHTML = H.map(h => {
    let body = '';
    if(h.type === 'truth')
      body = `<div class="hq">${esc(h.q)}</div><div class="ha">${esc(h.a)}</div>`;
    else if(h.type === 'dare')
      body = `<div class="hq">${esc(h.q)}</div>` +
             (imgs[h.imgId] ? `<img class="proof" src="${imgs[h.imgId]}" data-zoom="1" alt="proof">` : `<div class="ha">photo not loaded</div>`) +
             `<div class="ha">✅ approved by ${esc(h.ok)}</div>`;
    else if(h.type === 'oneword')
      body = `<div class="hq">One word for ${esc(h.actor)}</div>
        <div class="hmap">${(h.words||[]).map(w=>`<span>${esc(w)}</span>`).join('')}</div>`;
    else if(h.type === 'likely'){
      const top = h.tally.length ? h.tally[0].n : 0;
      body = `<div class="hq">${esc(h.q)}</div><div class="hmap">` +
        h.tally.filter(x=>x.n>0).map(x=>`<span>${x.n===top?'👑 ':''}${esc(x.name)} · ${x.n}</span>`).join('') + `</div>`;
    }
    else if(h.type === 'situation')
      body = `<div class="hq">🛟 ${esc(h.saved)} saved &nbsp;·&nbsp; 💀 ${esc(h.burned)} burned</div>`;
    else
      body = `<div class="hmap">${SLOTS.map(s=>`<span>${s.ico} ${esc(h.map[s.k])}</span>`).join('')}</div>`;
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
  navigator.clipboard && navigator.clipboard.writeText(S ? S.code : (room||''));
  $('#btn-copy').textContent = 'Copied'; setTimeout(()=>$('#btn-copy').textContent='Copy', 1200);
};
$('#btn-start').onclick = () => act({ t:'start' });
$('#btn-sound').onclick = () => {
  muted = !muted;
  localStorage.setItem('tnd_mute', muted ? '1' : '0');
  updateSoundBtn();
  if(!muted) sfx('ding');
};
updateSoundBtn();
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
  } else if(type === 'oneword'){
    $('[data-d="w"]').value = pick(BANK.oneword);
  } else {
    $('[data-d="q"]').value = pick(BANK[type]);
  }
  saveDrafts();
}

function rollDice(){
  const cur = S.players[S.turnIdx];
  if(!cur || cur.id !== myId) return;
  const used = cur.used.length >= CATKEYS.length ? [] : cur.used;
  const left = CATKEYS.filter(c => !used.includes(c));
  if(!left.length) return;
  const chosen = pick(left);
  diceSpin = true; render();
  let i = 0;
  clearInterval(diceTimer);
  diceTimer = setInterval(() => {
    const el = document.getElementById('dice-nm');
    const c = left[(i++) % left.length];
    if(el) el.textContent = CATS[c].ico + ' ' + CATS[c].nm;
    sfx('tick');
  }, 110);
  setTimeout(() => {
    clearInterval(diceTimer);
    const el = document.getElementById('dice-nm');
    if(el){ el.textContent = CATS[chosen].ico + ' ' + CATS[chosen].nm; el.classList.add('landed'); }
    sfx('land'); confetti(['🎲','✨']);
    setTimeout(() => { diceSpin = false; clearDrafts(); act({ t:'pick', cat: chosen }); }, 800);
  }, 1400);
}

document.addEventListener('click', e => {
  ac();
  if(e.target.closest('.btn,.cat,.nom,.rx,.sit-card,.upl,.prow')) sfx('click');

  const z = e.target.closest('[data-zoom]');
  if(z){ $('#lightbox-img').src = z.getAttribute('src'); $('#lightbox').classList.add('on'); return; }

  const pk = e.target.closest('[data-pick]');
  if(pk){ clearDrafts(); act({ t:'pick', cat: pk.getAttribute('data-pick') }); return; }

  const ch = e.target.closest('[data-choose]');
  if(ch){ act({ t:'choose', pick: ch.getAttribute('data-choose') }); return; }

  const vt = e.target.closest('[data-vote]');
  if(vt){ act({ t:'vote', pid: vt.getAttribute('data-vote') }); return; }

  const rx = e.target.closest('[data-reax]');
  if(rx){ act({ t:'reax', e: rx.getAttribute('data-reax') }); return; }

  const id = e.target.id;
  if(!id) return;
  const R = S && S.round;

  if(id === 'dice'){ rollDice(); return; }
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
    } else if(R.type === 'oneword'){
      const w = ($('[data-d="w"]').value||'').trim();
      if(!w) return flash('write one word');
      if(/\s/.test(w)) return flash('one word only');
      p = { w };
    } else {
      const q = ($('[data-d="q"]').value||'').trim();
      if(!q) return flash('write something first');
      p = { q };
    }
    clearDrafts(); act({ t:'submit', p }); return;
  }

  if(id === 'pick-now'){
    const miss = others().filter(o => !R.subs[o.id]).map(o => o.name);
    if(!miss.length) return;
    if(confirm(miss.join(' and ') + " haven't answered yet.\n\nGo ahead without them?")) act({ t:'picknow' });
    return;
  }
  if(id === 'reveal-now'){
    const miss = S.players.filter(p => !R.votes[p.id]).map(p => p.name);
    if(!miss.length) return;
    if(confirm(miss.join(' and ') + " haven't voted yet.\n\nShow the results anyway? This ends the voting for everyone.")) act({ t:'revealnow' });
    return;
  }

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

/* ---- boot: if a refresh happened mid-game, go straight back in ---- */
resumeSession();
