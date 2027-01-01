/* ============================================================
   Truth & Dare  —  serverless multiplayer over public MQTT
   Host-authoritative: room creator owns the state and publishes
   it retained, everyone else sends actions.
   ============================================================ */

const $  = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));

const NS = 'tnd7x';
const BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt'
];

const CATS = {
  truth:     { ico:'💬', nm:'Truth',     ds:'Sach bolo',        key:'t' },
  dare:      { ico:'🔥', nm:'Dare',      ds:'Karke dikhao',     key:'d' },
  situation: { ico:'⚖️', nm:'Situation', ds:'Kisko bachaoge',   key:'s' },
  blopper:   { ico:'🎭', nm:'Blopper',   ds:'Naam set karo',    key:'b' }
};
const CATKEYS = ['truth','dare','situation','blopper'];

const SLOTS = [
  { k:'dil',    ico:'❤️',  nm:'दिल' },
  { k:'dimag',  ico:'🧠',  nm:'दिमाग' },
  { k:'kutta',  ico:'🐶',  nm:'कुत्ते की शक्ल' },
  { k:'friend', ico:'🤝',  nm:'फ्रेंड' },
  { k:'poop',   ico:'💩',  nm:'टट्टी' }
];

const AVC = ['#ff7a4d','#ffc93c','#4db8ff','#b07cff','#3ddc97','#ff5a6e','#6fd3ff','#ffa6d2'];

/* ---------------- identity ---------------- */
function uid(n){ const c='ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s=''; for(let i=0;i<n;i++) s+=c[Math.floor(Math.random()*c.length)]; return s; }
let myId = localStorage.getItem('tnd_id');
if(!myId){ myId = uid(10)+Date.now().toString(36); localStorage.setItem('tnd_id', myId); }
let myName = localStorage.getItem('tnd_name') || '';

/* ---------------- runtime ---------------- */
let client = null, room = null, isHost = false;
let S = null;                 // game state
let imgs = {};                // imgId -> dataURL
let pendingImg = null;        // {id,data} for the proof I'm uploading
let lastStateAt = 0;
let joinTries = 0, joinTimer = null, hbTimer = null, watchTimer = null;
let DRAFT = {};               // preserved text inputs across re-render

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
    if(i >= BROKERS.length){ setConn('connect nahi ho paya — refresh karo','bad'); return; }
    const url = BROKERS[i++];
    setConn('connecting…','');
    let settled = false;
    let c;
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

function act(o){
  o.from = myId;
  pub(T('act'), JSON.stringify(o), false);
}

function onMessage(topic, buf){
  const parts = topic.split('/');
  const leaf = parts[2];
  if(leaf === 'img'){
    const id = parts[3];
    const d = buf.toString();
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
  return { v:1, code, hostId:myId, started:false, players:[], turnIdx:0, round:null, history:[], ts:Date.now() };
}

function applyAct(a){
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
    if(!cur || cur.id !== a.from) return false;
    if(!CATS[a.cat]) return false;
    if(cur.used.length >= 4) cur.used = [];
    if(cur.used.includes(a.cat)) return false;
    cur.used.push(a.cat);
    S.round = { id: uid(6), type:a.cat, actorId:a.from, phase:'collect', subs:{}, picked:null };
    return true;
  }

  case 'submit': {
    if(!R || R.phase !== 'collect' || a.from === R.actorId) return false;
    if(!pByid(a.from)) return false;
    const p = a.p || {};
    if(R.type === 'truth' || R.type === 'dare'){
      const q = String(p.q||'').trim().slice(0,300); if(!q) return false;
      R.subs[a.from] = { q };
    } else if(R.type === 'situation'){
      const x = String(p.a||'').trim().slice(0,40), y = String(p.b||'').trim().slice(0,40);
      if(!x || !y) return false;
      R.subs[a.from] = { a:x, b:y };
    } else {
      const ns = (p.names||[]).map(n => String(n||'').trim().slice(0,24));
      if(ns.length !== 5 || ns.some(n => !n)) return false;
      R.subs[a.from] = { names: ns };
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
    if(!R || R.phase !== 'proof' || a.from !== R.actorId) return false;
    if(!a.imgId) return false;
    R.imgId = a.imgId; R.phase = 'approve'; return true;
  }

  case 'approve': {
    if(!R || R.phase !== 'approve') return false;
    if(a.from === R.actorId) return false;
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
    if(vals.some(v => !v)) return false;
    if(new Set(vals).size !== 5) return false;
    R.map = {}; SLOTS.forEach(s => R.map[s.k] = m[s.k]);
    R.phase = 'reveal'; return true;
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
  R.phase = R.type === 'truth' ? 'answer'
          : R.type === 'dare'  ? 'proof'
          : R.type === 'situation' ? 'choose' : 'assign';
}

function buildHistory(R){
  const h = {
    id:R.id, type:R.type, ts:Date.now(),
    actor: nameOf(R.actorId), from: nameOf(R.picked.from)
  };
  if(R.type === 'truth'){ h.q = R.picked.q; h.a = R.answer; }
  if(R.type === 'dare'){ h.q = R.picked.q; h.imgId = R.imgId; h.ok = nameOf(R.approvedBy); }
  if(R.type === 'situation'){ h.saved = R.saved; h.burned = R.burned; }
  if(R.type === 'blopper'){ h.map = R.map; }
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
    const gone = lastStateAt && (Date.now() - lastStateAt > 75000);
    if(gone) setConn('host offline lag raha hai','bad');
  }, 10000);
}

function createRoom(){
  const n = readName(); if(!n) return;
  room = uid(5); isHost = true;
  S = newState(room);
  S.players.push({ id:myId, name:n, used:[] });
  connect(() => {
    sub(T('act')); sub(T('img') + '/#');
    pushState(); startHeartbeat();
  });
  show('lobby'); render();
}

function joinRoom(){
  const n = readName(); if(!n) return;
  const code = ($('#in-code').value || '').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,5);
  if(code.length !== 5){ $('#home-err').textContent = '5 letter ka code daalo'; return; }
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
        if(!S) { show('home'); $('#home-err').textContent = 'Room nahi mila. Code check karo / host online hai?'; }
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
    client = null; room = null; S = null; isHost = false; imgs = {}; pendingImg = null;
    clearInterval(joinTimer); clearInterval(hbTimer); clearInterval(watchTimer);
    setConn('connecting…','');
    show('home');
  }, 200);
}

function readName(){
  const n = ($('#in-name').value || '').trim().slice(0,14);
  if(!n){ $('#home-err').textContent = 'Naam daalo pehle'; return null; }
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

function render(){
  if(!S) return;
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
    </div>`).join('') || '<div class="hint">koi nahi aaya abhi…</div>';

  const b = $('#btn-start');
  if(isHost){
    b.style.display = 'block';
    b.disabled = S.players.length < 2;
    b.textContent = S.players.length < 2 ? 'Waiting for players…' : 'Start Game';
    $('#lobby-hint').textContent = 'Code share karo, sab join karein, phir start.';
  } else {
    b.style.display = 'none';
    $('#lobby-hint').textContent = 'Host ke start karne ka wait karo…';
  }
}

function saveDrafts(){
  $$('[data-d]').forEach(el => { DRAFT[el.getAttribute('data-d')] = el.value; });
}
function loadDrafts(){
  $$('[data-d]').forEach(el => {
    const k = el.getAttribute('data-d');
    if(DRAFT[k] != null && el.value !== DRAFT[k]) el.value = DRAFT[k];
  });
}
function clearDrafts(){ DRAFT = {}; }

function turnbar(){
  return `<div class="turnbar">` + S.players.map((p,i) => {
    const on = S.started && i === S.turnIdx;
    const dots = CATKEYS.map(c => `<i class="dot ${p.used.includes(c) ? CATS[c].key : 'u'}"></i>`).join('');
    return `<div class="tchip ${on?'on':''}">${av(p.name)}<span>${esc(p.name)}</span><span class="tdots">${dots}</span></div>`;
  }).join('') + `</div>`;
}

function waitChips(R){
  return `<div class="waitlist">` + others().map(o =>
    `<div class="wchip ${R.subs[o.id]?'done':''}">${R.subs[o.id]?'✓':'…'} ${esc(o.name)}</div>`
  ).join('') + `</div>`;
}

function renderGame(){
  saveDrafts();
  const R = S.round;
  const cur = S.players[S.turnIdx];
  const meActor = R ? R.actorId === myId : (cur && cur.id === myId);
  let h = turnbar();

  if(!R){
    const used = cur ? (cur.used.length >= 4 ? [] : cur.used) : [];
    h += `<div class="stage">
      <div class="who">${meActor ? 'TUMHARI BAARI' : esc(cur ? cur.name : '') + ' KI BAARI'}</div>
      <div class="title">${meActor ? 'Kya chunoge?' : 'Choose kar raha hai…'}</div>
      <p class="sub">${used.length ? 'Is cycle me bache: ' + CATKEYS.filter(c=>!used.includes(c)).map(c=>CATS[c].nm).join(', ') : 'Saare 4 options khule hain'}</p>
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
    <div class="title">${meActor ? 'Tum' : esc(nameOf(R.actorId))}</div></div>`;

  /* ---------- COLLECT ---------- */
  if(R.phase === 'collect'){
    if(meActor){
      h += `<div class="card"><p class="sub" style="text-align:center">Baaki log ${R.type==='situation'?'naam':R.type==='blopper'?'5 naam':'sawaal'} daal rahe hain…</p>${waitChips(R)}${spin()}</div>`;
    } else if(R.subs[myId]){
      h += `<div class="card"><p class="sub" style="text-align:center">✓ Tumhara bhej diya. Baakiyon ka wait…</p>${waitChips(R)}
        <button class="btn ghost" id="pick-now">Ab hi pick karo (bina wait kiye)</button></div>`;
    } else {
      h += `<div class="card">` + collectForm(R) + `</div>`;
    }
    return paint(h);
  }

  const P = R.picked;

  /* ---------- TRUTH ---------- */
  if(R.type === 'truth'){
    h += `<div class="card"><div class="qbox">${esc(P.q)}<div class="qfrom">— poocha ${esc(nameOf(P.from))} ne</div></div>`;
    if(R.phase === 'answer'){
      if(meActor) h += `<label>Tumhara jawab</label><textarea data-d="ans" placeholder="sach sach likho…"></textarea>
        <button class="btn primary" id="sub-answer">Submit Answer</button>`;
      else h += `<p class="sub" style="text-align:center">${esc(nameOf(R.actorId))} jawab likh raha hai…</p>${spin()}`;
    } else {
      h += `<div class="abox">${esc(R.answer)}</div>
        <div class="qfrom" style="text-align:center">— ${esc(nameOf(R.actorId))}</div>
        <button class="btn primary" id="next">Next Turn &rarr;</button>`;
    }
    h += `</div>`;
    return paint(h);
  }

  /* ---------- DARE ---------- */
  if(R.type === 'dare'){
    h += `<div class="card"><div class="qbox">${esc(P.q)}<div class="qfrom">— dare diya ${esc(nameOf(P.from))} ne</div></div>`;
    if(R.phase === 'proof'){
      if(meActor){
        h += `<input type="file" accept="image/*" id="f-proof" style="display:none">
          <div class="upl ${pendingImg?'has':''}" id="upl-box">${pendingImg ? '✓ Photo ready — submit karo' : '📷 Proof photo daalo (zaroori hai)'}</div>
          ${pendingImg ? `<img class="proof" src="${pendingImg.data}" alt="proof">` : ''}
          <button class="btn primary" id="sub-proof" ${pendingImg?'':'disabled'}>Submit Proof</button>`;
      } else {
        h += `<p class="sub" style="text-align:center">${esc(nameOf(R.actorId))} dare kar raha hai, proof ka wait…</p>${spin()}`;
      }
    } else {
      const im = imgs[R.imgId];
      h += im ? `<img class="proof" src="${im}" alt="proof" data-zoom="1">`
              : `<div class="upl">photo load ho rahi hai…</div>`;
      if(R.phase === 'approve'){
        const canOk = !meActor && (myId === P.from || myId === S.hostId);
        h += canOk
          ? `<button class="btn ok" id="approve">✅ Dare completed</button>
             <div class="hint">tumne dare diya tha — tum hi approve karoge</div>`
          : `<p class="sub" style="text-align:center">${esc(nameOf(P.from))} ke approve karne ka wait…</p>${spin()}`;
      } else {
        h += `<div class="verdict">✅ Dare complete — approved by ${esc(nameOf(R.approvedBy))}</div>
              <button class="btn primary" id="next">Next Turn &rarr;</button>`;
      }
    }
    h += `</div>`;
    return paint(h);
  }

  /* ---------- SITUATION ---------- */
  if(R.type === 'situation'){
    h += `<div class="card"><p class="sub" style="text-align:center">Do me se sirf <b>ek</b> ko bacha sakte ho.</p>
      <div class="qfrom" style="text-align:center">— situation di ${esc(nameOf(P.from))} ne</div>`;
    if(R.phase === 'choose'){
      if(meActor){
        h += `<div class="sit-pair">
          <div class="sit-card" data-choose="a"><div class="nm">${esc(P.a)}</div><div class="hintt">BACHAO</div></div>
          <div class="sit-card" data-choose="b"><div class="nm">${esc(P.b)}</div><div class="hintt">BACHAO</div></div></div>`;
      } else {
        h += `<div class="sit-pair">
          <div class="sit-card"><div class="nm">${esc(P.a)}</div></div>
          <div class="sit-card"><div class="nm">${esc(P.b)}</div></div></div>
          <p class="sub" style="text-align:center">${esc(nameOf(R.actorId))} decide kar raha hai…</p>${spin()}`;
      }
    } else {
      const aSaved = R.saved === P.a && R.burned !== P.a;
      h += `<div class="sit-pair">
        <div class="sit-card ${aSaved?'saved':'burn'}"><div class="nm">${esc(P.a)}</div><div class="fx">${aSaved?'🛟':'🔥'}</div></div>
        <div class="sit-card ${aSaved?'burn':'saved'}"><div class="nm">${esc(P.b)}</div><div class="fx">${aSaved?'🔥':'🛟'}</div></div></div>
        <div class="verdict">🛟 <b>${esc(R.saved)}</b> bach gaya &nbsp;·&nbsp; 💀 <b>${esc(R.burned)}</b> jal gaya</div>
        <button class="btn primary" id="next">Next Turn &rarr;</button>`;
    }
    h += `</div>`;
    return paint(h);
  }

  /* ---------- BLOPPER ---------- */
  if(R.type === 'blopper'){
    h += `<div class="card"><div class="qfrom" style="text-align:center;margin:0 0 6px">— 5 naam diye ${esc(nameOf(P.from))} ne</div>`;
    if(R.phase === 'assign'){
      if(meActor){
        h += `<div class="namechips">${P.names.map(n=>`<span class="nchip">${esc(n)}</span>`).join('')}</div>`;
        h += SLOTS.map(s => `<div class="slot"><span class="si">${s.ico}</span><span class="sl">${s.nm}</span>
          <select data-slot="${s.k}" data-d="sl_${s.k}"><option value="">— choose —</option>
          ${P.names.map(n=>`<option value="${esc(n)}">${esc(n)}</option>`).join('')}</select></div>`).join('');
        h += `<button class="btn primary" id="sub-assign">Lock karo</button>
              <div class="hint">har naam sirf ek jagah</div>`;
      } else {
        h += `<div class="namechips">${P.names.map(n=>`<span class="nchip">${esc(n)}</span>`).join('')}</div>
          <p class="sub" style="text-align:center">${esc(nameOf(R.actorId))} set kar raha hai…</p>${spin()}`;
      }
    } else {
      h += SLOTS.map(s => `<div class="slot"><span class="si">${s.ico}</span><span class="sl">${s.nm}</span>
        <span class="sv">${esc(R.map[s.k])}</span></div>`).join('');
      h += `<button class="btn primary" id="next">Next Turn &rarr;</button>`;
    }
    h += `</div>`;
    return paint(h);
  }
}

function collectForm(R){
  const who = esc(nameOf(R.actorId));
  if(R.type === 'truth')
    return `<label>${who} ke liye Truth question</label>
      <textarea data-d="q" placeholder="kuch aisa pucho jo batana mushkil ho…"></textarea>
      <button class="btn primary" id="sub-collect">Bhejo</button>`;
  if(R.type === 'dare')
    return `<label>${who} ke liye Dare</label>
      <textarea data-d="q" placeholder="aisa dare jiska photo proof ban sake…"></textarea>
      <button class="btn primary" id="sub-collect">Bhejo</button>`;
  if(R.type === 'situation')
    return `<label>Do naam — ${who} inme se sirf ek ko bachayega</label>
      <input type="text" data-d="a" maxlength="40" placeholder="Name 1">
      <input type="text" data-d="b" maxlength="40" placeholder="Name 2" style="margin-top:9px">
      <button class="btn primary" id="sub-collect">Bhejo</button>`;
  return `<label>5 naam — ${who} inhe dil / dimag / kutte ki shakl / friend / tatti pe set karega</label>` +
    [0,1,2,3,4].map(i => `<input type="text" data-d="n${i}" maxlength="24" placeholder="Naam ${i+1}" style="margin-top:9px">`).join('') +
    `<button class="btn primary" id="sub-collect">Bhejo</button>`;
}

function spin(){ return `<div class="spin"><i></i><i></i><i></i></div>`; }

function paint(html){
  $('#game-body').innerHTML = html;
  loadDrafts();
}

/* ---------------- history ---------------- */
function renderHistory(){
  const H = (S && S.history) || [];
  if(!H.length){ $('#hist-body').innerHTML = `<div class="empty">Abhi kuch nahi hua.<br>Khelo phir yahan sab dikhega.</div>`; return; }
  $('#hist-body').innerHTML = H.map(h => {
    let body = '';
    if(h.type === 'truth')
      body = `<div class="hq">${esc(h.q)}</div><div class="ha">${esc(h.a)}</div>`;
    else if(h.type === 'dare')
      body = `<div class="hq">${esc(h.q)}</div>` +
             (imgs[h.imgId] ? `<img class="proof" src="${imgs[h.imgId]}" data-zoom="1" alt="proof">` : `<div class="ha">photo load nahi hui</div>`) +
             `<div class="ha">✅ approved by ${esc(h.ok)}</div>`;
    else if(h.type === 'situation')
      body = `<div class="hq">🛟 ${esc(h.saved)} bacha &nbsp;·&nbsp; 💀 ${esc(h.burned)} gaya</div>`;
    else
      body = `<div class="hmap">${SLOTS.map(s=>`<span>${s.ico} ${esc(h.map[s.k])}</span>`).join('')}</div>`;
    return `<div class="hitem"><div class="hhead">
      <span class="badge ${h.type}">${CATS[h.type].nm}</span>
      <span class="hn">${esc(h.actor)}</span>
      <span class="ht">by ${esc(h.from)}</span></div>${body}</div>`;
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
  const t = S ? S.code : '';
  navigator.clipboard && navigator.clipboard.writeText(t);
  $('#btn-copy').textContent = 'Copied'; setTimeout(()=>$('#btn-copy').textContent='Copy', 1200);
};
$('#btn-start').onclick = () => act({ t:'start' });
$('#btn-hist').onclick = () => { show('history'); renderHistory(); };
$('#btn-back').onclick = () => { show('game'); render(); };
$('#in-code').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g,''); });
$('#lightbox').onclick = () => $('#lightbox').classList.remove('on');

document.addEventListener('click', e => {
  const z = e.target.closest('[data-zoom]');
  if(z){ $('#lightbox-img').src = z.getAttribute('src'); $('#lightbox').classList.add('on'); return; }

  const pk = e.target.closest('[data-pick]');
  if(pk){ clearDrafts(); act({ t:'pick', cat: pk.getAttribute('data-pick') }); return; }

  const ch = e.target.closest('[data-choose]');
  if(ch){ act({ t:'choose', pick: ch.getAttribute('data-choose') }); return; }

  const id = e.target.id;
  if(!id) return;
  const R = S && S.round;

  if(id === 'sub-collect' && R){
    let p;
    if(R.type === 'truth' || R.type === 'dare'){
      const q = ($('[data-d="q"]').value||'').trim();
      if(!q) return flash('kuch to likho');
      p = { q };
    } else if(R.type === 'situation'){
      const a = ($('[data-d="a"]').value||'').trim(), b = ($('[data-d="b"]').value||'').trim();
      if(!a || !b) return flash('dono naam daalo');
      p = { a, b };
    } else {
      const names = [0,1,2,3,4].map(i => ($(`[data-d="n${i}"]`).value||'').trim());
      if(names.some(n => !n)) return flash('paanchon naam daalo');
      p = { names };
    }
    clearDrafts(); act({ t:'submit', p });
    return;
  }

  if(id === 'pick-now'){ act({ t:'picknow' }); return; }

  if(id === 'sub-answer'){
    const t = ($('[data-d="ans"]').value||'').trim();
    if(!t) return flash('jawab likho');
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
      if(!v) return flash('saare 5 bharo');
      map[s.k] = v;
    }
    if(new Set(Object.values(map)).size !== 5) return flash('har naam alag jagah par');
    clearDrafts(); act({ t:'assign', map }); return;
  }

  if(id === 'next'){ clearDrafts(); pendingImg = null; act({ t:'next' }); return; }
});

document.addEventListener('change', e => {
  if(e.target.id === 'f-proof' && e.target.files && e.target.files[0]){
    const box = $('#upl-box'); if(box) box.textContent = 'photo ready kar rahe hain…';
    compress(e.target.files[0], d => {
      if(!d) { flash('photo nahi khuli'); return; }
      pendingImg = { id: uid(8), data: d };
      render();
    });
  }
});

function flash(msg){ setConn(msg,'bad'); setTimeout(()=>setConn('connected','ok'), 1800); }

/* keep the lobby/game screen alive on tab wake */
document.addEventListener('visibilitychange', () => {
  if(!document.hidden && isHost && S) pushState();
});

show('home');
