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

eval(body + '\nglobal.__api = { applyAct, newState, get S(){return S}, set S(v){S=v}, SLOTS, CATKEYS, REAX };');
const A = global.__api;

let fails = 0;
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
A.applyAct({t:'picknow', from:'B'});
ok(A.S.round.phase==='proof', 'picknow works with 1 submission');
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


// --- MOST LIKELY ---
A.applyAct({t:'join', from:'H', name:'Host'});  // Host rejoins after leaving
ok(A.S.players.map(p=>p.id).join()==='B,C,H', 'host rejoined at the end of the order');
A.S.round = null; A.S.turnIdx = 0; A.S.players[1].used = [];
A.applyAct({t:'pick', from:'B', cat:'likely'});
A.applyAct({t:'submit', from:'H', p:{q:'Most likely to get arrested'}});
A.applyAct({t:'submit', from:'C', p:{q:'Most likely to cry'}});
ok(A.S.round.phase==='nominate', 'likely -> nominate');
ok(!A.applyAct({t:'nominate', from:'B', pid:'ZZZ'}), 'cannot nominate a non-player');
ok(!A.applyAct({t:'nominate', from:'C', pid:'H'}), 'only actor nominates');
A.applyAct({t:'nominate', from:'B', pid:'C'});
ok(A.S.round.chosen==='C' && A.S.round.phase==='reveal', 'nominated a teammate');
// reactions
A.applyAct({t:'reax', from:'H', e:'\u{1F602}'});
A.applyAct({t:'reax', from:'C', e:'\u{1F602}'});
ok(Object.keys(A.S.round.reax).length===2, 'two reactions counted');
A.applyAct({t:'reax', from:'H', e:'\u{1F602}'});
ok(Object.keys(A.S.round.reax).length===1, 'tapping the same emoji removes it');
ok(!A.applyAct({t:'reax', from:'H', e:'XX'}), 'unknown emoji rejected');
A.applyAct({t:'next', from:'B'});
ok(A.S.history[0].chosen==='Cara' && A.S.history[0].reax.length===1, 'likely + reactions in history');

// --- RANK IT ---
A.S.turnIdx = 1;
A.applyAct({t:'pick', from:'C', cat:'rank'});
A.applyAct({t:'submit', from:'H', p:{q:'Rank everyone on who lies most'}});
A.applyAct({t:'submit', from:'B', p:{q:'Rank everyone on funniest'}});
ok(A.S.round.phase==='ranking', 'rank -> ranking');
ok(!A.applyAct({t:'rank', from:'C', order:['H','B']}), 'incomplete ranking rejected');
ok(!A.applyAct({t:'rank', from:'C', order:['H','H','B']}), 'duplicate ranking rejected');
A.applyAct({t:'rank', from:'C', order:['B','H','C']});
ok(A.S.round.phase==='reveal', 'ranking locked');
A.applyAct({t:'next', from:'C'});
ok(A.S.history[0].order.join()==='Bob,Host,Cara', 'ranking saved as names');

// --- CHICKEN OUT ---
A.S.turnIdx = 2; A.S.players[2].used = [];
A.applyAct({t:'pick', from:'H', cat:'truth'});
ok(!A.applyAct({t:'chicken', from:'H'}), 'cannot chicken out while collecting');
A.applyAct({t:'submit', from:'B', p:{q:'tell us a secret'}});
A.applyAct({t:'picknow', from:'B'});
ok(!A.applyAct({t:'chicken', from:'B'}), 'only the actor can chicken out');
A.applyAct({t:'chicken', from:'H'});
ok(A.S.round.phase==='reveal' && A.S.players[2].chicken===1, 'chicken out recorded');
A.applyAct({t:'next', from:'H'});
ok(A.S.history[0].chicken===true, 'chicken saved in history');

console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails?1:0);
