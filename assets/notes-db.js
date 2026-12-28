/* Хранилище заметок в IndexedDB (без сети). API на промисах:
   open(), getAll(), get(id), put(note), putMany(notes), remove(id), isAvailable(). */
(function (root) {
  "use strict";
  const DB_NAME = "andrewrush-notes";
  const DB_VERSION = 1;
  const STORE = "notes";
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!root.indexedDB) { reject(new Error("IndexedDB недоступен")); return; }
      let req;
      try { req = root.indexedDB.open(DB_NAME, DB_VERSION); }
      catch (e) { reject(e); return; }
      req.onupgradeneeded = function () {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: "id" });
          store.createIndex("updated", "updated", { unique: false });
        }
      };
      req.onsuccess = function () {
        const db = req.result;
        db.onversionchange = function () { try { db.close(); } catch (e) {} dbPromise = null; };
        resolve(db);
      };
      req.onerror = function () { reject(req.error || new Error("Не удалось открыть базу заметок")); };
      req.onblocked = function () { reject(new Error("База заметок занята другой вкладкой")); };
    });
    dbPromise.catch(function () { dbPromise = null; });
    return dbPromise;
  }

  function getAll() {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(STORE, "readonly");
        const req = tx.objectStore(STORE).getAll();
        req.onsuccess = function () { resolve(req.result || []); };
        req.onerror = function () { reject(req.error); };
      });
    });
  }

  function get(id) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(STORE, "readonly");
        const req = tx.objectStore(STORE).get(id);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { reject(req.error); };
      });
    });
  }

  function put(note) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).put(note);
        tx.oncomplete = function () { resolve(note); };
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () { reject(tx.error || new Error("Запись отменена")); };
      });
    });
  }

  function putMany(notes) {
    if (!notes || !notes.length) return Promise.resolve(0);
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(STORE, "readwrite");
        const store = tx.objectStore(STORE);
        for (const n of notes) store.put(n);
        tx.oncomplete = function () { resolve(notes.length); };
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () { reject(tx.error || new Error("Запись отменена")); };
      });
    });
  }

  function remove(id) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).delete(id);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () { reject(tx.error || new Error("Удаление отменено")); };
      });
    });
  }

  function isAvailable() {
    try { return !!root.indexedDB; } catch (e) { return false; }
  }

  root.NotesDB = {
    open: open, getAll: getAll, get: get, put: put, putMany: putMany, remove: remove, isAvailable: isAvailable
  };
})(typeof window !== "undefined" ? window : this);
