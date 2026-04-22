const fs = require('fs');
const path = require('path');
const { createAppStateStore } = require('../storage');

const SERVER_DIR = path.join(__dirname, '..');
const DB_PATH = path.join(SERVER_DIR, 'db.json');
const SERVER_CONF_PATH = path.join(SERVER_DIR, 'server.conf');

function readServerConfig(){
  try{
    if(!fs.existsSync(SERVER_CONF_PATH)) return {};
    const raw = fs.readFileSync(SERVER_CONF_PATH, 'utf8');
    return raw.split(/\r?\n/).reduce((config, line)=>{
      const trimmed = line.trim();
      if(!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) return config;
      const separatorIndex = trimmed.indexOf('=');
      if(separatorIndex === -1) return config;
      const key = trimmed.slice(0, separatorIndex).trim();
      const value = trimmed.slice(separatorIndex + 1).trim();
      if(key) config[key] = value;
      return config;
    }, {});
  }catch(err){
    console.warn('Failed to read server.conf', err);
    return {};
  }
}

async function main(){
  const serverConfig = readServerConfig();
  const mode = process.env.DB_MODE || serverConfig.db_mode || 'json';
  const databaseUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL || serverConfig.database_url || serverConfig.postgres_url;
  const store = createAppStateStore({ mode, databaseUrl, dbPath: DB_PATH, logger: console });

  let payload;
  try{
    payload = await store.init({ defaultData: {} });
    const users = Array.isArray(payload.users) ? payload.users : [];
    let cleanedUsers = 0;
    users.forEach(user => {
      if(!user || typeof user !== 'object') return;
      if(Object.prototype.hasOwnProperty.call(user, 'displayColor')){
        delete user.displayColor;
        cleanedUsers += 1;
      }
    });

    if(cleanedUsers === 0){
      console.log(`No displayColor fields found in ${mode} database.`);
      return;
    }

    await store.save(payload);
    await store.flush();
    console.log(`Removed displayColor from ${cleanedUsers} user record(s) in ${mode} database.`);
  } finally {
    await store.close();
  }
}

main().catch(err=>{
  console.error(err.message || err);
  process.exitCode = 1;
});