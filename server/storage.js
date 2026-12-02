const fs = require('fs');
const path = require('path');

const APP_STATE_ROW_ID = 1;

function cloneDefaultData(defaultData){
  return JSON.parse(JSON.stringify(defaultData));
}

function createAppStateStore({ mode, databaseUrl, mysqlConfig, sqlitePath, dbPath, legacyDbPath, logger = console }){
  const effectiveMode = ['postgres', 'mysql', 'sqlite'].includes(mode) ? mode : 'json';
  let pool = null;
  let sqlite = null;
  let sqliteWrite = null;
  let sqlitePending = null;
  let sqliteTimer = null;
  let mysqlPool = null;
  let persistQueue = Promise.resolve();

  async function ensurePostgresSchema(){
    await pool.query(`
      CREATE TABLE IF NOT EXISTS app_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
  }

  async function readPostgresState(defaultData){
    const result = await pool.query('SELECT payload FROM app_state WHERE id = $1', [APP_STATE_ROW_ID]);
    if(result.rows.length){
      return result.rows[0].payload;
    }
    const initialData = cloneDefaultData(defaultData);
    await pool.query(
      `INSERT INTO app_state (id, payload, updated_at) VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
      [APP_STATE_ROW_ID, JSON.stringify(initialData)]
    );
    return initialData;
  }

  async function writePostgresState(data){
    await pool.query(
      `INSERT INTO app_state (id, payload, updated_at) VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
      [APP_STATE_ROW_ID, JSON.stringify(data)]
    );
  }

  async function initMysql(defaultData){
    if(!mysqlConfig) throw new Error('MySQL mode requires mysql_* settings in server.conf (or MYSQL_* env vars)');
    const mysql = require('mysql2/promise');
    const { database, ...connection } = mysqlConfig;
    // Best effort: create the schema if the account is allowed to. Ignored otherwise.
    try{
      const bootstrap = await mysql.createConnection(connection);
      await bootstrap.query(`CREATE DATABASE IF NOT EXISTS \`${String(database).replace(/`/g, '')}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      await bootstrap.end();
    }catch(err){
      logger.warn('Could not auto-create MySQL database (continuing):', err.message);
    }
    mysqlPool = mysql.createPool({ ...connection, database, waitForConnections: true, connectionLimit: 4, charset: 'utf8mb4' });
    await mysqlPool.query(`
      CREATE TABLE IF NOT EXISTS app_state (
        id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
        payload LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    try{
      const [[row]] = await mysqlPool.query('SELECT @@max_allowed_packet AS packet');
      if(row && Number(row.packet) < 64 * 1024 * 1024){
        logger.warn(`MySQL max_allowed_packet is ${row.packet} bytes; saves fail once the app state exceeds it. Consider raising it (e.g. max_allowed_packet=256M).`);
      }
    }catch(err){}
    const [rows] = await mysqlPool.query('SELECT payload FROM app_state WHERE id = ?', [APP_STATE_ROW_ID]);
    if(rows.length) return JSON.parse(rows[0].payload);
    const initialData = cloneDefaultData(defaultData);
    await writeMysqlState(initialData);
    return initialData;
  }

  async function writeMysqlState(data){
    await mysqlPool.query(
      'INSERT INTO app_state (id, payload) VALUES (?, ?) ON DUPLICATE KEY UPDATE payload = VALUES(payload)',
      [APP_STATE_ROW_ID, JSON.stringify(data)]
    );
  }

  function initSqlite(defaultData){
    if(!sqlitePath) throw new Error('SQLite mode requires a database path');
    let Database;
    try{ Database = require('better-sqlite3'); }
    catch(err){ throw new Error('SQLite mode requires the "better-sqlite3" package. Run "npm install" in the server folder.'); }
    fs.mkdirSync(path.dirname(sqlitePath), { recursive: true });
    sqlite = new Database(sqlitePath);
    sqlite.pragma('journal_mode = WAL');
    sqlite.pragma('synchronous = NORMAL');
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS app_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      )
    `);
    sqliteWrite = sqlite.prepare(
      `INSERT INTO app_state (id, payload, updated_at) VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
       ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`
    );
    const row = sqlite.prepare('SELECT payload FROM app_state WHERE id = ?').get(APP_STATE_ROW_ID);
    if(row) return JSON.parse(row.payload);
    const initialData = cloneDefaultData(defaultData);
    sqliteWrite.run(APP_STATE_ROW_ID, JSON.stringify(initialData));
    return initialData;
  }

  // Coalesces bursts of saves into a single serialize+write per tick; the newest state always wins.
  function flushSqlite(){
    clearTimeout(sqliteTimer);
    sqliteTimer = null;
    if(!sqlitePending || !sqlite) return;
    const data = sqlitePending;
    sqlitePending = null;
    sqliteWrite.run(APP_STATE_ROW_ID, JSON.stringify(data));
  }

  function initJson(defaultData){
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    // One-time migration from the old server/db.json location.
    if(!fs.existsSync(dbPath) && legacyDbPath && fs.existsSync(legacyDbPath)){
      fs.copyFileSync(legacyDbPath, dbPath);
      logger.log(`Copied ${legacyDbPath} -> ${dbPath} (the old file was left in place; delete it once you are happy).`);
    }
    try{
      return JSON.parse(fs.readFileSync(dbPath, 'utf8'));
    }catch(err){
      const fallback = cloneDefaultData(defaultData);
      fs.writeFileSync(dbPath, JSON.stringify(fallback, null, 2), 'utf8');
      return fallback;
    }
  }

  return {
    mode: effectiveMode,
    async init({ defaultData }){
      if(effectiveMode === 'mysql') return initMysql(defaultData);
      if(effectiveMode === 'sqlite') return initSqlite(defaultData);
      if(effectiveMode === 'postgres'){
        if(!databaseUrl){
          throw new Error('PostgreSQL mode requires DATABASE_URL or postgres_url in server.conf');
        }
        const { Pool } = require('pg');
        pool = new Pool({ connectionString: databaseUrl });
        await ensurePostgresSchema();
        return readPostgresState(defaultData);
      }
      return initJson(defaultData);
    },
    save(data){
      if(effectiveMode === 'sqlite'){
        sqlitePending = data;
        if(!sqliteTimer) sqliteTimer = setTimeout(()=>{
          try{ flushSqlite(); }catch(err){ logger.error('Failed to persist SQLite app state', err); }
        }, 0);
        return Promise.resolve();
      }
      if(effectiveMode === 'mysql'){
        persistQueue = persistQueue
          .catch(()=>{})
          .then(()=> writeMysqlState(data));
        persistQueue.catch(err=> logger.error('Failed to persist MySQL app state', err));
        return persistQueue;
      }
      if(effectiveMode === 'postgres'){
        persistQueue = persistQueue
          .catch(()=>{})
          .then(()=> writePostgresState(data));
        persistQueue.catch(err=> logger.error('Failed to persist PostgreSQL app state', err));
        return persistQueue;
      }
      fs.writeFileSync(dbPath, JSON.stringify(data, null, 2), 'utf8');
      return Promise.resolve();
    },
    async flush(){
      flushSqlite();
      await persistQueue;
    },
    async close(){
      await persistQueue.catch(()=>{});
      if(sqlite){
        try{ flushSqlite(); }finally{ sqlite.close(); sqlite = null; }
      }
      if(pool){
        await pool.end();
        pool = null;
      }
      if(mysqlPool){
        await mysqlPool.end();
        mysqlPool = null;
      }
    }
  };
}

module.exports = {
  APP_STATE_ROW_ID,
  createAppStateStore
};