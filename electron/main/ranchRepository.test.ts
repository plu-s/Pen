import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { emptyDocument, type RanchDocument } from '@shared/ranch'
import { RanchRepository } from './ranchRepository'

const dirs: string[] = []

async function makeRepository(): Promise<{
  dir: string
  repository: RanchRepository
}> {
  const dir = await mkdtemp(join(tmpdir(), 'pen-repo-'))
  dirs.push(dir)
  return { dir, repository: new RanchRepository(dir) }
}

function documentNamed(name: string): RanchDocument {
  const document = emptyDocument()
  document.pens = [
    {
      id: 'pen-1',
      name,
      seed: 42,
      x: 800,
      y: 1200,
      radius: 168,
      animals: [],
      createdAt: 1,
    },
  ]
  return document
}

async function penName(path: string): Promise<string> {
  const raw = JSON.parse(await readFile(path, 'utf8')) as {
    pens: { name: string }[]
  }
  return raw.pens[0]?.name ?? ''
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

describe('RanchRepository', () => {
  it('creates an empty document on first launch', async () => {
    const { dir, repository } = await makeRepository()
    const bootstrap = await repository.initialize()
    expect(bootstrap.document.pens).toEqual([])
    expect(bootstrap.warning).toBeUndefined()
    const raw = JSON.parse(
      await readFile(join(dir, 'ranch.json'), 'utf8'),
    ) as { schemaVersion: number }
    expect(raw.schemaVersion).toBe(2)
  })

  it('saves and reloads the document', async () => {
    const { dir, repository } = await makeRepository()
    await repository.initialize()
    await repository.save(documentNamed('第一版'))
    const reloaded = new RanchRepository(dir)
    const bootstrap = await reloaded.initialize()
    expect(bootstrap.document.pens[0]?.name).toBe('第一版')
  })

  it('rotates the previous version and a daily snapshot', async () => {
    const { dir, repository } = await makeRepository()
    await repository.initialize()
    await repository.save(documentNamed('第一版'))
    await repository.save(documentNamed('第二版'))
    expect(await penName(join(dir, 'ranch.json'))).toBe('第二版')
    expect(await penName(join(dir, 'ranch.json.bak'))).toBe('第一版')
    const snapshots = (await readdir(join(dir, 'backups'))).filter((name) =>
      /^ranch-\d{8}\.json$/.test(name),
    )
    expect(snapshots).toHaveLength(1)
    expect(await penName(join(dir, 'backups', snapshots[0]))).toBe('第一版')
  })

  it('recovers a corrupt main file from the previous version', async () => {
    const { dir, repository } = await makeRepository()
    await repository.initialize()
    await repository.save(documentNamed('第一版'))
    await repository.save(documentNamed('第二版'))
    await writeFile(join(dir, 'ranch.json'), '{broken', 'utf8')

    const reloaded = new RanchRepository(dir)
    const bootstrap = await reloaded.initialize()
    expect(bootstrap.document.pens[0]?.name).toBe('第一版')
    expect(bootstrap.warning).toContain('已从备份恢复')
    expect(await penName(join(dir, 'ranch.json'))).toBe('第一版')
    const quarantined = (await readdir(dir)).filter((name) =>
      name.startsWith('ranch.corrupt-'),
    )
    expect(quarantined).toHaveLength(1)
  })

  it('rejects an invalid document without touching the file', async () => {
    const { dir, repository } = await makeRepository()
    await repository.initialize()
    const invalid = {
      schemaVersion: 2,
      pens: 'broken',
      settings: {},
    } as unknown as RanchDocument
    await expect(repository.save(invalid)).rejects.toThrow()
    const bootstrap = await new RanchRepository(dir).initialize()
    expect(bootstrap.document.pens).toEqual([])
  })

  it('resets a v1 ranch and keeps it in the backup', async () => {
    const { dir } = await makeRepository()
    const legacy = {
      ...documentNamed('旧圈'),
      schemaVersion: 1,
    }
    await writeFile(
      join(dir, 'ranch.json'),
      JSON.stringify(legacy),
      'utf8',
    )
    const bootstrap = await new RanchRepository(dir).initialize()
    expect(bootstrap.document.pens).toEqual([])
    expect(bootstrap.warning).toContain('旧版本')
    expect(bootstrap.warning).toContain('ranch-v1-backup.json')
    expect(await penName(join(dir, 'ranch-v1-backup.json'))).toBe('旧圈')
    expect(await penName(join(dir, 'ranch.json.bak'))).toBe('旧圈')
    expect(await penName(join(dir, 'ranch.json'))).toBe('')
  })

  it('keeps the v1 file in place when no backup copy succeeds', async () => {
    const { dir } = await makeRepository()
    const legacy = {
      ...documentNamed('旧圈'),
      schemaVersion: 1,
    }
    await writeFile(
      join(dir, 'ranch.json'),
      JSON.stringify(legacy),
      'utf8',
    )
    // Both copy destinations are occupied by directories, so every copyFile
    // fails: the original file must survive the reset attempt untouched.
    await mkdir(join(dir, 'ranch-v1-backup.json'))
    await mkdir(join(dir, 'ranch.json.bak'))
    const bootstrap = await new RanchRepository(dir).initialize()
    expect(bootstrap.document.pens).toEqual([])
    expect(bootstrap.warning).toContain('备份写入失败')
    expect(await penName(join(dir, 'ranch.json'))).toBe('旧圈')
  })

  it('falls back to the .bak copy when the durable backup cannot be written', async () => {
    const { dir } = await makeRepository()
    const legacy = {
      ...documentNamed('旧圈'),
      schemaVersion: 1,
    }
    await writeFile(
      join(dir, 'ranch.json'),
      JSON.stringify(legacy),
      'utf8',
    )
    await mkdir(join(dir, 'ranch-v1-backup.json'))
    const bootstrap = await new RanchRepository(dir).initialize()
    expect(bootstrap.warning).toContain('旧版本')
    expect(await penName(join(dir, 'ranch.json.bak'))).toBe('旧圈')
    expect(await penName(join(dir, 'ranch.json'))).toBe('')
  })

  it('treats an invalid schema version as corruption, not a legacy reset', async () => {
    const { dir } = await makeRepository()
    const invalid = {
      ...documentNamed('坏档'),
      schemaVersion: 0,
    }
    await writeFile(
      join(dir, 'ranch.json'),
      JSON.stringify(invalid),
      'utf8',
    )
    const bootstrap = await new RanchRepository(dir).initialize()
    expect(bootstrap.document.pens).toEqual([])
    expect(bootstrap.warning).toContain('损坏')
    const quarantined = (await readdir(dir)).filter((name) =>
      name.startsWith('ranch.corrupt-'),
    )
    expect(quarantined).toHaveLength(1)
  })

  it('ignores v1 backups when recovering a corrupt main file', async () => {
    const { dir } = await makeRepository()
    const legacy = {
      ...documentNamed('旧圈'),
      schemaVersion: 1,
    }
    await writeFile(
      join(dir, 'ranch.json.bak'),
      JSON.stringify(legacy),
      'utf8',
    )
    await writeFile(join(dir, 'ranch.json'), '{broken', 'utf8')
    const bootstrap = await new RanchRepository(dir).initialize()
    // A v1 backup cannot be restored by this build; recovery must not claim
    // success with it, and the corrupt file stays quarantined.
    expect(bootstrap.document.pens).toEqual([])
    expect(bootstrap.warning).toContain('损坏')
    const quarantined = (await readdir(dir)).filter((name) =>
      name.startsWith('ranch.corrupt-'),
    )
    expect(quarantined).toHaveLength(1)
  })

  it('writes synchronously for shutdown paths', async () => {
    const { dir, repository } = await makeRepository()
    await repository.initialize()
    repository.saveSync(documentNamed('同步写入'))
    expect(await penName(join(dir, 'ranch.json'))).toBe('同步写入')
  })
})
