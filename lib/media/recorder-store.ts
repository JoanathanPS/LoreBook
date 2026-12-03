"use client";

/**
 * IndexedDB backing for the lecture recorder. Every 5 seconds of audio is
 * written as it arrives, so a crash, reload or discarded sleeping tab loses
 * at most a few seconds; the recording can be saved on the next visit.
 */

export interface RecordingPart {
  index: number;
  /** Seconds into the recording where this part starts. */
  offset: number;
  /** Seconds recorded in this part so far. */
  duration: number;
  uploaded: boolean;
}

export interface RecordingSession {
  id: string;
  courseId: string;
  title: string;
  mime: string;
  createdAt: number;
  parts: RecordingPart[];
}

const DB = "lorebook-recorder";
const SESSIONS = "sessions";
const CHUNKS = "chunks";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SESSIONS)) db.createObjectStore(SESSIONS, { keyPath: "id" });
      if (!db.objectStoreNames.contains(CHUNKS)) db.createObjectStore(CHUNKS, { autoIncrement: true }).createIndex("part", ["session", "part"]);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function saveSession(session: RecordingSession): Promise<void> {
  const db = await open();
  const tx = db.transaction(SESSIONS, "readwrite");
  tx.objectStore(SESSIONS).put(session);
  await done(tx);
}

export async function appendChunk(session: string, part: number, blob: Blob): Promise<void> {
  const db = await open();
  const tx = db.transaction(CHUNKS, "readwrite");
  tx.objectStore(CHUNKS).add({ session, part, blob });
  await done(tx);
}

export async function partBlob(session: string, part: number, mime: string): Promise<Blob> {
  const db = await open();
  const tx = db.transaction(CHUNKS, "readonly");
  const req = tx.objectStore(CHUNKS).index("part").getAll([session, part]);
  const rows = await new Promise<Array<{ blob: Blob }>>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result as Array<{ blob: Blob }>);
    req.onerror = () => reject(req.error);
  });
  return new Blob(rows.map((r) => r.blob), { type: mime });
}

export async function listSessions(): Promise<RecordingSession[]> {
  const db = await open();
  const tx = db.transaction(SESSIONS, "readonly");
  const req = tx.objectStore(SESSIONS).getAll();
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result as RecordingSession[]);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteSession(id: string): Promise<void> {
  const db = await open();
  const tx = db.transaction([SESSIONS, CHUNKS], "readwrite");
  tx.objectStore(SESSIONS).delete(id);
  const index = tx.objectStore(CHUNKS).index("part");
  const range = IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);
  const cursorReq = index.openKeyCursor(range);
  cursorReq.onsuccess = () => {
    const cursor = cursorReq.result;
    if (!cursor) return;
    tx.objectStore(CHUNKS).delete(cursor.primaryKey);
    cursor.continue();
  };
  await done(tx);
}
