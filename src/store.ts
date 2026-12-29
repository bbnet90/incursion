import type { Card, Made, Project } from "./types.ts"

// Designs are kept in the browser's own database (IndexedDB). Nothing leaves the computer.
// Keys: "design:ID" the whole design, "card:ID" its small picture for the list, "current" the open one, "ai" the AI designs.
function database(): Promise<IDBDatabase> {
    return new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("tasarim-atolyesi", 1)
        request.onupgradeneeded = () => request.result.createObjectStore("designs")
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
    })
}

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await database()
    try {
        return await new Promise<T>((resolve, reject) => {
            // "strict": really on the disk before it counts as saved, also when the battery dies a second later
            const transaction = db.transaction("designs", mode, mode === "readwrite" ? { durability: "strict" } : {})
            const request = action(transaction.objectStore("designs"))
            transaction.oncomplete = () => resolve(request.result)
            transaction.onerror = transaction.onabort = () => reject(transaction.error)
        })
    } finally {
        db.close()
    }
}

// One after another, so an older save never lands on top of a newer one.
let queue: Promise<unknown> = Promise.resolve()
const inTurn = <T>(action: () => Promise<T>): Promise<T> => (queue = queue.catch(() => {}).then(action)) as Promise<T>

// Opening a design does not write it again, only which one is open.
export const setCurrent = (id: string): Promise<IDBValidKey> => inTurn(() => run("readwrite", store => store.put(id, "current")))

// Resolves when everything asked for so far is on the disk, fails when the last one is not.
export const allSaved = (): Promise<unknown> => queue

// The design may still be waiting for a picture: it keeps its place in the queue meanwhile.
// card: { id, title, width, height, time, picture }
export const saveDesign = (card: Card | Promise<Card>, project: Promise<Project>): Promise<IDBValidKey> => inTurn(async () => { const [meta, ready] = await Promise.all([card, project]); return run("readwrite", store => {
    store.put(ready, "design:" + meta.id)
    store.put(meta, "card:" + meta.id)
    store.delete("last") // the only design of older versions: it has its own place now
    return store.put(meta.id, "current")
}) })
export const deleteDesign = (id: string): Promise<void> => inTurn(() => run("readwrite", store => { store.delete("card:" + id); return store.delete("design:" + id) }))
export const loadDesign = (id: string): Promise<Project | undefined> => inTurn(() => run<Project | undefined>("readonly", store => store.get("design:" + id)))
export const listDesigns = async (): Promise<Card[]> => (await inTurn(() => run<Card[]>("readonly", store => store.getAll(IDBKeyRange.bound("card:", "card:\uffff"))))).sort((a, b) => b.time - a.time)

// The design that was open last, also one from an older version (that one has no id yet).
export async function lastDesign(): Promise<{ id: string | null; project: Project | undefined }> {
    const id = await run<string | undefined>("readonly", store => store.get("current"))
    const project = id && await loadDesign(id)
    return project ? { id, project } as { id: string; project: Project } : { id: null, project: await run<Project | undefined>("readonly", store => store.get("last")) }
}

// Designs made with AI, newest first
export const saveMade = (list: Made[]): Promise<IDBValidKey> => run("readwrite", store => store.put(list, "ai"))
export const loadMade = (): Promise<Made[] | undefined> => run<Made[] | undefined>("readonly", store => store.get("ai"))

// User-added fonts stored under "font:NAME" as raw ArrayBuffers.
export const saveFont = (name: string, data: ArrayBuffer): Promise<IDBValidKey> =>
    inTurn(() => run("readwrite", store => store.put(data, "font:" + name)))
export const deleteFont = (name: string): Promise<void> =>
    inTurn(() => run("readwrite", store => store.delete("font:" + name)))
export async function listFonts(): Promise<{ name: string; data: ArrayBuffer }[]> {
    const db = await database()
    try {
        return await new Promise<{ name: string; data: ArrayBuffer }[]>((resolve, reject) => {
            const transaction = db.transaction("designs", "readonly")
            const request = transaction.objectStore("designs").openCursor(IDBKeyRange.bound("font:", "font:\uffff"))
            const out: { name: string; data: ArrayBuffer }[] = []
            request.onsuccess = () => {
                const cursor = request.result
                if (!cursor) return
                if (typeof cursor.key === "string" && cursor.value instanceof ArrayBuffer) {
                    out.push({ name: cursor.key.slice(5), data: cursor.value })
                }
                cursor.continue()
            }
            transaction.oncomplete = () => resolve(out)
            transaction.onerror = transaction.onabort = () => reject(transaction.error)
        })
    } finally {
        db.close()
    }
}
