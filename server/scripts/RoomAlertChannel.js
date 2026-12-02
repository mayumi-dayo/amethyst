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
		const rooms = Array.isArray(payload.rooms) ? payload.rooms : [];
		const roomPrefs = Array.isArray(payload.roomPrefs) ? payload.roomPrefs : [];
		let migratedRooms = 0;
		let migratedRoomPrefs = 0;

		rooms.forEach(room=>{
			if(!room || typeof room !== 'object') return;
			if(!Object.prototype.hasOwnProperty.call(room, 'notificationChannel')) return;
			room.roomAlertChannel = room.notificationChannel || '';
			delete room.notificationChannel;
			migratedRooms += 1;
		});

		roomPrefs.forEach(pref=>{
			if(!pref || typeof pref !== 'object') return;
			if(!Object.prototype.hasOwnProperty.call(pref, 'notificationChannel')) return;
			pref.roomAlertChannel = pref.notificationChannel || '';
			delete pref.notificationChannel;
			migratedRoomPrefs += 1;
		});

		if(migratedRooms === 0 && migratedRoomPrefs === 0){
			console.log(`No notificationChannel fields found in ${mode} database.`);
			return;
		}

		await store.save(payload);
		await store.flush();
		console.log(`Migrated ${migratedRooms} room record(s) and ${migratedRoomPrefs} room preference record(s) to roomAlertChannel in ${mode} database.`);
	} finally {
		await store.close();
	}
}

main().catch(err=>{
	console.error(err.message || err);
	process.exitCode = 1;
});
