import { execFileSync } from 'node:child_process';

/** Check the consumer archive itself; workspace node_modules cannot hide payload. */
export function verifyPiDelivery(tarball) {
  const files = execFileSync('tar', ['-tzf', tarball], { encoding: 'utf8' }).split('\n');
  for (const file of files) {
    if (file.startsWith('package/agent-pi-sdk/runtime/') || file.startsWith('package/node_modules/@earendil-works/') || /^package\/agent-pi(-sdk)?\/(src|node_modules)\//.test(file))
      throw new Error(`Pi runtime source/payload must be fetched, found ${file}`);
  }
  for (const file of ['agent-pi/dist/world-plugin.js', 'agent-pi-sdk/dist/world-plugin.js',
    'agent-pi-sdk/scripts/fetch-sdk-runtime.mjs']) {
    if (!files.includes(`package/${file}`)) throw new Error(`Pi delivery missing ${file}`);
  }
  const pkg = JSON.parse(execFileSync('tar', ['-xOf', tarball, 'package/package.json'], { encoding: 'utf8' }));
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    if (pkg[field]?.['@earendil-works/pi-coding-agent']) throw new Error(`Pi SDK must not be a consumer ${field}`);
  }
  if (pkg.bundledDependencies?.includes('@earendil-works/pi-coding-agent')) throw new Error('Pi SDK must not be bundled');
}
