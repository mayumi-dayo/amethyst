const path = require('path');
const { URL } = require('url');
const { getNumberConfigValue, getStringConfigValue } = require('./config');

const SERVER_DIR = path.join(__dirname, '..');
// File-based storage (db_mode=json or db_mode=sqlite) lives here. MySQL/PostgreSQL keep their data
// inside their own server's data directory, which the app cannot relocate.
const DATABASE_DIR = path.join(SERVER_DIR, 'database');
const DEFAULT_SQLITE_FILE = 'amethyst.sqlite';
const DB_JSON_PATH = path.join(DATABASE_DIR, 'db.json');
const LEGACY_DB_JSON_PATH = path.join(SERVER_DIR, 'db.json');

function parseMysqlUrl(raw){
	const parsed = new URL(raw);
	return {
		host: parsed.hostname || 'localhost',
		port: parsed.port ? Number(parsed.port) : 3306,
		user: decodeURIComponent(parsed.username || ''),
		password: decodeURIComponent(parsed.password || ''),
		database: decodeURIComponent((parsed.pathname || '').replace(/^\//, '')),
		socketPath: parsed.searchParams.get('socket') || undefined
	};
}

function resolveMysqlConfig(serverConfig, env){
	const url = getStringConfigValue(env.MYSQL_URL, serverConfig.mysql_url);
	const fromUrl = url ? parseMysqlUrl(url) : {};
	const config = {
		host: getStringConfigValue(env.MYSQL_HOST, serverConfig.mysql_host, fromUrl.host, 'localhost'),
		port: getNumberConfigValue(env.MYSQL_PORT, serverConfig.mysql_port, fromUrl.port, 3306),
		user: getStringConfigValue(env.MYSQL_USER, serverConfig.mysql_user, fromUrl.user, 'root'),
		password: getStringConfigValue(env.MYSQL_PASSWORD, serverConfig.mysql_password, fromUrl.password),
		database: getStringConfigValue(env.MYSQL_DATABASE, serverConfig.mysql_database, fromUrl.database, 'amethyst'),
		socketPath: getStringConfigValue(env.MYSQL_SOCKET, serverConfig.mysql_socket, fromUrl.socketPath) || undefined
	};
	return config;
}

/** Single source of truth for which backend is used; shared by the server and CLI scripts. */
function resolveDatabaseSettings(serverConfig = {}, env = process.env){
	const databaseUrl = env.DATABASE_URL || env.POSTGRES_URL || serverConfig.database_url || serverConfig.postgres_url || '';
	const hasMysql = !!(env.MYSQL_URL || serverConfig.mysql_url || serverConfig.mysql_host || serverConfig.mysql_database);
	const requested = String(env.DB_MODE || serverConfig.db_mode || (databaseUrl ? 'postgres' : hasMysql ? 'mysql' : 'json')).trim().toLowerCase();
	const mode = ['postgres', 'mysql', 'sqlite'].includes(requested) ? requested : 'json';
	// Only a bare file name is honoured so the database always stays inside server/database.
	const sqliteFile = path.basename(getStringConfigValue(env.SQLITE_FILE, serverConfig.sqlite_file, DEFAULT_SQLITE_FILE)) || DEFAULT_SQLITE_FILE;
	return {
		mode,
		databaseUrl,
		mysqlConfig: mode === 'mysql' ? resolveMysqlConfig(serverConfig, env) : null,
		sqlitePath: path.join(DATABASE_DIR, sqliteFile),
		dbPath: DB_JSON_PATH,
		legacyDbPath: LEGACY_DB_JSON_PATH
	};
}

module.exports = { DATABASE_DIR, DEFAULT_SQLITE_FILE, DB_JSON_PATH, LEGACY_DB_JSON_PATH, resolveDatabaseSettings };
