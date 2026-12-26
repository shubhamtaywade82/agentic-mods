// Unit tests for trace's pure helpers. The tree itself is tested in
// packages/core/test/trace.test.ts, where it lives.

import { expect, test } from 'claude-code/testing'
import { fileTouchFromTool, toolLabel, traceSpinnerSuffix } from '../src/lib/summary'

// --------------------------------------------------------- summary helpers

test('toolLabel formats a tool + command head', () => {
  expect(toolLabel('Bash', 'ls -la\necho hi')).toBe('Bash: ls -la')
  expect(toolLabel('Read', undefined)).toBe('Read')
  expect(toolLabel(undefined, undefined)).toBe('unknown')
})

test('fileTouchFromTool maps Write/Edit to write, others to read', () => {
  expect(fileTouchFromTool('Write', 'a.ts')?.op).toBe('write')
  expect(fileTouchFromTool('Edit', 'a.ts')?.op).toBe('write')
  expect(fileTouchFromTool('Read', 'a.ts')?.op).toBe('read')
  expect(fileTouchFromTool('Read', undefined)).toBeNull()
})

test('traceSpinnerSuffix packs the running/total counts into one line', () => {
  const line = traceSpinnerSuffix({
    total: 5,
    running: 2,
    completed: 3,
    failed: 0,
    cancelled: 0,
    agents: 1,
    tools: 3,
    filesTouched: 0,
  })
  expect(line).toBe(' · trace: 2 running / 5 nodes (1 agents, 3 tools)')
})
