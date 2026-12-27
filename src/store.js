// Autosave in the browser's own database (IndexedDB). Nothing leaves the computer.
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

export const saveDraft = project => run("readwrite", store => store.put(project, "last"))
export const loadDraft = () => run("readonly", store => store.get("last"))
