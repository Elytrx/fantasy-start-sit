import assert from 'node:assert/strict';
const base='http://127.0.0.1:3000';
const directory=await fetch(`${base}/api/players`).then(r=>r.json());
assert.ok(directory.players.length>1000);
assert.ok(directory.players.some(p=>!p.supported));
const a=directory.players.find(p=>p.name==='Josh Allen'&&p.position==='QB');
const b=directory.players.find(p=>p.name==='Patrick Mahomes');
assert.ok(a&&b);
for(const scoring of ['ppr','half','standard']){
 const responses=await Promise.all(Array.from({length:3},()=>fetch(`${base}/api/compare?a=${a.id}&b=${b.id}&scoring=${scoring}`)));
 for(const r of responses){const data=await r.json();assert.equal(r.status,200,JSON.stringify(data));assert.ok(!data.offseason);assert.equal(data.weekly.players.length,2);assert.ok(data.ros.players.every(p=>Number.isFinite(p.points)&&p.floor<=p.ceiling));assert.ok(data.sources.some(s=>s.key==='odds'&&s.error));console.log(scoring,data.weekly.decision.label,data.weekly.players.map(p=>`${p.player.name}: ${p.points.toFixed(1)}`).join(', '));}
}
for(const query of [`a=${a.id}&b=${a.id}`,`a=${a.id}&b=${b.id}&scoring=invalid`,`a=${a.id}&b=${directory.players.find(p=>!p.supported&&/^\d+$/.test(p.id)).id}`])assert.equal((await fetch(`${base}/api/compare?${query}`)).status,400);
assert.equal((await fetch(base)).status,200);
const report=await fetch(`${base}/api/backtest`).then(r=>r.json());assert.ok(report.weekly.length&&report.ros.length);
console.log('Integration checks passed: directory, concurrent comparisons, three scoring modes, validation, homepage and backtest.');
