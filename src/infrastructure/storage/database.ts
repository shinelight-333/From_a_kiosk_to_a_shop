import Dexie from 'dexie'
import { upgradeToV2, upgradeToV3, type VerifyMigration } from './migrate'

// Схема 08.4. Будущие механики заполняют свои таблицы по мере подключения.
export const schema = {
  appMeta: 'key',
  games: 'id, savedAt, status',
  stores: '[gameId+id], [gameId+status]',
  storeDayStates: '[gameId+storeId+day]',
  viewStates: 'gameId',
  activeSessions: 'gameId',
  randomStates: '[gameId+streamId]',
  simulations: '[gameId+id], [gameId+status]',
  stockPositions: '[gameId+storeId+productId], [gameId+productId]',
  supplierOffers: '[gameId+day+supplierId+productId], [gameId+day+productId]',
  purchaseCarts: '[gameId+storeId]',
  supplies: '[gameId+id], [gameId+storeId+day], [gameId+supplierId+day], [gameId+purchaseGroupId], [gameId+commandId]',
  customerVisits: '[gameId+id], [gameId+storeId+day+arrivalTimeMs], [gameId+day], [gameId+outcome+day]',
  receipts: '[gameId+id], [gameId+storeId+day], [gameId+day], &[gameId+visitId], &[gameId+operationId]',
  commands: '[gameId+id], &[gameId+systemKey]',
  operations: '[gameId+sequence], &[gameId+id], [gameId+day+sequence], [gameId+storeId+day+sequence], [gameId+type+day+sequence], [gameId+source+day+sequence], [gameId+commandId], [gameId+groupId]',
  gameEvents: '[gameId+id], [gameId+day+eventSequence], [gameId+storeId+day+eventSequence], [gameId+type+day+eventSequence]',
  operationProducts: '[gameId+productId+sequence], [gameId+productId+day+sequence], [gameId+storeId+productId+day+sequence]',
  transfers: '[gameId+id], [gameId+day], [gameId+fromStoreId+day], [gameId+toStoreId+day]',
  dailySettlements: '[gameId+storeId+day], [gameId+day]',
  achievements: '[gameId+achievementCode]',
  expansions: '[gameId+id], [gameId+type], &pendingGameId',
  recoveries: '[gameId+id], [gameId+startDay], &activeGameId',
  recoveryBatches: '[gameId+id], [gameId+recoveryId], &activeGameId',
  automationRules: '[gameId+id], &[gameId+storeId+productId]',
  ruleEvaluations: '[gameId+id], [gameId+ruleId+day], [gameId+storeId+day], [gameId+triggerEventId]',
  adaptationStates: '[gameId+storeId+productId]',
  demandObservations: '[gameId+storeId+productId+day], [gameId+day], [gameId+storeId+day]',
}

export function database(verify: VerifyMigration) {
  const db = new Dexie('KioskToRetailNetworkDB', { autoOpen: false })
  db.version(1).stores(schema)
  db.version(2).stores(schema).upgrade(upgradeToV2)
  db.version(3).stores(schema).upgrade(async tx => {
    await upgradeToV3(tx, verify)
  })
  db.on('versionchange', () => db.close())
  return db
}
