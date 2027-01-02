import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { inspect, verifyFiles, lists, planRenewals, DAY } from './renew.mjs';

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
  const check = () => verifyFiles('stable/v2', doc, name => files[name.slice('stable/v2/'.length)]);
  check();
  for (const name of Object.keys(files)) {
    files[name] += '!';
    assert.throws(check);
    files[name] = files[name].slice(0, -1);
  }
});

// Exercise the job's four-list planner using only a generated key.
function overlap(due, swap, damaged) {
  const files = new Map();
  const entries = lists.map(([path, id, variable]) => [path, id, variable, pin]);
  const env = {};
  for (const [path, id, variable] of entries) {
    env[variable] = secret;
    const directory = path.slice(0, path.lastIndexOf('/'));
    const v2 = directory === 'stable/v2';
    const channel = (swap === directory ? !v2 : v2) ? 'stable-v2' : 'stable';
    const doc = { ...index, key_id: id, channel,
      issued_at: now - (due.includes(directory) ? 20 : 1) * DAY,
      expires_at: now + (due.includes(directory) ? 10 : 29) * DAY };
    if (directory.startsWith('stable/')) {
      const add = (name, data) => {
        files.set(directory + '/' + name, data);
        return createHash('sha256').update(data).digest('hex');
      };
      doc.manifest_sha256 = add('manifest.json', directory);
      doc.catalog_sha256 = add('catalog.json', JSON.stringify({
        layers: [{torrent: 'a.torrent', sha256: add('a.torrent', directory + '/torrent')}],
      }));
    }
    const bytes = Buffer.from(JSON.stringify(doc) + '\n');
    files.set(path + '.json', bytes);
    files.set(path + '.sig', sign(null, bytes, privateKey));
  }
  if (damaged) files.set(damaged, 'damaged');
  return planRenewals('--renew', now, entries, path => files.get(path), env);
}

for (const due of [['stable/v1'], ['stable/v2'], ['stable/v1', 'stable/v2']]) {
  test('only due data indexes renew: ' + due.join(', '), () => {
    const plan = overlap(due);
    assert.equal(plan.due, true);
    assert.deepEqual(plan.changes.map(([path]) => path), due.map(dir => dir + '/index'));
    for (const [path, {json}] of plan.changes) {
      const doc = JSON.parse(json);
      assert.equal(doc.channel, path === 'stable/v1/index' ? 'stable' : 'stable-v2');
      assert.equal(doc.version, 43);
    }
  });
}

for (const directory of ['stable/v1', 'stable/v2']) {
  test(directory + ' rejects the other channel even with the same signing key', () => {
    assert.throws(() => overlap([], directory), assert.AssertionError);
  });
}

test('a damaged data file in either directory stops every renewal', () => {
  for (const directory of ['stable/v1', 'stable/v2']) {
    for (const name of ['manifest.json', 'catalog.json', 'a.torrent']) {
      assert.throws(() => overlap([], undefined, directory + '/' + name), /Data digest mismatch/);
    }
  }
});
