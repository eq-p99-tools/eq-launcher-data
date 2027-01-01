import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { inspect, verifyFiles, DAY } from './renew.mjs';

const now = 2_000_000_000;
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const secret = privateKey.export({ format: 'jwk' }).d;
const pin = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('hex');
const list = ['fixture', 'test-key', 'unused', pin];
const index = { schema: 1, channel: 'stable', key_id: 'test-key', version: 42,
  issued_at: now - 20 * DAY, expires_at: now + 10 * DAY,
  enabled: false, assets: [{ url: 'https://example.org/test', sha256: 'a'.repeat(64) }] };

function fixture(overrides = {}, indent = 0) {
  const bytes = Buffer.from(JSON.stringify({ ...index, ...overrides }, null, indent) + '\n');
  return inspect(list, bytes, sign(null, bytes, privateKey), now);
}

test('renewal changes only version and dates, then becomes a no-op', () => {
  for (const indent of [0, 2]) {
    const current = fixture({}, indent);
    assert(current.due);
    assert.equal(current.renew(secret, false), undefined);
    const { json, sig } = current.renew(secret, true);
    const next = inspect(list, json, sig, now);
    assert.deepEqual(next.doc, { ...index, version: 43, issued_at: now, expires_at: now + 30 * DAY });
    assert.equal(next.renew(secret, true), undefined);
    assert.equal(fixture({ expires_at: index.expires_at + 1 }).renew(secret, true), undefined);
    assert.throws(() => inspect(list, json, sig, now + 30 * DAY));
    json[1] ^= 1;
    assert.throws(() => inspect(list, json, sig, now));
  }
});

test('wrong keys, channels, dates, revisions and duplicate keys fail closed', () => {
  assert.throws(() => fixture().renew(Buffer.alloc(32).toString('base64'), true));
  assert.throws(() => fixture().renew(undefined, false));
  for (const edit of [{ key_id: 'other' }, { channel: 'preview' }, { schema: 2 },
    { version: 0 }, { version: Number.MAX_SAFE_INTEGER }, { issued_at: now + 1 },
    { expires_at: now }, { expires_at: now + 12 * DAY }]) {
    assert.throws(() => fixture(edit));
  }
  const duplicate = Buffer.from('{"version":1,' + JSON.stringify(index).slice(1) + '\n');
  assert.throws(() => inspect(list, duplicate, sign(null, duplicate, privateKey), now));
});

test('all signed file references must match before renewal', () => {
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const files = { 'manifest.json': 'manifest', 'maps.torrent': 'maps' };
  files['catalog.json'] = JSON.stringify({ layers: [{ torrent: 'maps.torrent', sha256: hash('maps') }] });
  const doc = { manifest_sha256: hash('manifest'), catalog_sha256: hash(files['catalog.json']) };
  const check = () => verifyFiles(doc, name => files[name.slice('stable/v1/'.length)]);
  check();
  for (const name of Object.keys(files)) {
    files[name] += '!';
    assert.throws(check);
    files[name] = files[name].slice(0, -1);
  }
});

import { activeLists, v2, checkProjection } from './renew.mjs';
import { migrate, exportV1, validate, parseInput } from './sections.mjs';
import { readFileSync } from 'node:fs';

test('v2 is optional until staged, then pinned to stable-v2 and renewed', () => {
  assert(!activeLists(()=>false).includes(v2));
  assert(activeLists(()=>true).includes(v2));
  const channel = [v2[0],...list.slice(1)];
  const bytes = Buffer.from(JSON.stringify({...index,channel:'stable-v2'})+'\n');
  const sig = sign(null,bytes,privateKey);
  assert.throws(()=>inspect(list,bytes,sig,now));
  const result = inspect(channel,bytes,sig,now).renew(secret,true);
  const updated = inspect(channel,result.json,result.sig,now);
  assert.equal(updated.doc.channel,'stable-v2');
  assert.equal(updated.doc.version,index.version+1);
  const files = {'stable/v2/manifest.json':'{}','stable/v2/catalog.json':'{"layers":[]}'};
  const hash = s=>createHash('sha256').update(s).digest('hex');
  verifyFiles({...updated.doc,manifest_sha256:hash('{}'),catalog_sha256:hash('{"layers":[]}')},p=>files[p]);
});

const original = ['manifest','catalog'].map(n=>JSON.parse(readFileSync('stable/v1/'+n+'.json')));
test('current v1 content and layer order survive export',()=>{
  const exported=exportV1(...migrate(...original));
  const expected=structuredClone(original);
  // Omitted false is the documented schema-1 default.
  for(const c of expected[0].components) if(c.graphics===false) delete c.graphics;
  assert.deepEqual(exported,expected);
});
test('future type and transitive dependents never leak into v1',()=>{
  const [d,c]=migrate(...original);
  d.components.push({id:'future',type:'later'},{id:'mid',type:'content',requires:['future']});
  d.components.find(c=>c.id==='brewalls').requires=['mid'];
  const [m,l]=exportV1(d,c);
  for(const name of ['future','mid','brewalls']){
    assert(!m.components.some(c=>c.id===name));
    assert(!m.profiles.some(p=>p.optional.includes(name)));
    assert(!m.files.some(f=>f.component===name));
    assert(!l.layers.some(l=>l.files.some(f=>f.component===name)));
  }
});
test('ambiguous membership, unreviewed restrictions and executable paths fail publication',()=>{
  for(const change of [
    d=>d.components.push({id:'KUNARK',type:'content'}),
    d=>d.sections[1].entries.push('brewalls'),
    d=>d.sections[1].entries.push('missing'),
    d=>d.sections[1].entries.shift(),
    d=>d.sections[2].when[0].region='unknown',
    d=>d.components[0].new_restriction=true,
    d=>d.items[0].source='malicious',
    d=>d.files[0].path='../oops',
    d=>d.components[0].package={}
  ]) {
    const [m,c]=migrate(...original);
    change(m);
    assert.throws(()=>validate(m,c));
  }
});

test('duplicate keys are caught before normalization',()=>{
  assert.throws(()=>parseInput('{"p":{"enabled":false,"enabl\\u0065d":true}}'));
  assert.deepEqual(parseInput('{"label":"{one}: two"}'),{label:'{one}: two'});
});

test('projection drift blocks publishing but leaves signed renewal available with a warning', () => {
  const v2pair = migrate(...original);
  const pair = version => version === 'v2' ? v2pair : [{}, {}];
  assert.throws(() => checkProjection('--check', pair), /generated/);
  for (const mode of ['--check-renewal', '--renew']) {
    const warnings = [];
    checkProjection(mode, pair, message => warnings.push(message));
    assert.match(warnings[0], /^::warning::/);
  }
  const { json, sig } = fixture().renew(secret, true);
  assert.equal(inspect(list, json, sig, now).doc.version, 43);
});

test('pack sections require distinct Titanium switches with stock labels', () => {
  const [doc, catalog] = migrate(...original);
  const maps = doc.sections.find(s => s.id === 'map-packs');
  const graphics = doc.sections.find(s => s.id === 'graphics');
  delete maps.when[0].stock;
  assert.throws(() => validate(doc, catalog), /stock label/);
  maps.when[0].stock = 'Stock maps';
  graphics.when.push({client:'titanium', choice:'many'});
  assert.throws(() => validate(doc, catalog), /Titanium/);
  graphics.when.pop();
  maps.entries.push(graphics.entries.pop());
  assert.throws(() => validate(doc, catalog), /separate sections/);
});
