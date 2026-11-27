#!/usr/bin/env node
import { resolve } from 'node:path';
import { ensureSdkRuntime, createSdkRuntimeDeps } from '../dist/sdk-runtime.js';
const home = process.argv[2] ?? process.env.DSH_HOME;
if (!home) {
    console.error('Pass a DSH home: npm run fetch-sdk-runtime -- <DSH-home> (or set DSH_HOME).');
    process.exit(2);
}
try {
    const worldHome = resolve(home, 'agents', 'pi-sdk');
    console.log(JSON.stringify(await ensureSdkRuntime(worldHome, createSdkRuntimeDeps()), null, 2));
}
catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
}
