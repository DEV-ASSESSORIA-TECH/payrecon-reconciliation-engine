// Rules of .github/payrecon/prune-images.mjs; run by the PayRecon prune images workflow.
import assert from 'node:assert/strict';
import test from 'node:test';
import { deletions, keptVersions } from './prune-images.mjs';

const now = Date.parse('2026-12-31T00:00:00Z');
const daysAgo = (days) => new Date(now - days * 24 * 60 * 60 * 1000).toISOString();
const version = (id, days, tags = []) => ({
  id,
  name: `sha256:${String(id).padStart(64, '0')}`,
  created_at: daysAgo(days),
  metadata: { container: { tags } },
});
const ids = (versions) => versions.map((v) => v.id);
const pruned = (versions) =>
  ids(deletions(versions, new Set(keptVersions(versions, now).map((v) => v.name)), now));

test('keeps the three latest releases even when all are older than the window', () => {
  const versions = [
    version(1, 90, ['2026.09.01.0']),
    version(2, 60, ['2026.10.01.0']),
    version(3, 45, ['2026.10.15.0']),
    version(4, 30, ['2026.11.01.0']),
    version(5, 25),
  ];
  assert.deepEqual(ids(keptVersions(versions, now)), [4, 3, 2]);
  assert.deepEqual(pruned(versions), [1, 5]);
});

test('keeps every release inside the 10-day window, beyond three', () => {
  const versions = [1, 3, 5, 8, 9.9].map((days, i) =>
    version(i + 1, days, [`2026.12.${String(20 - i).padStart(2, '0')}.0`]),
  );
  versions.push(version(9, 10, ['2026.12.01.0']));
  assert.deepEqual(ids(keptVersions(versions, now)), [1, 2, 3, 4, 5]);
  assert.deepEqual(pruned(versions), [9]);
});

test('ranks by the release date, so rebuilding an old tag does not evict newer releases', () => {
  const versions = [
    version(1, 40, ['2026.11.20.0']),
    version(2, 35, ['2026.11.21.0']),
    version(3, 30, ['2026.11.21.1']),
    version(4, 20, ['2026.10.01.0']),
  ];
  assert.deepEqual(ids(keptVersions(versions, now)), [3, 2, 1]);
  assert.deepEqual(pruned(versions), [4]);
});

test('the window boundary deletes at exactly 10 days', () => {
  assert.deepEqual(ids(deletions([version(1, 10), version(2, 9.9)], new Set(), now)), [1]);
});
