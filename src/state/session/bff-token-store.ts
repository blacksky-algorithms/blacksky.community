import {MMKV} from 'react-native-mmkv'

export interface BffTokenStore {
  get(did: string): Promise<string | null>
  set(did: string, token: string): Promise<void>
  delete(did: string): Promise<void>
  clear(): Promise<void>
}

export function createMemoryBffTokenStore(): BffTokenStore {
  const tokens = new Map<string, string>()
  return {
    get(did) {
      return Promise.resolve(tokens.get(did) ?? null)
    },
    set(did, token) {
      tokens.set(did, token)
      return Promise.resolve()
    },
    delete(did) {
      tokens.delete(did)
      return Promise.resolve()
    },
    clear() {
      tokens.clear()
      return Promise.resolve()
    },
  }
}

const MMKV_ID = 'blacksky-bff-sessions'
const TOKEN_KEY_PREFIX = 'token:'

let mmkvInstance: MMKV | undefined
let nativeStoreInstance: BffTokenStore | undefined

// Lazily instantiated so importing this module under Jest or Web never touches
// the native MMKV module unless a native BFF store method is actually invoked.
function getMmkv(): MMKV {
  return (mmkvInstance ??= new MMKV({id: MMKV_ID}))
}

function keyForDid(did: string): string {
  return `${TOKEN_KEY_PREFIX}${did}`
}

export function getNativeBffTokenStore(): BffTokenStore {
  return (nativeStoreInstance ??= {
    get(did) {
      return Promise.resolve(getMmkv().getString(keyForDid(did)) ?? null)
    },
    set(did, token) {
      getMmkv().set(keyForDid(did), token)
      return Promise.resolve()
    },
    delete(did) {
      getMmkv().delete(keyForDid(did))
      return Promise.resolve()
    },
    clear() {
      getMmkv().clearAll()
      return Promise.resolve()
    },
  })
}
