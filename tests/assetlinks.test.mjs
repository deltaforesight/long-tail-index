import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = async path => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));

// A wallet verifies the Android app against this file (solana-mobile/digital-asset-links-android),
// and a statement outside its grammar reads as a failed verification.
test('the asset links name the Android app and a release certificate', async () => {
  const [links, app] = await Promise.all([read('../web/assetlinks.json'), read('../mobile/app.json')]);
  const statement = links.find(entry => entry.target?.namespace === 'android_app');
  assert.ok(statement.relation.includes('delegate_permission/common.handle_all_urls'));
  assert.equal(statement.target.package_name, app.expo.android.package);
  assert.ok(statement.target.sha256_cert_fingerprints.length > 0);
  for (const fingerprint of statement.target.sha256_cert_fingerprints) assert.match(fingerprint, /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/);
});
