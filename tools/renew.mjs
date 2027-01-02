// No packages or network access. Only the four index/signature pairs can change.
import assert from 'node:assert/strict';
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const DAY = 86400;
// Public Ed25519 pins from eq-install's data, resources and ma_update modules.
export const lists = [
  ['stable/v1/index', 'data-2026-12', 'DATA_SIGNING_KEY',
    '5d75553e7a697dea26818eab8b9628f1ee9c153b705df662a0adc64ff55187f5'],
  ['stable/v2/index', 'data-2026-12', 'DATA_SIGNING_KEY',
    '5d75553e7a697dea26818eab8b9628f1ee9c153b705df662a0adc64ff55187f5'],
  ['resources/index', 'resources-2026-12', 'RESOURCES_SIGNING_KEY',
    '351bbe8b6330849182b0395d9de291f6c5ab5d954b5f89ed555498a02b2b3846'],
  ['ma-client/ma-client-index', 'ma-2026-12', 'MA_SIGNING_KEY',
    'a703433bd6f24b80f33cb49ad4999b123111aae1565feaa1007a6d42816d2df7'],
];

function read(path) {
  assert(lstatSync(path).isFile(), 'Expected a regular file');
  return readFileSync(path);
}

export function verifyFiles(directory, index, load = read) {
  const checked = (name, digest) => {
    const bytes = load(directory + '/' + name);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), digest, 'Data digest mismatch');
    return bytes;
  };
  checked('manifest.json', index.manifest_sha256);
  const catalog = JSON.parse(checked('catalog.json', index.catalog_sha256));
  for (const layer of catalog.layers) {
    assert(/^[a-zA-Z0-9_.-]+\.torrent$/.test(layer.torrent));
    checked(layer.torrent, layer.sha256);
  }
}

function publicKey(hex) {
  return createPublicKey({ format: 'jwk', key: { kty: 'OKP', crv: 'Ed25519',
    x: Buffer.from(hex, 'hex').toString('base64url') } });
}

function signingKey(secret, expected) {
  assert(secret && Buffer.from(secret, 'base64').length === 32, 'Missing or invalid signing key');
  const key = createPrivateKey({
    format: 'der', type: 'pkcs8',
    key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'),
      Buffer.from(secret, 'base64')]),
  });
  assert(createPublicKey(key).equals(expected), 'Signing key does not match the launcher');
  return key;
}

export function inspect(list, bytes, signature, now) {
  const [path, id, , hex] = list;
  const pub = publicKey(hex);
  assert(verify(null, bytes, pub, signature), path + ' signature failed');
  const doc = JSON.parse(bytes);
  assert(doc.schema === 1 && doc.key_id === id && doc.channel === (path === 'stable/v2/index' ? 'stable-v2' : 'stable'));
  assert(Number.isSafeInteger(doc.version) && doc.version > 0 && Number.isSafeInteger(doc.version + 1));
  assert(Number.isSafeInteger(doc.issued_at) && Number.isSafeInteger(doc.expires_at));
  assert(doc.issued_at <= now && now < doc.expires_at, path + ' outside validity period');
  assert(doc.expires_at - doc.issued_at <= 31 * DAY, 'Excessive validity period');

  // Preserve formatting and refuse a lossy rewrite (including duplicate JSON keys).
  const encode = (value, indent) => Buffer.from(JSON.stringify(value, null, indent) + '\n');
  const indent = bytes.equals(encode(doc, 2)) ? 2 : 0;
  assert(bytes.equals(encode(doc, indent)), path + ' cannot round-trip exactly');
  return {
    doc,
    due: doc.expires_at - now <= 10 * DAY,
    renew(secret, write) {
      const key = signingKey(secret, pub);
      if (!write || !this.due) return;
      const next = { ...doc, version: doc.version + 1, issued_at: now, expires_at: now + 30 * DAY };
      const json = encode(next, indent);
      const sig = sign(null, json, key);
      assert(verify(null, json, pub, sig), 'New signature failed');
      return { json, sig };
    },
  };
}

export function planRenewals(mode, now, entries, load, env) {
  assert(['--check', '--check-keys', '--renew'].includes(mode));
  const changes = [];
  let due = false;
  for (const list of entries) {
    const [path, , variable] = list;
    const current = inspect(list, load(path + '.json'), load(path + '.sig'), now);
    if (path.startsWith('stable/')) verifyFiles(path.slice(0, path.lastIndexOf('/')), current.doc, load);
    const { version, expires_at } = current.doc;
    console.log(path, 'v' + version, 'expires', new Date(expires_at * 1000).toISOString());
    due ||= current.due;
    if (mode === '--check') continue;
    const updated = current.renew(env[variable], mode === '--renew');
    if (updated) {
      inspect(list, updated.json, updated.sig, now);
      changes.push([path, updated]);
    }
  }
  return { changes, due };
}

function main(mode) {
  const { changes, due } = planRenewals(mode, Math.floor(Date.now() / 1000), lists, read, process.env);
  for (const [path, { json, sig }] of changes) {
    writeFileSync(path + '.json', json);
    writeFileSync(path + '.sig', sig);
    console.log('Renewed', path);
  }
  if (process.env.GITHUB_OUTPUT) {
    writeFileSync(process.env.GITHUB_OUTPUT, 'due=' + due + '\n', { flag: 'a' });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv[2]);
