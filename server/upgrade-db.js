// Imports a JSON database file (default: database/db.json) into the SQL backend
// configured in server.conf (db_mode=sqlite, mysql or postgres).
//   node upgrade-db.js [path/to/db.json] [--target sqlite|mysql|postgres]
const fs = require('fs');
const path = require('path');
const { createAppStateStore } = require('./storage');
const { readServerConfig } = require('./modules/config');
const { resolveDatabaseSettings, DB_JSON_PATH, LEGACY_DB_JSON_PATH } = require('./modules/dbconfig');

function parseArgs(argv){
  const args = { source: '', target: '' };
  for(let i = 0; i < argv.length; i++){
    if(argv[i] === '--target') args.target = String(argv[++i] || '').toLowerCase();
    else if(!args.source) args.source = argv[i];
  }
  return args;
}

async function main(){
  const args = parseArgs(process.argv.slice(2));
  const candidates = [args.source && path.resolve(args.source), DB_JSON_PATH, LEGACY_DB_JSON_PATH].filter(Boolean);
  const sourcePath = candidates.find(p => fs.existsSync(p));
  if(!sourcePath) throw new Error(`Source JSON file not found. Looked in: ${candidates.join(', ')}`);

  const serverConfig = readServerConfig(path.join(__dirname, 'server.conf'));
  const env = args.target ? { ...process.env, DB_MODE: args.target } : process.env;
  const settings = resolveDatabaseSettings(serverConfig, env);
  if(settings.mode === 'json') throw new Error('Set db_mode=sqlite, mysql or postgres in server.conf (or pass --target) before importing.');

  const payload = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
  const store = createAppStateStore({ ...settings, logger: console });
  try{
    await store.init({ defaultData: payload });
    await store.save(payload);
    await store.flush();
  }finally{
    await store.close();
  }

  const count = key => Array.isArray(payload[key]) ? payload[key].length : 0;
  console.log(`Imported ${sourcePath} into ${settings.mode}.`);
  console.log(JSON.stringify({ users: count('users'), rooms: count('rooms'), messages: count('messages'), blogs: count('blogs'), blogComments: count('blogComments') }, null, 2));
}

main().catch(err=>{
  const refused = err && (err.code === 'ECONNREFUSED' || (Array.isArray(err.errors) && err.errors.some(e => e && e.code === 'ECONNREFUSED')));
  if(refused) console.error('Could not connect to the database server. Check that it is running and that server.conf points at it.');
  else console.error(err.message || err);
  process.exitCode = 1;
});
