const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { createAppStateStore } = require('./storage');

const SERVER_DIR = __dirname;
const DEFAULT_JSON_PATH = path.join(SERVER_DIR, 'db.json');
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

function formatDatabaseTarget(databaseUrl){
  try{
    const parsed = new URL(databaseUrl);
    const socketHost = parsed.searchParams.get('host');
    if(socketHost && socketHost.startsWith('/')){
      const databaseName = parsed.pathname ? parsed.pathname.replace(/^\//, '') : '';
      return `${socketHost}${databaseName ? `/${databaseName}` : ''}`;
    }
    const host = parsed.hostname || 'localhost';
    const port = parsed.port || '5432';
    const databaseName = parsed.pathname ? parsed.pathname.replace(/^\//, '') : '';
    return `${host}:${port}${databaseName ? `/${databaseName}` : ''}`;
  }catch(err){
    return databaseUrl;
  }
}

async function main(){
  const sourcePath = path.resolve(process.argv[2] || DEFAULT_JSON_PATH);
  if(!fs.existsSync(sourcePath)){
    throw new Error(`Source JSON file not found: ${sourcePath}`);
  }
  const serverConfig = readServerConfig();
  const databaseUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL || serverConfig.database_url || serverConfig.postgres_url;
  if(!databaseUrl){
    throw new Error('Set DATABASE_URL or postgres_url in server.conf before importing.');
  }

  const raw = fs.readFileSync(sourcePath, 'utf8');
  const payload = JSON.parse(raw);
  const store = createAppStateStore({ mode: 'postgres', databaseUrl, logger: console });
  try{
    await store.init({ defaultData: payload });
    await store.save(payload);
    await store.flush();
  } finally {
    await store.close();
  }

  const counts = {
    users: Array.isArray(payload.users) ? payload.users.length : 0,
    rooms: Array.isArray(payload.rooms) ? payload.rooms.length : 0,
    messages: Array.isArray(payload.messages) ? payload.messages.length : 0,
    blogs: Array.isArray(payload.blogs) ? payload.blogs.length : 0,
    blogComments: Array.isArray(payload.blogComments) ? payload.blogComments.length : 0
  };
  console.log(`Imported ${sourcePath} into PostgreSQL.`);
  console.log(JSON.stringify(counts, null, 2));
}

main().catch(err=>{
  if(err && (err.code === 'ECONNREFUSED' || (Array.isArray(err.errors) && err.errors.some(entry => entry && entry.code === 'ECONNREFUSED')))){
    const serverConfig = readServerConfig();
    const databaseUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL || serverConfig.database_url || serverConfig.postgres_url || '';
    console.error(`Could not connect to PostgreSQL at ${formatDatabaseTarget(databaseUrl)}.`);
    console.error('PostgreSQL is either not running, not installed, or the connection string points to the wrong host/port.');
    console.error('Start PostgreSQL and update server.conf with a real database_url before running this upgrader again.');
  }else{
    console.error(err.message || err);
  }
  process.exitCode = 1;
});