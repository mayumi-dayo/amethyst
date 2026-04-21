const fs = require('fs');
const { Pool } = require('pg');

const APP_STATE_ROW_ID = 1;

function cloneDefaultData(defaultData){
  return JSON.parse(JSON.stringify(defaultData));
}

function createAppStateStore({ mode, databaseUrl, dbPath, logger = console }){
  const effectiveMode = mode === 'postgres' ? 'postgres' : 'json';
  let pool = null;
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

  return {
    mode: effectiveMode,
    async init({ defaultData }){
      if(effectiveMode === 'postgres'){
        if(!databaseUrl){
          throw new Error('PostgreSQL mode requires DATABASE_URL or postgres_url in server.conf');
        }
        pool = new Pool({ connectionString: databaseUrl });
        await ensurePostgresSchema();
        return readPostgresState(defaultData);
      }
      try{
        return JSON.parse(fs.readFileSync(dbPath, 'utf8'));
      }catch(err){
        const fallback = cloneDefaultData(defaultData);
        fs.writeFileSync(dbPath, JSON.stringify(fallback, null, 2), 'utf8');
        return fallback;
      }
    },
    save(data){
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
      await persistQueue;
    },
    async close(){
      await persistQueue.catch(()=>{});
      if(pool){
        await pool.end();
        pool = null;
      }
    }
  };
}

module.exports = {
  APP_STATE_ROW_ID,
  createAppStateStore
};