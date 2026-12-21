import { describe, expect, it } from 'vitest'
import {
  UPDATE_NOTICE_BASELINE,
  compareVersions,
  updateReleasesFor,
} from './updateContent'

describe('version comparison', () => {
  it('compares dotted versions numerically', () => {
    expect(compareVersions('3.3.0', '3.1.0')).toBeGreaterThan(0)
    expect(compareVersions('v3.3.0', '3.3.0')).toBe(0)
    expect(compareVersions('3.2.0', '3.3.0')).toBeLessThan(0)
    expect(compareVersions('3.10.0', '3.9.9')).toBeGreaterThan(0)
  })
})

describe('version-difference releases', () => {
  it('lists every release after the 3.1.0 baseline for unmarked data', () => {
    expect(updateReleasesFor('3.5.0', null).map((release) => release.version))
      .toEqual(['3.5.0', '3.4.0', '3.3.0', '3.2.0'])
  })

  it('only lists releases newer than the acknowledged version', () => {
    expect(
      updateReleasesFor('4.0.1', '4.0.0').map((release) => release.version),
    ).toEqual(['4.0.1'])
    expect(
      updateReleasesFor('4.0.0', '3.8.0').map((release) => release.version),
    ).toEqual(['4.0.0'])
    expect(
      updateReleasesFor('3.8.0', '3.7.1').map((release) => release.version),
    ).toEqual(['3.8.0'])
    expect(
      updateReleasesFor('3.7.1', '3.7.0').map((release) => release.version),
    ).toEqual(['3.7.1'])
    expect(
      updateReleasesFor('3.7.0', '3.6.0').map((release) => release.version),
    ).toEqual(['3.7.0'])
    expect(
      updateReleasesFor('3.6.0', '3.5.0').map((release) => release.version),
    ).toEqual(['3.6.0'])
    expect(
      updateReleasesFor('3.5.0', '3.4.0').map((release) => release.version),
    ).toEqual(['3.5.0'])
    expect(updateReleasesFor('3.5.0', '3.5.0')).toEqual([])
  })

  it('never lists pre-baseline or future releases', () => {
    expect(updateReleasesFor('3.1.0', null)).toEqual([])
    expect(
      updateReleasesFor('3.2.0', null).map((release) => release.version),
    ).toEqual(['3.2.0'])
    expect(
      updateReleasesFor('3.4.0', null).map((release) => release.version),
    ).toEqual(['3.4.0', '3.3.0', '3.2.0'])
    expect(
      updateReleasesFor('4.0.1', null).map((release) => release.version),
    ).toEqual([
      '4.0.1',
      '4.0.0',
      '3.8.0',
      '3.7.1',
      '3.7.0',
      '3.6.0',
      '3.5.0',
      '3.4.0',
      '3.3.0',
      '3.2.0',
    ])
  })

  it('falls back to the baseline for markers older than it', () => {
    expect(
      updateReleasesFor('3.5.0', '3.0.0').map((release) => release.version),
    ).toEqual(['3.5.0', '3.4.0', '3.3.0', '3.2.0'])
  })

  it('uses 3.1.0 as the documented baseline', () => {
    expect(UPDATE_NOTICE_BASELINE).toBe('3.1.0')
  })
})
