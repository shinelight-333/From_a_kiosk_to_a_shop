import { SaveError } from '@application/ports/save'

export interface Identity {
  tabId: string
  sessionId: string
}

export interface Owner extends Identity {
  gameId: string
  ownershipVersion: number
  lastActivityAt: number
  request?: Identity
}

export function assign(gameId: string, who: Identity, previous?: Owner): Owner {
  return { gameId, tabId: who.tabId, sessionId: who.sessionId, lastActivityAt: Date.now(),
    ownershipVersion: (previous?.ownershipVersion ?? 0) + 1 }
}

export function owns(owner: Identity, who: Identity) {
  return owner.tabId === who.tabId && owner.sessionId === who.sessionId
}

export function verifyOwner(owner: Owner | undefined, expected: Owner) {
  if (!owner || owner.gameId !== expected.gameId || !owns(owner, expected) ||
    owner.ownershipVersion !== expected.ownershipVersion) {
    throw new SaveError('stale', 'Управление перешло в другую вкладку. Загрузите последнее сохранение.')
  }
}

// Блокировка живёт столько же, сколько Worker. Права записи проверяет IndexedDB.
export async function registerSession(sessionId: string) {
  if (!navigator.locks) return
  await new Promise<void>((resolve, reject) => {
    void navigator.locks.request('kiosk:' + sessionId, () => {
      resolve()
      return new Promise<void>(() => {})
    }).catch(reject)
  })
}

export async function alive(owner: Owner) {
  if (!navigator.locks) return Date.now() - owner.lastActivityAt < 15_000
  return navigator.locks.request('kiosk:' + owner.sessionId, { ifAvailable: true }, lock => !lock)
}
