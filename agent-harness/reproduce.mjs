// Synthetic fixture only; run with Node 22+ and Git.
// Usage: node reproduce.mjs /absolute/path/to/verify.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
const runner = resolve(process.argv[2] ?? '');
assert.ok(process.argv[2] && existsSync(runner), 'Supply the pinned public verification runner path.');
const workspace = mkdtempSync(join(tmpdir(), 'harness-demo-'));
const root = join(workspace, 'fixture'); mkdirSync(root);
const harness = resolve(runner, '../../..', '..');
const planner = join(harness, 'scripts/catalog.mjs');
const receipt = join(workspace, 'scoped.json');
const releaseReceipt = join(workspace, 'release.json');
const write = (p, value) => writeFileSync(join(root, p), value);
function exec(command, args) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8' });
  assert.ifError(result.error);
  return result;
}
function git(...args) {
  const r = exec('git', args);
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}
function verify(label, status, ...args) {
  const r = exec(process.execPath, [runner, ...args, '--base', base]);
  assert.equal(r.status, status, r.stdout + r.stderr);
  console.log('\n=== ' + label + ' ===\nHEAD ' + git('rev-parse', 'HEAD') + '\n' + r.stdout.trim() + '\nExit ' + r.status);
  return r.stdout;
}
let base;
try {
  for (const dir of ['.agent-harness', 'src/api', 'migrations', 'docs']) mkdirSync(join(root, dir), {recursive:true});
  git('init', '-q'); git('config', 'user.name', 'Synthetic Demo'); git('config', 'user.email', 'demo@example.invalid');
  const spec = {
    version: 1,
    checks: {
      unit: {purpose:'Baseline: execute a nonempty unit assertion.',command:[process.execPath,'checks.mjs','unit']},
      contract: {purpose:'Verify API response matches its declared type.',command:[process.execPath,'checks.mjs','contract']},
      database: {purpose:'Verify migration contains the unique identifier constraint.',command:[process.execPath,'checks.mjs','database']},
      browser: {purpose:'Browser prerequisite unavailable in this synthetic run.',command:[process.execPath,'checks.mjs','browser']}
    },
    baseline:['unit'], changes:[
      {name:'API contract',paths:['src/api/'],required:['contract']},
      {name:'Persistent data',paths:['migrations/'],required:['database']},
      {name:'Documentation',paths:['docs/'],required:[]}
    ], release:['browser']
  };
  write('.agent-harness/verification.json',JSON.stringify(spec,null,2));
  write('checks.mjs', `import assert from 'node:assert/strict'; import {readFileSync} from 'node:fs';
const check=process.argv[2];if(check==='unit')assert.equal(2+2,4);
else if(check==='contract')assert.equal(typeof JSON.parse(readFileSync('src/api/response.json','utf8')).id,'string');
else if(check==='database')assert.match(readFileSync('migrations/schema.sql','utf8'),/unique\\s*\\(id\\)/i);
else if(check==='browser')process.exit(77);else throw new Error('unknown check');
console.log('Assertion passed: '+check);`);
  write('src/api/response.json','{"id":"demo-1"}\n');write('migrations/schema.sql','CREATE TABLE demo (id TEXT, UNIQUE(id));\n');write('docs/readme.md','Synthetic baseline\n');
  git('add','.');git('commit','-qm','Baseline');base=git('rev-parse','HEAD');
  write('src/api/response.json','{"id":42}\n');write('migrations/schema.sql','CREATE TABLE demo (id TEXT);\n');
  git('add','.');git('commit','-qm','Candidate with two regressions');
  const plan=verify('Changed-scope plan',0,'plan');
  for(const id of ['unit','contract','database'])assert.match(plan,new RegExp('\\[planned\\] '+id));
  assert.doesNotMatch(plan,/\[planned\] browser/);
  const blocked=verify('Rejected candidate',1,'run');
  assert.match(blocked,/\[failed\] contract/);assert.match(blocked,/\[failed\] database/);
  write('src/api/response.json','{"id":"demo-2"}\n');write('migrations/schema.sql','CREATE TABLE demo (id TEXT, UNIQUE(id), label TEXT);\n');
  git('add','.');git('commit','-qm','Fix contract and migration');
  const accepted=verify('Required scoped checks accepted',0,'run','--receipt',receipt);
  for(const id of ['unit','contract','database'])assert.match(accepted,new RegExp('\\[passed\\] '+id));
  const verified=verify('Receipt matches current clean candidate',0,'verify-receipt','--receipt',receipt);
  assert.match(verified,/Receipt matches current clean candidate/);
  const release=verify('Release still blocked: browser skipped',1,'run','--release','--receipt',releaseReceipt);assert.match(release,/\[skipped\] browser/);
  assert.equal(JSON.parse(readFileSync(releaseReceipt,'utf8')).status,'incomplete');
  const rejectedReceipt=exec(process.execPath,[runner,'verify-receipt','--base',base,'--release','--receipt',releaseReceipt]);
  assert.equal(rejectedReceipt.status,2);
  assert.match(rejectedReceipt.stderr,/Receipt does not cover every required passing check/);
  console.log('\n=== Incomplete release receipt rejected ===\n'+rejectedReceipt.stderr.trim()+'\nExit '+rejectedReceipt.status);
  const manifest=JSON.parse(readFileSync(join(harness,'catalog/manifest.json'),'utf8'));
  const validation=exec(process.execPath,[planner,'validate']);assert.equal(validation.status,0,validation.stderr);
  const catalogSummary=JSON.parse(validation.stdout);assert.equal(catalogSummary.valid,true);assert.equal(catalogSummary.entries,manifest.entries.length);
  console.log('\n=== Public catalog validated ===\n'+validation.stdout.trim()+'\nExit '+validation.status);
  const profile={schemaVersion:1,catalogVersion:manifest.version,runtime:'codex',packs:['core'],skills:[]};
  write('.agent-harness/profile.json',JSON.stringify(profile));
  const custom='.agents/skills/agent-brief/SKILL.md';
  mkdirSync(join(root,'.agents/skills/agent-brief'),{recursive:true});
  write(custom,'Project-owned content; must survive catalog planning.\n');
  const catalog=exec(process.execPath,[planner,'plan','--project',root]);
  assert.equal(catalog.status,1,catalog.stderr);
  const proposal=JSON.parse(catalog.stdout);
  assert.equal(proposal.mode,'read-only');assert.equal(proposal.blocked,true);
  assert.ok(proposal.operations.some(o=>o.path===custom&&o.action==='blocked-unmanaged-different'));
  assert.ok(proposal.operations.some(o=>o.action==='would-create'));
  assert.equal(readFileSync(join(root,custom),'utf8'),'Project-owned content; must survive catalog planning.\n');
  assert.ok(!existsSync(join(root,'.agents/skills/agent-task/SKILL.md')));
  console.log('\n=== Catalog plan protects existing unmanaged content ===\n'+JSON.stringify({catalogVersion:proposal.catalogVersion,selected:proposal.selected,blocked:proposal.blocked,conflict:proposal.operations.find(o=>o.path===custom),wouldCreate:proposal.operations.filter(o=>o.action==='would-create').length},null,2)+'\nExit '+catalog.status);
  function apply(project, digest) {
    return exec(process.execPath,[planner,'apply','--project',project,'--expect-plan',digest]);
  }
  const blockedApply=apply(root,proposal.planDigest);
  assert.equal(blockedApply.status,1,blockedApply.stderr);
  assert.match(blockedApply.stderr,/Blocked catalog plan/);
  assert.equal(readFileSync(join(root,custom),'utf8'),'Project-owned content; must survive catalog planning.\n');
  assert.ok(!existsSync(join(root,'.agent-harness/catalog-lock.json')));
  assert.ok(!existsSync(join(root,'.agents/skills/agent-task/SKILL.md')));
  console.log('\n=== Blocked apply preserves local ownership ===\n'+blockedApply.stderr.trim()+'\nExit '+blockedApply.status);

  const receiver=join(workspace,'clean-receiver');
  mkdirSync(join(receiver,'.agent-harness'),{recursive:true});
  const receiverProfile=join(receiver,'.agent-harness/profile.json');
  writeFileSync(receiverProfile,JSON.stringify(profile));
  const cleanPlan=()=> {
    const r=exec(process.execPath,[planner,'plan','--project',receiver]);
    assert.equal(r.status,0,r.stderr);
    return JSON.parse(r.stdout);
  };
  const first=cleanPlan();
  assert.equal(first.blocked,false);
  writeFileSync(receiverProfile,JSON.stringify({...profile,skills:['agent-decision']}));
  const stale=apply(receiver,first.planDigest);
  assert.equal(stale.status,1,stale.stderr);
  assert.match(stale.stderr,/Stale plan/);
  assert.ok(!existsSync(join(receiver,'.agents')));
  assert.ok(!existsSync(join(receiver,'.agent-harness/catalog-lock.json')));
  console.log('\n=== Stale plan rejected before skill files are written ===\n'+stale.stderr.trim()+'\nExit '+stale.status);
  writeFileSync(receiverProfile,JSON.stringify(profile));
  const reviewed=cleanPlan();
  const applied=apply(receiver,reviewed.planDigest);
  assert.equal(applied.status,0,applied.stderr);
  const installed=JSON.parse(applied.stdout);
  assert.equal(installed.applied,true);
  assert.equal(installed.planDigest,reviewed.planDigest);
  assert.equal(installed.changedFiles,reviewed.operations.filter(o=>o.action==='would-create').length);
  assert.ok(installed.changedFiles>0);
  assert.equal(readFileSync(join(receiver,custom),'utf8'),readFileSync(join(harness,'skills/agent-brief/SKILL.md'),'utf8'));
  const lock=JSON.parse(readFileSync(join(receiver,'.agent-harness/catalog-lock.json'),'utf8'));
  assert.equal(lock.files[custom],reviewed.operations.find(o=>o.path===custom).desiredBlobSha);
  const repeated=cleanPlan();
  assert.ok(repeated.operations.every(o=>o.action==='unchanged'));
  assert.equal(apply(receiver,repeated.planDigest).status,0);
  console.log('\n=== Reviewed apply writes declared files and ownership lock ===\n'+JSON.stringify(installed,null,2)+'\nExit '+applied.status+'; repeat plan unchanged');

  console.log('\nDemo assertions passed. Candidate acceptance is scoped verification, not approval or a deployment.');
} finally { rmSync(workspace,{recursive:true,force:true}); }

