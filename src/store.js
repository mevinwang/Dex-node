import { DatabaseSync } from 'node:sqlite'
export function openStore(path, network) {
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS blocks(
      network TEXT, height INTEGER, hash TEXT, time INTEGER, PRIMARY KEY(network,height));
    CREATE TABLE IF NOT EXISTS events(
      network TEXT,height INTEGER,tx TEXT,idx TEXT,protocol TEXT,type TEXT,pool TEXT,payload TEXT,
      PRIMARY KEY(network,height,tx,idx));
    CREATE INDEX IF NOT EXISTS pool_history ON events(network,pool,height);
    CREATE TABLE IF NOT EXISTS cursor(network TEXT PRIMARY KEY,height INTEGER,hash TEXT);
  `)
  const insert = db.prepare('INSERT INTO events VALUES(?,?,?,?,?,?,?,?)')
  const remove = db.prepare('DELETE FROM events WHERE network=? AND height=?')
  const block = db.prepare('INSERT OR REPLACE INTO blocks VALUES(?,?,?,?)')
  const cursor = db.prepare('INSERT OR REPLACE INTO cursor VALUES(?,?,?)')
  const last = db.prepare('SELECT * FROM cursor WHERE network=?')
  const previous = db.prepare(`SELECT payload FROM events
    WHERE network=? AND pool=? AND height<? AND protocol='UniswapV4' AND type='Initialize'
    ORDER BY height DESC LIMIT 1`)
  return {
    initialization(pool, height) {
      const row = previous.get(network, pool, height)
      return row && JSON.parse(row.payload)
    },
    last: () => last.get(network),
    save(b) {
      db.exec('BEGIN IMMEDIATE')
      try {
        remove.run(network, b.height)
        for (const r of b.rows) {
          if (!r.tx || r.index == null || !/^\d+(\.\d+)?$/.test(r.index)) throw Error('无效的事件标识')
          insert.run(network, b.height, r.tx, String(r.index), r.protocol ?? null,
            r.type, r.pool ?? null, JSON.stringify(r))
        }
        block.run(network, b.height, b.hash, b.time)
        cursor.run(network, b.height, b.hash)
        db.exec('COMMIT')
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
    },
    close: () => db.close(),
  }
}
