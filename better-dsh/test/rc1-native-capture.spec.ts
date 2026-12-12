import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { captureNativeTools } from '../src/native-capture.ts'

describe('native tool capture on RC1', () => {
  it('captures the scoped definitions from getAll without schemas', () => {
    const agent = {} as Agent
    const read = { name: 'read' }
    const ctx = { tools: { getAll: (scope: Agent) => {
      expect(scope).toBe(agent)
      return [read]
    } } } as unknown as Context
    expect(captureNativeTools(ctx, agent).read).toBe(read)
  })
})
