// Headless test of the host reducer: stub DOM, eval app.js up to the EVENTS section.
const fs = require('fs');
const src = fs.readFileSync(require('path').join(__dirname,'..','app.js'), 'utf8');
const body = src.split('/* ============================================================\n   EVENTS')[0];

const stubEl = new Proxy({ value:'', textContent:'', style:{}, className:'', innerHTML:'',
  classList:{add(){},remove(){},contains(){return false}}, getAttribute(){return null},
  addEventListener(){}, setAttribute(){}, click(){} }, { get:(t,k)=> k in t ? t[k] : (()=>{}) , set:(t,k,v)=>{t[k]=v;return true} });

global.document = {
  querySelector: () => stubEl, querySelectorAll: () => [],
  addEventListener(){}, createElement: () => ({ getContext:()=>({drawImage(){}}), toDataURL:()=>'x' }),
};
global.window = { scrollTo(){} };
global.localStorage = { _d:{}, getItem(k){return this._d[k]||null}, setItem(k,v){this._d[k]=v}, };
global.navigator = {};
global.mqtt = { connect: () => ({ on(){}, publish(){}, subscribe(){}, end(){} }) };
global.FileReader = function(){}; global.Image = function(){};

eval(body + '\nglobal.__api = { applyAct, newState, get S(){return S}, set S(v){S=v}, SLOTS, CATKEYS, REAX, ANON, tally };');
const A = global.__api;

let fails = 0;
const ok_silent = (c,m) => { if(!c){ fails++; console.log('  x ' + m); } };
const ok = (c, m) => { if(!c){ fails++; console.log('  ✗ ' + m); } else console.log('  ✓ ' + m); };

// --- build a 3 player room, host = H ---
A.S = A.newState('ABCDE');
A.S.hostId = 'H';
A.applyAct({t:'join', from:'H', name:'Host'});
A.applyAct({t:'join', from:'B', name:'Bob'});
A.applyAct({t:'join', from:'C', name:'Cara'});
ok(A.S.players.length === 3, '3 players joined');
ok(!A.applyAct({t:'join', from:'B', name:'Bob'}), 'duplicate join ignored');
ok(!A.applyAct({t:'start', from:'B'}), 'non-host cannot start');
A.applyAct({t:'start', from:'H'});
ok(A.S.started, 'host started game');

// --- TRUTH round ---
ok(!A.applyAct({t:'pick', from:'B', cat:'truth'}), 'only current player can pick');
A.applyAct({t:'pick', from:'H', cat:'truth'});
ok(A.S.round.type==='truth' && A.S.round.phase==='collect', 'truth round opened');
ok(!A.applyAct({t:'submit', from:'H', p:{q:'self'}}), 'actor cannot submit a question');
A.applyAct({t:'submit', from:'B', p:{q:'Crush kaun?'}});
ok(A.S.round.phase==='collect', 'waits for everyone');
A.applyAct({t:'submit', from:'C', p:{q:'Sabse bada jhooth?'}});
ok(A.S.round.phase==='answer' && A.S.round.picked, 'auto-picked one question');
ok(!A.applyAct({t:'answer', from:'B', text:'x'}), 'only actor answers');
A.applyAct({t:'answer', from:'H', text:'koi nahi'});
ok(A.S.round.phase==='reveal', 'answer -> reveal');
A.applyAct({t:'next', from:'C'});
ok(A.S.history.length===1 && A.S.history[0].a==='koi nahi', 'truth saved in history');
ok(A.S.turnIdx===1, 'turn moved to Bob');
ok(A.S.players[0].used.join()==='truth', 'truth marked used for Host');

// --- SITUATION round (Bob) ---
A.applyAct({t:'pick', from:'B', cat:'situation'});
A.applyAct({t:'submit', from:'H', p:{a:'Maa',b:'Papa'}});
A.applyAct({t:'submit', from:'C', p:{a:'Dog',b:'Phone'}});
ok(A.S.round.phase==='choose', 'situation -> choose');
A.applyAct({t:'choose', from:'B', pick:'a'});
ok(A.S.round.saved === A.S.round.picked.a && A.S.round.burned === A.S.round.picked.b, 'saved/burned set right');
A.applyAct({t:'next', from:'B'});
ok(A.S.history[0].type==='situation' && A.S.history[0].saved, 'situation in history');

// --- BLOPPER round (Cara) ---
A.applyAct({t:'pick', from:'C', cat:'blooper'});
A.applyAct({t:'submit', from:'H', p:{names:['a','b','c','d','e']}});
A.applyAct({t:'submit', from:'B', p:{names:['p','q','r','s','t']}});
ok(A.S.round.phase==='assign', 'blopper -> assign');
const nm = A.S.round.picked.names;
const badMap = {}; A.SLOTS.forEach(s => badMap[s.k] = nm[0]);
ok(!A.applyAct({t:'assign', from:'C', map:badMap}), 'duplicate names rejected');
const goodMap = {}; A.SLOTS.forEach((s,i) => goodMap[s.k] = nm[i]);
A.applyAct({t:'assign', from:'C', map:goodMap});
ok(A.S.round.phase==='reveal', 'blopper assigned');
A.applyAct({t:'next', from:'C'});
ok(A.S.history[0].map && Object.keys(A.S.history[0].map).length===5, 'blopper map saved');

// --- DARE round (Host again) ---
ok(A.S.turnIdx===0, 'cycled back to Host');
ok(!A.applyAct({t:'pick', from:'H', cat:'truth'}), 'truth blocked this cycle');
A.applyAct({t:'pick', from:'H', cat:'dare'});
A.applyAct({t:'submit', from:'B', p:{q:'Pushups karo'}});
ok(!A.applyAct({t:'picknow', from:'B'}), 'cannot skip the waiting in the first 30s');
A.S.round.phaseAt = Date.now() - 31000;
A.applyAct({t:'picknow', from:'B'});
ok(A.S.round.phase==='proof', 'after 30s the waiting can be skipped');
ok(A.S.round.early === true && A.S.round.missed.join()==='Cara', 'who was skipped is recorded');
ok(!A.applyAct({t:'approve', from:'B'}), 'cannot approve before proof');
A.applyAct({t:'proof', from:'H', imgId:'IMG1'});
ok(A.S.round.phase==='approve', 'proof -> approve');
ok(!A.applyAct({t:'approve', from:'H'}), 'actor cannot self-approve');
const asker = A.S.round.picked.from;
A.applyAct({t:'approve', from: asker});
ok(A.S.round.phase==='reveal', 'asker approved the dare');
A.applyAct({t:'next', from:'H'});
ok(A.S.players[0].used.join()==='truth,dare', 'two categories used by Host');

// --- 4-cycle reset ---
A.S.turnIdx = 0;
A.S.players[0].used = A.CATKEYS.slice();
A.applyAct({t:'pick', from:'H', cat:'truth'});
ok(A.S.round && A.S.players[0].used.join()==='truth', 'after all 4 used, cycle resets');

// --- leave mid round ---
A.applyAct({t:'leave', from:'H'});
ok(A.S.players.length===2 && A.S.round===null, 'actor leaving clears the round');



// --- ANONYMOUS: resolves to one of two hidden games ---
A.applyAct({t:'join', from:'H', name:'Host'});     // host rejoins after leaving
ok(A.S.players.map(p=>p.id).join()==='B,C,H', 'host rejoined at the end of the order');
A.S.round = null; A.S.turnIdx = 0; A.S.players.forEach(p => p.used = []);

const seen = new Set();
for(let i=0;i<40;i++){
  A.S.round = null; A.S.players[0].used = [];
  A.applyAct({t:'pick', from:'B', cat:'anonymous'});
  seen.add(A.S.round.type);
  ok_silent(A.S.round.via === 'anonymous', 'via kept');
}
ok(A.S.players[0].used.join()==='anonymous', 'the card marked used is Anonymous, not the hidden game');
ok(seen.size === 2 && A.ANON.every(t => seen.has(t)), 'Anonymous reaches both hidden games over many rolls');

// --- ONE WORD ---
A.S.round = null; A.S.turnIdx = 0; A.S.players.forEach(p => p.used = []);
A.applyAct({t:'pick', from:'B', cat:'anonymous'});
A.S.round.type = 'oneword'; A.S.round.phase = 'collect'; A.S.round.subs = {};
ok(!A.applyAct({t:'submit', from:'B', p:{w:'self'}}), 'the person being described cannot submit');
A.applyAct({t:'submit', from:'C', p:{w:'  Chaotic  '}});
ok(A.S.round.subs['C'].w === 'Chaotic', 'the word is trimmed');
ok(A.S.round.phase === 'collect', 'still waiting for the last person');
ok(!A.applyAct({t:'picknow', from:'C'}), 'one word cannot be cut short early either');
A.applyAct({t:'submit', from:'H', p:{w:'loud and messy'}});
ok(A.S.round.subs['H'].w === 'loud', 'only the first word is kept');
ok(A.S.round.phase === 'reveal', 'one word goes straight to the reveal, no random pick');
ok(A.S.round.words.length === 2 && A.S.round.words.slice().sort().join()==='Chaotic,loud', 'both words are revealed');
A.applyAct({t:'next', from:'B'});
ok(A.S.history[0].type==='oneword' && A.S.history[0].words.length===2, 'one word saved in history');
ok(A.S.history[0].from==='everyone', 'no single author — it is anonymous');

// --- MOST LIKELY: everyone votes ---
A.S.round = null; A.S.turnIdx = 1; A.S.players.forEach(p => p.used = []);
A.applyAct({t:'pick', from:'C', cat:'anonymous'});
A.S.round.type = 'likely'; A.S.round.phase = 'collect'; A.S.round.subs = {};
A.applyAct({t:'submit', from:'B', p:{q:'Who will marry first?'}});
A.applyAct({t:'submit', from:'H', p:{q:'Who lies most?'}});
ok(A.S.round.phase === 'vote', 'likely -> vote');
ok(!A.applyAct({t:'vote', from:'B', pid:'ZZZ'}), 'cannot vote for a non-player');
A.applyAct({t:'vote', from:'B', pid:'H'});
A.applyAct({t:'vote', from:'C', pid:'H'});
ok(A.S.round.phase === 'vote', 'waits until everyone has voted');
A.applyAct({t:'vote', from:'H', pid:'B'});
ok(A.S.round.phase === 'reveal', 'last vote opens the results');
const t2 = A.tally(A.S.round);
ok(t2[0].name === 'Host' && t2[0].n === 2, 'votes counted right');
A.applyAct({t:'next', from:'C'});
ok(A.S.history[0].tally[0].n === 2, 'vote counts saved in history');

// change your vote before the reveal
A.S.round = null; A.S.turnIdx = 1; A.S.players.forEach(p => p.used = []);
A.applyAct({t:'pick', from:'C', cat:'anonymous'});
A.S.round.type='likely'; A.S.round.phase='vote'; A.S.round.picked={from:'B',q:'x'}; A.S.round.votes={};
A.applyAct({t:'vote', from:'B', pid:'H'});
A.applyAct({t:'vote', from:'B', pid:'C'});
ok(A.S.round.votes['B']==='C' && Object.keys(A.S.round.votes).length===1, 'a vote can be changed, not doubled');
ok(!A.applyAct({t:'revealnow', from:'H'}), 'RESULTS CANNOT OPEN ON ONE VOTE (the reported bug)');
ok(A.S.round.phase==='vote', 'still collecting votes');
A.S.round.phaseAt = Date.now() - 31000;
ok(A.applyAct({t:'revealnow', from:'H'}), 'after 30s the results can be forced open');
ok(A.S.round.phase==='reveal' && A.S.round.early===true, 'results opened early, and marked as early');
ok(A.S.round.missed.sort().join()==='Cara,Host', 'names the people who never voted');

// and when everyone HAS voted, there is nothing to force
A.S.round = null; A.S.turnIdx = 1; A.S.players.forEach(p => p.used = []);
A.applyAct({t:'pick', from:'C', cat:'anonymous'});
A.S.round.type='likely'; A.S.round.phase='vote'; A.S.round.picked={from:'B',q:'x'};
A.S.round.votes={}; A.S.round.phaseAt = Date.now() - 60000;
A.applyAct({t:'vote', from:'B', pid:'H'});
A.applyAct({t:'vote', from:'C', pid:'H'});
A.applyAct({t:'vote', from:'H', pid:'H'});
ok(A.S.round.phase==='reveal' && !A.S.round.early, 'a full vote is never marked early');

console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails?1:0);
