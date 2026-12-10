// A count of observed changes to the issues store, so a reader can tell that
// nothing changed since its last scan without statting every file. Writes in
// this process count synchronously; writes from other processes count when the
// store watcher sees them.

let changes = 0;
let watchedDir: string | undefined;

export function noteStoreChange(): void {
  changes++;
}

export function storeChangeCount(): number {
  return changes;
}

/**
 * The directory whose changes are all being counted, or undefined while no
 * watcher covers the store (not started, still scanning, or failed). Changes
 * made while it was unwatched were never counted, so any change of watch counts too.
 */
export function setWatchedStoreDir(dir: string | undefined): void {
  watchedDir = dir;
  noteStoreChange();
}

export function watchedStoreDir(): string | undefined {
  return watchedDir;
}
