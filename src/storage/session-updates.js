// Serialize the whole read-modify-write operation, not merely the writes.
// Health refreshes and reflection edits share this lock on each session.
const locks=new WeakMap();
export function updateStoredSession(storage,id,fields) {
    let sessions=locks.get(storage);if(!sessions){sessions=new Map();locks.set(storage,sessions);}
    const previous=sessions.get(id) || Promise.resolve();
    const task=previous.catch(()=>{}).then(async()=>{
        const current=await storage.getSession(id);if(!current)return null;
        const next={...current,...fields};await storage.saveSession(next);return next;
    });
    sessions.set(id,task);
    task.finally(()=>{if(sessions.get(id)===task)sessions.delete(id);}).catch(()=>{});
    return task;
}
