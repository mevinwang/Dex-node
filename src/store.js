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
  return {
    initialization(pool, height) {
      const row = db
        .prepare(
          "SELECT payload FROM events WHERE network=? AND pool=? AND height<? AND protocol='UniswapV4' AND type='Initialize' ORDER BY height DESC LIMIT 1",
        )
        .get(network, pool, height)
      return row && JSON.parse(row.payload)
    },
    last: () => db.prepare('SELECT * FROM cursor WHERE network=?').get(network),
    save(b) {
      db.exec('BEGIN IMMEDIATE')
      try {
        db.prepare('DELETE FROM events WHERE network=? AND height=?').run(network, b.height)
        for (const r of b.rows)
          insert.run(
            network,
            b.height,
            r.tx,
            String(r.index),
            r.protocol ?? null,
            r.type,
            r.pool ?? null,
            JSON.stringify(r),
          )
        db.prepare('INSERT OR REPLACE INTO blocks VALUES(?,?,?,?)').run(
          network,
          b.height,
          b.hash,
          b.time,
        )
        db.prepare('INSERT OR REPLACE INTO cursor VALUES(?,?,?)').run(network, b.height, b.hash)
        db.exec('COMMIT')
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
    },
    close: () => db.close(),
  }
}
