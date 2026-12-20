import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';

function pythonCommand(args) {
 for (const candidate of ['python3', 'python']) {
  try { return execFileSync(candidate, args, {encoding: 'utf8', env: {...process.env, PYTHONUTF8: '1'}}); }
  catch (error) { if (error.code !== 'ENOENT' && error.status !== 9009) throw error; }
 }
 throw new Error('Python 3 is required for metadata checks');
}

test('VERSION is the single release version and all generated metadata is current',async()=>{
 const version=(await readFile('VERSION','utf8')).trim();
 const readme=await readFile('README.md','utf8');
 assert.equal(readme.match(/当前工作版本：\*\*([^*]+)\*\*/)?.[1],version);
 assert.equal(JSON.parse(await readFile('package.json','utf8')).version,version);
 assert.equal(JSON.parse(await readFile('package-lock.json','utf8')).packages[''].version,version);
 pythonCommand(['scripts/sync-metadata.py','--check']);
});
test('default model references and aliases are part of the versioned library',async()=>{
 const defaults=JSON.parse(await readFile('internal/metadata/defaults.json','utf8'));
 const library=JSON.parse(await readFile('internal/fingerprint/data/model_metadata.json','utf8'));
 const refs=new Set(library.models.map(m=>m.id));
 assert(refs.has(defaults.oauth_expected));
 assert(refs.has(defaults.api_expected));
 for(const value of Object.values(defaults.model_aliases))assert(refs.has(value));
});
