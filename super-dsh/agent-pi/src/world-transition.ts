/** Preserve the former SDK world's identity before either Pi world boots. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function preparePiWorlds(root: string): void {
  const cli = join(root, 'agents', 'pi');
  const sdk = join(root, 'agents', 'pi-sdk');
  const marker = join(cli, 'runtime-kind.json');
  if (existsSync(marker)) {
    if (JSON.parse(readFileSync(marker, 'utf8')).kind !== 'cli') throw new Error(`pi: unrecognized runtime identity at ${marker}`);
    return;
  }
  if (existsSync(join(cli, 'dsh-sessions.json'))) {
    if (existsSync(sdk)) throw new Error(`pi: legacy SDK sessions need migration from ${cli}, but ${sdk} already exists. Preserve both homes and reconcile their sessions before enabling Pi; no data was overwritten.`);
    // Same-parent rename is atomic: original native-file mappings and DSH
    // logs move together. The native ~/.pi tree is never moved or copied.
    renameSync(cli, sdk);
  }
  mkdirSync(cli, { recursive: true });
  writeFileSync(marker, JSON.stringify({ kind: 'cli' }) + '\n', { mode: 0o600 });
}
