const { createAppStateStore } = require('../storage');

function createDatabaseService(deps){
	const {
		mode,
		databaseUrl,
		mysqlConfig,
		sqlitePath,
		dbPath,
		legacyDbPath,
		logger,
		defaultData,
		normalizeDatabase
	} = deps;
	const dbStore = createAppStateStore({ mode, databaseUrl, mysqlConfig, sqlitePath, dbPath, legacyDbPath, logger: logger || console });
	let db = null;

	function writeDB(nextDb){
		db = nextDb;
		dbStore.save(nextDb).catch(err=> console.error('Failed to persist database state', err));
	}

	function readDB(){
		if(!db) throw new Error('Database not initialized');
		const result = normalizeDatabase(db);
		if(result.updated){
			try{ writeDB(db); }catch(err){}
		}
		return db;
	}

	async function initializeDatabase(){
		db = await dbStore.init({ defaultData });
		const result = normalizeDatabase(db);
		if(result.updated){
			await dbStore.save(db);
		}
	}

	async function closeDatabase(){
		await dbStore.close();
	}

	return {
		closeDatabase,
		initializeDatabase,
		readDB,
		writeDB
	};
}

module.exports = {
	createDatabaseService
};
