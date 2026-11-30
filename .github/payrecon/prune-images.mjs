// Retention of a GHCR container package: the most recent published versions (tagged) are always
// kept, plus any version newer than the retention window; everything else older than the window
// is deleted. Each tagged version is an index whose image and attestation manifests are untagged
// versions of their own; the children of a kept index are kept with it, so an image is never
// left half-deleted.
//
// Usage: OWNER=DEV-ASSESSORIA-TECH PACKAGE=payrecon-backend GH_TOKEN=... \
//        node .github/payrecon/prune-images.mjs [--keep 3] [--days 20] [--dry-run]
// Copy of scripts/prune-images.mjs in payrecon-backend, where it is tested; keep both in sync.
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const DAY = 24 * 60 * 60 * 1000;
const tagsOf = (version) => version.metadata?.container?.tags ?? [];
const age = (version, now) => now - Date.parse(version.created_at);

/** Tagged versions to keep: the `keep` most recent ones and any newer than `days`. */
export function keptVersions(versions, now, { keep = 3, days = 20 } = {}) {
  const tagged = versions
    .filter((version) => tagsOf(version).length)
    .toSorted((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  return tagged.filter((version, index) => index < keep || age(version, now) < days * DAY);
}

/** Versions to delete: older than `days` and neither kept nor a manifest of a kept index. */
export function deletions(versions, keptDigests, now, { days = 20 } = {}) {
  return versions.filter(
    (version) => !keptDigests.has(version.name) && age(version, now) >= days * DAY,
  );
}

async function github(path, token, method = 'GET') {
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
    },
  });
  if (!response.ok)
    throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return method === 'DELETE' ? null : response.json();
}

const MANIFEST_TYPES = [
  'application/vnd.oci.image.index.v1+json',
  'application/vnd.docker.distribution.manifest.list.v2+json',
  'application/vnd.oci.image.manifest.v1+json',
  'application/vnd.docker.distribution.manifest.v2+json',
].join(', ');

/** Digests of the manifests an index points to (empty for a plain image manifest). */
async function children(owner, name, digest, token) {
  const repository = `${owner.toLowerCase()}/${name}`;
  const auth = await fetch(
    `https://ghcr.io/token?service=ghcr.io&scope=repository:${repository}:pull`,
    { headers: { authorization: `Basic ${Buffer.from(`token:${token}`).toString('base64')}` } },
  );
  if (!auth.ok) throw new Error(`GHCR token for ${repository}: ${auth.status}`);
  const { token: bearer } = await auth.json();
  const response = await fetch(`https://ghcr.io/v2/${repository}/manifests/${digest}`, {
    headers: { authorization: `Bearer ${bearer}`, accept: MANIFEST_TYPES },
  });
  if (!response.ok) throw new Error(`Manifest ${digest}: ${response.status}`);
  const manifest = await response.json();
  return (manifest.manifests ?? []).map((child) => child.digest);
}

async function main() {
  const { values } = parseArgs({
    options: {
      keep: { type: 'string', default: '3' },
      days: { type: 'string', default: '20' },
      'dry-run': { type: 'boolean', default: false },
    },
  });
  const options = { keep: Number(values.keep), days: Number(values.days) };
  if (!(options.keep >= 1) || !(options.days >= 1)) throw new Error('keep and days must be >= 1');
  const { OWNER: owner, PACKAGE: name, GH_TOKEN: token } = process.env;
  if (!owner || !name || !token) throw new Error('Set OWNER, PACKAGE and GH_TOKEN');
  const base = `/orgs/${owner}/packages/container/${encodeURIComponent(name)}/versions`;

  const versions = [];
  for (let page = 1; ; page++) {
    const batch = await github(`${base}?per_page=100&page=${page}`, token);
    versions.push(...batch);
    if (batch.length < 100) break;
  }
  const now = Date.now();
  const kept = keptVersions(versions, now, options);
  // Any failure to read a kept index stops the run before deleting anything.
  const keptDigests = new Set(kept.map((version) => version.name));
  for (const version of kept)
    for (const digest of await children(owner, name, version.name, token)) keptDigests.add(digest);
  const doomed = deletions(versions, keptDigests, now, options);

  const lines = [
    `### ${name}: ${versions.length} versions, ${kept.length} published kept, ${doomed.length} to delete${values['dry-run'] ? ' (dry run)' : ''}`,
    '',
    ...kept.map((v) => `- keep \`${tagsOf(v).join(', ')}\` (${v.created_at.slice(0, 10)})`),
    ...doomed.map(
      (v) =>
        `- delete \`${tagsOf(v).join(', ') || v.name.slice(0, 19)}\` (${v.created_at.slice(0, 10)})`,
    ),
  ];
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
  if (values['dry-run']) return;
  for (const version of doomed) await github(`${base}/${version.id}`, token, 'DELETE');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
