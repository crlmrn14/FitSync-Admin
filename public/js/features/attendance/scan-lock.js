/* one scan / payment at a time in this tab (two desks are kept apart by the transactions below) */
let LOCK = Promise.resolve();
export function with_scan_lock(fn) {
  const run = LOCK.then(fn, fn);
  LOCK = run.catch(() => {});
  return run;
}
