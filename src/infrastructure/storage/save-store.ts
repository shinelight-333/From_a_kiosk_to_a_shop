import type { NetworkMode } from '@shared/network'
import { storeActivity } from './store-activity'
import type Dexie from 'dexie'
import { SaveError, type Delta, type SavedGame } from '@application/ports/save'
import { assign, owns, verifyOwner, type Owner, type Identity } from '../session/ownership'
import { active, createRecords, readArchive, rows, writeDelta } from './records'
import { load } from './load'

const changed = () => new SaveError('stale', 'Сохранение изменилось в другой вкладке. Загрузите его заново.')

export class SaveStore {
  constructor(readonly db: Dexie, readonly identity: Identity) {}

  private async guard(expected: Owner, revision?: number): Promise<Owner> {
    const id = await active(this.db)
    if (id !== expected.gameId) throw changed()
    const owner: Owner = await this.db.table('activeSessions').get(id)
    verifyOwner(owner, expected)
    if (revision !== undefined && (!owns(owner, this.identity) ||
      (await this.db.table('games').get(id))?.revision !== revision)) throw changed()
    return owner
  }

  inspect() {
    const db = this.db
    return db.transaction('r', db.tables, async () => {
      const id = await active(db)
      if (!id) return null
      const owner: Owner = await db.table('activeSessions').get(id)
      if (!owner || !owner.sessionId || !owner.tabId || !Number.isSafeInteger(owner.ownershipVersion)) {
        throw new SaveError('corrupt', 'Не удалось определить право записи.')
      }
      return { owner, save: await load(db, id) }
    })
  }

  archive(id: string, revision: number) {
    const db = this.db
    return db.transaction('r', db.tables, async () => {
      if (await active(db) !== id || (await db.table('games').get(id))?.revision !== revision) throw changed()
      return readArchive(db, id)
    })
  }

  replace(save: SavedGame, delta: Delta, previous: Owner | null, revision?: number) {
    const db = this.db
    return db.transaction('rw', db.tables, async () => {
      if (previous && revision !== undefined) {
        await this.guard(previous, revision)
        await db.table('games').update(previous.gameId, { status: 'finished' })
        await db.table('appMeta').put({ key: 'cleanup:' + previous.gameId, gameId: previous.gameId })
      } else if (await active(db)) throw changed()
      await createRecords(db, save, delta)
      const owner = assign(save.day.gameId, this.identity)
      await db.table('activeSessions').add(owner)
      return owner
    })
  }

  commit(previous: SavedGame, owner: Owner, delta: Delta) {
    const db = this.db
    const savedAt = new Date().toISOString()
    return db.transaction('rw', db.tables, async () => {
      await this.guard(owner, previous.day.revision)
      await writeDelta(db, delta, savedAt, previous)
      const results = delta.morning ? [] : [...(previous.results ?? [])]
      for (const entry of delta.entries) if ('visit' in entry) results.push(entry.visit)
      const network = delta.day.second && delta.day.day >= delta.day.second.activationDay
      const saved = { ...previous, ...(delta.adaptationStates ? { adaptationStates: delta.adaptationStates } : {}),
        ...(network ? { activity: storeActivity(delta.entries, delta.morning ? undefined : previous.activity) } : {}),
        plan: delta.morning?.plan ?? previous.plan, random: delta.morning?.random ?? previous.random,
        day: delta.day, closed: delta.closed, nextVisit: delta.nextVisit, results, savedAt }
      if (delta.simulation && delta.simulation.status !== 'returned') saved.simulation = delta.simulation
      else delete saved.simulation
      return saved
    })
  }

  async rememberView(owner: Owner, revision: number, viewMode: NetworkMode) {
    const db = this.db
    await db.transaction('rw', ['appMeta', 'activeSessions', 'games', 'viewStates'], async () => {
      await this.guard(owner, revision)
      await db.table('viewStates').put({ gameId: owner.gameId, viewMode })
    })
  }

  async manual(owner: Owner, revision: number, gameTimeMs: number, periodic = false) {
    const db = this.db
    const savedAt = new Date().toISOString()
    await db.transaction('rw', ['appMeta', 'games', 'activeSessions'], async () => {
      await this.guard(owner, revision)
      await db.table('games').update(owner.gameId, { savedAt, gameTimeMs,
        checkpointReason: periodic ? 'periodic' : 'manual' })
    })
    return savedAt
  }

  // Две вкладки могут одновременно прочитать одну версию. Получит управление
  // только та, которая первой подтвердила эту версию внутри транзакции.
  request(owner: Owner, abandoned: boolean) {
    const db = this.db
    return db.transaction('rw', ['appMeta', 'games', 'activeSessions'], async () => {
      const actual = await this.guard(owner)
      if (abandoned && actual.lastActivityAt === owner.lastActivityAt) {
        await db.table('activeSessions').put(assign(owner.gameId, this.identity, actual))
      } else if (!actual.request || owns(actual.request, this.identity)) {
        await db.table('activeSessions').put({ ...actual, request: this.identity })
      } else throw changed()
    })
  }

  pulse(owner: Owner, revision: number, gameTimeMs: number) {
    const db = this.db
    return db.transaction('rw', ['appMeta', 'games', 'activeSessions'], async () => {
      const actual = await this.guard(owner, revision)
      if (actual.request) {
        await db.table('games').update(owner.gameId, { checkpointReason: 'session_transferred',
          savedAt: new Date().toISOString(), gameTimeMs, isPaused: true })
        await db.table('activeSessions').put(assign(owner.gameId, actual.request, actual))
        return true
      }
      await db.table('activeSessions').update(owner.gameId, { lastActivityAt: Date.now() })
      return false
    })
  }

  async cleanup() {
    const db = this.db
    const jobs = await db.table('appMeta').where('key').startsWith('cleanup:').toArray()
    for (const { key, gameId } of jobs) {
      if (typeof gameId !== 'string' || key !== 'cleanup:' + gameId) continue
      for (const table of db.tables) {
        if (table.name === 'appMeta') continue
        let more = true
        while (more) {
          more = await db.transaction('rw', db.tables, async () => {
            if (await active(db) === gameId) throw changed()
            if (!table.schema.primKey.compound) {
              await table.delete(gameId)
              return false
            }
            const keys = await rows(db, table.name, gameId).limit(100).primaryKeys()
            await table.bulkDelete(keys)
            return keys.length === 100
          })
        }
      }
      await db.table('appMeta').delete(key)
    }
  }
}
