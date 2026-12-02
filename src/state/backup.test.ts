import { describe, expect, it } from 'vitest'
import {
  createRanchBackup,
  parseRanchBackup,
  ranchBackupFileName,
  shouldRestoreFromFile,
} from './backup'
import type { Pen } from './types'

const pen: Pen = {
  id: 'pen-1',
  name: '左侧牛马圈',
  seed: 42,
  x: 300,
  y: 1200,
  radius: 168,
  animals: [
    {
      id: 'animal-1',
      kind: 'cow',
      title: '测试牛',
      notes: '一条备注',
      scale: 1.2,
      temper: 0.3,
      seed: 7,
      createdAt: 1,
      updatedAt: 2,
    },
  ],
  createdAt: 1,
}

function encode(value: unknown): string {
  return JSON.stringify(value)
}

describe('ranch backups', () => {
  it('round-trips pens and pen settings', () => {
    const backup = createRanchBackup(
      [pen],
      {
        'pen:sound:v1': 'off',
        'pen:journal-size:v1': '{"w":640}',
        other: 'not exported',
      },
      '2026-12-02T00:00:00.000Z',
    )
    const parsed = parseRanchBackup(encode(backup))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.backup.pens).toEqual([pen])
    expect(parsed.backup.settings).toEqual({
      'pen:sound:v1': 'off',
      'pen:journal-size:v1': '{"w":640}',
    })
    expect(parsed.backup.exportedAt).toBe('2026-12-02T00:00:00.000Z')
  })

  it('rejects files that are not JSON', () => {
    expect(parseRanchBackup('not json')).toEqual({
      ok: false,
      error: '这个文件不是有效的 JSON 备份',
    })
  })

  it('rejects a different app format', () => {
    const parsed = parseRanchBackup(
      encode({ app: 'something-else', version: 1, pens: [] }),
    )
    expect(parsed).toEqual({
      ok: false,
      error: '这不是牛马圈的数据文件',
    })
  })

  it('rejects unsupported versions', () => {
    const parsed = parseRanchBackup(
      encode({ app: 'pen-ranch', version: 2, pens: [] }),
    )
    expect(parsed).toEqual({
      ok: false,
      error: '备份文件版本 2 暂不支持',
    })
  })

  it('rejects a missing pen list', () => {
    const parsed = parseRanchBackup(
      encode({ app: 'pen-ranch', version: 1 }),
    )
    expect(parsed).toEqual({
      ok: false,
      error: '备份文件里的牛马圈数据不完整',
    })
  })

  it('ignores settings that are not pen-prefixed strings', () => {
    const parsed = parseRanchBackup(
      encode({
        app: 'pen-ranch',
        version: 1,
        pens: [],
        settings: {
          'pen:ok': 'yes',
          'pen:number': 3,
          unrelated: 'no',
          '__proto__': 'no',
        },
      }),
    )
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.backup.settings).toEqual({ 'pen:ok': 'yes' })
  })

  it('names files with local date and time', () => {
    expect(ranchBackupFileName(new Date(2026, 11, 2, 15, 30))).toBe(
      'pen-ranch-20261202-1530.json',
    )
  })

  it('restores a file when the browser copy is empty', () => {
    const backup = createRanchBackup([pen], {}, '2020-01-01T00:00:00.000Z')
    expect(shouldRestoreFromFile(0, backup, Date.now())).toBe(true)
  })

  it('keeps a newer browser copy over an older file', () => {
    const backup = createRanchBackup(
      [pen],
      {},
      '2026-01-01T00:00:00.000Z',
    )
    const changedAt = Date.parse('2026-06-01T00:00:00.000Z')
    expect(shouldRestoreFromFile(1, backup, changedAt)).toBe(false)
  })

  it('restores a file that is clearly newer than the browser copy', () => {
    const backup = createRanchBackup(
      [pen],
      {},
      '2026-06-02T00:00:00.000Z',
    )
    const changedAt = Date.parse('2026-06-01T00:00:00.000Z')
    expect(shouldRestoreFromFile(1, backup, changedAt)).toBe(true)
  })

  it('does not restore an empty file', () => {
    const backup = createRanchBackup([], {}, '2026-06-02T00:00:00.000Z')
    expect(shouldRestoreFromFile(0, backup, null)).toBe(false)
  })
})
