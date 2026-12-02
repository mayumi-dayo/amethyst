const path = require('path');
const { createAppStateStore } = require('../storage');
const { readServerConfig } = require('../modules/config');
const { resolveDatabaseSettings } = require('../modules/dbconfig');

const SERVER_DIR = path.join(__dirname, '..');
const SERVER_CONF_PATH = path.join(SERVER_DIR, 'server.conf');

async function main(){
  const serverConfig = readServerConfig(SERVER_CONF_PATH);
  const settings = resolveDatabaseSettings(serverConfig);
  const store = createAppStateStore({ ...settings, logger: console });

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