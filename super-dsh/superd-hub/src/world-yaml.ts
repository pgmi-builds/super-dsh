import * as IncludeYaml from '@deepseek-ai/cordis-plugin-include'
import * as yaml from 'js-yaml'

/** Loader YAML APIs exposed by the running host. */
export interface WorldYamlApi {
  parseEntryYaml?: (text: string) => unknown
  stringifyEntryYaml?: (value: unknown, options: { lineWidth: number }) => string
  entryListSchema?: yaml.Schema
}

/** Parse the host dialect without evaluating its deferred expression nodes. */
export function parseWorldYaml(text: string, api: WorldYamlApi = IncludeYaml): unknown {
  if (typeof api.parseEntryYaml === 'function') return api.parseEntryYaml(text)
  if (api.entryListSchema !== undefined) return yaml.load(text, { schema: api.entryListSchema })
  throw new Error('world profile: host Include exposes no supported YAML parser')
}

/** Serialize with the host's matching Loader YAML dialect. */
export function stringifyWorldYaml(value: unknown, api: WorldYamlApi = IncludeYaml): string {
  if (typeof api.stringifyEntryYaml === 'function') return api.stringifyEntryYaml(value, { lineWidth: -1 })
  if (api.entryListSchema !== undefined) return yaml.dump(value, { schema: api.entryListSchema, lineWidth: -1, noRefs: true })
  throw new Error('world profile: host Include exposes no supported YAML serializer')
}
