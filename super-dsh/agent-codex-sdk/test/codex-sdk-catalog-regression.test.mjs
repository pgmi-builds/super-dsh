import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { providerSdkLaunch } from "../dist/codex-sdk-launch.js";

const provider = { id: "local", label: "Local", baseUrl: "http://127.0.0.1:9/v1", protocol: "responses", auth: {kind:"env", name:"TEST_KEY"}, models: [{ id:"test-model" }] };

test("missing metadata never creates an invalid SDK catalog before the first prompt", () => {
  const root = mkdtempSync(join(tmpdir(), "sdk-catalog-"));
  const launch = providerSdkLaunch(root, root, provider);
  assert.equal(launch.config.model_catalog_json, undefined);
  assert.equal(typeof launch.prepare, "function");
});

test("incomplete stale entries are repaired from complete native metadata", () => {
  const root = mkdtempSync(join(tmpdir(), "sdk-catalog-"));
  const native = join(root,"native"); mkdirSync(native);
  const complete = {slug:"native", display_name:"Native", base_instructions:"instructions", supported_reasoning_levels:[], shell_type:"default", visibility:"list", supported_in_api:true, priority:1, support_verbosity:false, truncation_policy:{mode:"tokens",limit:1000}, experimental_supported_tools:[], future_metadata:{kept:true}};
  writeFileSync(join(native,"models_cache.json"), JSON.stringify({models:[complete]}));
  mkdirSync(join(root,"codex-catalogs"));
  writeFileSync(join(root,"codex-catalogs","local.json"), JSON.stringify({models:[{slug:"test-model",display_name:"bad"}]}));
  const launch = providerSdkLaunch(root,native,provider);
  const model = JSON.parse(readFileSync(launch.config.model_catalog_json,"utf8")).models[0];
  assert.deepEqual(model.supported_reasoning_levels, []);
  assert.deepEqual(model.future_metadata, {kept:true});
});
