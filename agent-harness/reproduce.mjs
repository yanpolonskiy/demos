// Synthetic fixture only; run with Node 22+ and Git.
// Usage: node reproduce.mjs /absolute/path/to/verify.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
const runner = resolve(process.argv[2] ?? '');
assert.ok(process.argv[2] && existsSync(runner), 'Supply the pinned public verification runner path.');
const root = mkdtempSync(join(tmpdir(), 'harness-demo-'));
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
  const accepted=verify('Required scoped checks accepted',0,'run');
  for(const id of ['unit','contract','database'])assert.match(accepted,new RegExp('\\[passed\\] '+id));
  const release=verify('Release still blocked: browser skipped',1,'run','--release');assert.match(release,/\[skipped\] browser/);
  console.log('\nDemo assertions passed. Candidate acceptance is scoped verification, not approval or a deployment.');
} finally { rmSync(root,{recursive:true,force:true}); }
