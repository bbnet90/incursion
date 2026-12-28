// Designs are kept in the browser's own database (IndexedDB). Nothing leaves the computer.
// Keys: "design:ID" the whole design, "card:ID" its small picture for the list, "current" the open one, "ai" the AI designs.
function database() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open("tasarim-atolyesi", 1)
        request.onupgradeneeded = () => request.result.createObjectStore("designs")
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
    })
}

async function run(mode, action) {
    const db = await database()
    try {
        return await new Promise((resolve, reject) => {
            const transaction = db.transaction("designs", mode)
            const request = action(transaction.objectStore("designs"))
            transaction.oncomplete = () => resolve(request.result)
            transaction.onerror = transaction.onabort = () => reject(transaction.error)
        })
    } finally {
        db.close()
    }
}

// One after another, so an older save never lands on top of a newer one.
let queue = Promise.resolve()
const inTurn = action => (queue = queue.catch(() => {}).then(action))

// card: { id, title, width, height, time, picture }
export const saveDesign = (card, project) => inTurn(() => run("readwrite", store => {
    store.put(project, "design:" + card.id)
    store.put(card, "card:" + card.id)
    store.delete("last") // the only design of older versions: it has its own place now
    return store.put(card.id, "current")
}))
export const deleteDesign = id => inTurn(() => run("readwrite", store => { store.delete("card:" + id); return store.delete("design:" + id) }))
export const loadDesign = id => inTurn(() => run("readonly", store => store.get("design:" + id)))
export const listDesigns = async () => (await inTurn(() => run("readonly", store => store.getAll(IDBKeyRange.bound("card:", "card:\uffff"))))).sort((a, b) => b.time - a.time)

// The design that was open last, also one from an older version (that one has no id yet).
export async function lastDesign() {
    const id = await run("readonly", store => store.get("current"))
    const project = id && await loadDesign(id)
    return project ? { id, project } : { id: null, project: await run("readonly", store => store.get("last")) }
}

// Designs made with AI, newest first
export const saveMade = list => run("readwrite", store => store.put(list, "ai"))
export const loadMade = () => run("readonly", store => store.get("ai"))
