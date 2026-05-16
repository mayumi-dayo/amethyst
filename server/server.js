const express = require('express');
const bodyParser = require('body-parser');
const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const cors = require('cors');
const multer = require('multer');
const { createDatabaseService } = require('./modules/database');
const {
  getBooleanConfigValue,
  getMaxVoicechatBitrate,
  getNumberConfigValue,
  getStringConfigValue,
  loadTlsCredentials,
  parseByteSizeConfigValue,
  readServerConfig
} = require('./modules/config');
const { registerConnectionHandlers } = require('./modules/connectionhandler');
const {
  createAuthMiddleware,
  deriveTimezoneFromSource,
  getSessionTokenFromSocket,
  registerAuthRoutes,
  resolveSessionUserId,
  sanitizeUserForClient
} = require('./modules/auth');
const {
  buildUnreadSummaryPayload,
  clearTopbarUnread,
  clearUnreadForConversation,
  createMembershipSystemMessage,
  createMessageRecord,
  getDefaultNotificationChannelForRoom,
  getNotifiableRoomChannels,
  getRoomSystemNotificationChannel,
  incrementUnreadCount,
  incrementTopbarUnread,
  isDmRoomId,
  isGroupChatRoomForUser,
  normalizeRoomChannels,
  normalizeRoomNotificationChannel,
  normalizeRoomOrderInput,
  registerRoomRoutes,
  removeRoomArtifacts,
  pruneUnreadState,
  sanitizeIncomingChannels,
  sanitizeRoleColor,
  sortRoomsByOrder,
  syncRoomAdminState
} = require('./modules/rooms');
const {
  applyUnreadForMessage,
  attachMessageSocketHandlers,
  collectRecentMessages,
  registerMessageRoutes,
  resolveMessageRecipients,
  updateMessageReaction
} = require('./modules/messagehandler');
const { registerMediaRoutes } = require('./modules/mediahandler');
const { registerFriendRoutes } = require('./modules/friendhandler');
const {
  createNotificationService
} = require('./modules/notif');
const { createTelemetryService } = require('./modules/telemetry');
const { registerBlogRoutes } = require('./modules/blogs');
const { registerRoomSettingsRoutes } = require('./modules/roomsettings');
const { registerUserSettingsRoutes, repairRoomPreferenceDefaults } = require('./modules/usersettings');
const { createVoiceService } = require('./modules/voice');

const FRONTEND_DIR = path.join(__dirname, '..', 'frontend');
const ASSETS_DIR = path.join(__dirname, 'assets');
const DB_PATH = path.join(__dirname, 'db.json');
const SERVER_CONF_PATH = path.join(__dirname, 'server.conf');
const UPLOAD_DIR = path.join(__dirname, 'uploads');
const DEFAULT_HISTORY_LIMIT = 30;
const MAX_MESSAGE_LIMIT = 100;
const DEFAULT_AVATAR = '/import/defaultProfile.jpg';
const ADMIN_ROLE_NAME = 'Admin';
const SESSION_COOKIE_NAME = 'amethyst_session';
const SESSION_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

function buildHttpsRedirectLocation(req, httpsPort){
  const hostHeader = String((req && req.headers && req.headers.host) || 'localhost').trim();
  const hostWithoutPort = hostHeader.replace(/:\d+$/, '');
  const normalizedPort = Number(httpsPort);
  const targetHost = normalizedPort === 443 ? hostWithoutPort : `${hostWithoutPort}:${normalizedPort}`;
  return `https://${targetHost}${(req && req.url) || '/'}`;
}

const SERVER_CONF = readServerConfig(SERVER_CONF_PATH);
const DATABASE_URL = process.env.DATABASE_URL || process.env.POSTGRES_URL || SERVER_CONF.database_url || SERVER_CONF.postgres_url || '';
const DB_MODE = String(process.env.DB_MODE || SERVER_CONF.db_mode || (DATABASE_URL ? 'postgres' : 'json')).trim().toLowerCase() === 'postgres' ? 'postgres' : 'json';
const TLS_KEY_PATH = getStringConfigValue(process.env.TLS_KEY_PATH, process.env.HTTPS_KEY_PATH, SERVER_CONF.tls_key_path, SERVER_CONF.https_key_path);
const TLS_CERT_PATH = getStringConfigValue(process.env.TLS_CERT_PATH, process.env.HTTPS_CERT_PATH, SERVER_CONF.tls_cert_path, SERVER_CONF.https_cert_path);
const TLS_CA_PATH = getStringConfigValue(process.env.TLS_CA_PATH, process.env.HTTPS_CA_PATH, SERVER_CONF.tls_ca_path, SERVER_CONF.https_ca_path);
const TLS_ENABLED_OVERRIDE = getBooleanConfigValue(process.env.TLS_ENABLED, process.env.HTTPS_ENABLED, SERVER_CONF.tls_enabled, SERVER_CONF.https_enabled);
const TLS_ENABLED = TLS_ENABLED_OVERRIDE !== null ? TLS_ENABLED_OVERRIDE : !!(TLS_KEY_PATH && TLS_CERT_PATH);
const PORT = getNumberConfigValue(process.env.HTTPS_PORT, SERVER_CONF.https_port, process.env.PORT, SERVER_CONF.port, 42069);
const HTTP_REDIRECT_PORT = getNumberConfigValue(process.env.HTTP_REDIRECT_PORT, SERVER_CONF.http_redirect_port);
const TLS_REDIRECT_HTTP = TLS_ENABLED && !!HTTP_REDIRECT_PORT && (getBooleanConfigValue(process.env.TLS_REDIRECT_HTTP, process.env.HTTPS_REDIRECT_HTTP, SERVER_CONF.tls_redirect_http, SERVER_CONF.https_redirect_http) ?? false);
const VOICE_SERVER_CA_PATH = getStringConfigValue(process.env.VOICE_SERVER_CA_PATH, SERVER_CONF.voice_server_ca_path, TLS_CA_PATH);
const VOICE_SERVER_REJECT_UNAUTHORIZED = getBooleanConfigValue(process.env.VOICE_SERVER_REJECT_UNAUTHORIZED, SERVER_CONF.voice_server_reject_unauthorized);
const VOICE_SERVER_URL = getStringConfigValue(process.env.VOICE_SERVER_URL, SERVER_CONF.voice_server_url, TLS_ENABLED ? 'wss://localhost:7000' : 'ws://localhost:7000');
const VOICE_SERVER_SECRET = process.env.VOICE_SERVER_SECRET || SERVER_CONF.voice_server_secret || 'matcha-voice-secret';
const VOICE_TOKEN_TTL_MS = getNumberConfigValue(process.env.VOICE_TOKEN_TTL_MS, SERVER_CONF.voice_token_ttl_ms, 60 * 1000);
const VOICE_BRIDGE_RETRY_MS = getNumberConfigValue(process.env.VOICE_BRIDGE_RETRY_MS, SERVER_CONF.voice_bridge_retry_ms, 5000);
const MAX_VOICECHAT_BITRATE_KBPS = getMaxVoicechatBitrate(process.env.MAX_VOICECHAT_BITRATE, SERVER_CONF);
const CLIENT_CACHE_DATA = getBooleanConfigValue(process.env.CLIENT_CACHE_DATA, SERVER_CONF.client_cache_data) ?? true;
const DEBUG_FRONTEND = getBooleanConfigValue(process.env.DEBUG_FRONTEND, process.env.DEBUG, SERVER_CONF.debug) ?? false;
const MAX_FILE_UPLOAD_SIZE_BYTES = parseByteSizeConfigValue(process.env.MAX_FILE_UPLOAD_SIZE, SERVER_CONF.max_file_upload_size, 20 * 1024 * 1024);
const PUSH_SUBJECT = getStringConfigValue(process.env.PUSH_SUBJECT, SERVER_CONF.push_subject, 'mailto:amethyst.noreply@proton.me');
const PUSH_PUBLIC_KEY = getStringConfigValue(process.env.PUSH_PUBLIC_KEY, SERVER_CONF.push_public_key, SERVER_CONF.vapid_public_key);
const PUSH_PRIVATE_KEY = getStringConfigValue(process.env.PUSH_PRIVATE_KEY, SERVER_CONF.push_private_key, SERVER_CONF.vapid_private_key);
const FRONTEND_ENTRY_FILE = DEBUG_FRONTEND ? 'debug.html' : 'index.html';
const DEFAULT_DB = { users:[], sessions:{}, rooms:[], messages:[], blogs:[], blogComments:[], friendRequests:[], roomInvites:[], roomPrefs:[], unreadState:{}, uploads:[], pushSubscriptions:[], pushVapidKeys:null };
const {
  closeDatabase,
  initializeDatabase,
  readDB,
  writeDB
} = createDatabaseService({
  mode: DB_MODE,
  databaseUrl: DATABASE_URL,
  dbPath: DB_PATH,
  logger: console,
  defaultData: DEFAULT_DB,
  normalizeDatabase
});

function normalizeDatabase(db){
  if(!db || typeof db !== 'object') return { updated: false };
  let updated = false;
  if(!Array.isArray(db.uploads)){
    db.uploads = [];
    updated = true;
  }

  const channelMaps = new Map();
  if(Array.isArray(db.rooms)){
    db.rooms.forEach(room => {
      if(!room || typeof room !== 'object') return;
      if(!room.roleColors || typeof room.roleColors !== 'object'){ room.roleColors = {}; updated = true; }
      const hadAdminRole = Array.isArray(room.roles) && room.roles.includes(ADMIN_ROLE_NAME);
      const info = normalizeRoomChannels(room);
      syncRoomAdminState(room, ADMIN_ROLE_NAME);
      if(info.updated || !hadAdminRole) updated = true;
      channelMaps.set(room.id, info);
    });
  }
  if(Array.isArray(db.messages)){
    db.messages.forEach(msg => {
      if(!msg || !msg.roomId) return;
      if(msg.channel === 'dm' || !msg.channel) return;
      const info = channelMaps.get(msg.roomId);
      if(!info) return;
      const current = String(msg.channel);
      if(info.byId.has(current)) return;
      const byNameRecord = info.byName.get(current.toLowerCase()) || info.byName.get(current);
      let targetId = byNameRecord ? byNameRecord.channel : null;
      if(!targetId) targetId = info.firstChannel || null;
      if(targetId && targetId !== current){
        msg.channel = targetId;
        updated = true;
      }
    });
  }
  return { updated };
}
const app = express();
app.use(bodyParser.json({limit:'5mb'}));
app.use(cors());
app.use(express.static(FRONTEND_DIR, { index: false }));
app.use('/assets', express.static(ASSETS_DIR));
app.use('/import', express.static(path.join(ASSETS_DIR, 'import')));
app.use('/i18n', express.static(path.join(ASSETS_DIR, 'i18n')));
app.get('/app.conf', (req, res)=>{
  let raw = '';
  try{
    raw = fs.readFileSync(path.join(ASSETS_DIR, 'app.conf'), 'utf8');
  }catch(e){
    raw = '';
  }
  const trimmed = raw.replace(/\s+$/, '');
  const suffix = `${trimmed ? '\n' : ''}client_cache_data=${CLIENT_CACHE_DATA ? 'true' : 'false'}\nmax_voicechat_bitrate=${MAX_VOICECHAT_BITRATE_KBPS}\n`;
  res.type('text/plain');
  res.set('Cache-Control', 'no-store');
  res.send(`${trimmed}${suffix}`);
});
app.get('/amethyst-daemon.js', (req, res)=>{
  res.sendFile(path.join(ASSETS_DIR, 'amethyst-daemon.js'));
});
app.get('/manifest.webmanifest', (req, res)=>{
  res.sendFile(path.join(ASSETS_DIR, 'manifest.webmanifest'));
});
// serve user uploads directory (created if missing)
try{ if(!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true }); }catch(e){}
app.use('/uploads', express.static(UPLOAD_DIR));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_UPLOAD_SIZE_BYTES },
  fileFilter: function(req, file, cb){
    // Accept all types; validation of size/type can be added later if needed
    cb(null, true);
  }
});

// create app server and attach socket.io
const tlsServerOptions = TLS_ENABLED ? loadTlsCredentials({
  baseDir: __dirname,
  keyPath: TLS_KEY_PATH,
  certPath: TLS_CERT_PATH,
  caPath: TLS_CA_PATH,
  label: 'HTTPS server'
}) : null;
const server = tlsServerOptions ? https.createServer(tlsServerOptions, app) : http.createServer(app);
const redirectServer = TLS_REDIRECT_HTTP ? http.createServer((req, res)=>{
  res.writeHead(308, { Location: buildHttpsRedirectLocation(req, PORT) });
  res.end();
}) : null;
const { Server } = require('socket.io');
const io = new Server(server, { cors: { origin: '*' } });

const telemetryService = createTelemetryService({
  io,
  readDB,
  writeDB,
  isDmRoomId,
  deriveTimezoneFromSource,
  buildUnreadSummaryPayload,
  clearUnreadForConversation
});

const {
  attachTelemetrySocketHandlers,
  broadcastPresence,
  getPresenceInterval,
  getSocketClientKind,
  getUserSocketIds,
  registerAuthenticatedSocket,
  setPresenceInterval,
  socketClientKinds,
  userHasActiveFocus,
  userSockets
} = telemetryService;

function getUserById(db, userId){
  if(!db || !Array.isArray(db.users)) return null;
  return db.users.find(u=>u && u.uuid === userId) || null;
}

const notificationService = createNotificationService({
  readDB,
  writeDB,
  io,
  userSockets,
  socketClientKinds,
  defaultAvatar: DEFAULT_AVATAR,
  pushSubject: PUSH_SUBJECT,
  pushPublicKey: PUSH_PUBLIC_KEY,
  pushPrivateKey: PUSH_PRIVATE_KEY,
  getUserById,
  resolveMessageRecipients
});

const {
  emitBlogCommentNotification,
  emitBlogPostNotifications,
  emitFriendRequestNotification,
  emitRoomInviteNotification,
  notifyUsersOfMessage,
  registerNotificationRoutes
} = notificationService;

function emitUnreadSummaryToUser(userId, dbSnapshot){
  if(!userId) return;
  const sockets = getUserSocketIds(userId, { includeNotificationDaemons: false });
  if(!sockets.length) return;
  const dbSource = dbSnapshot || readDB();
  const payload = buildUnreadSummaryPayload(dbSource, userId);
  sockets.forEach(socketId=>{
    try{ io.to(socketId).emit('unread:summary', payload); }catch(e){ /* ignore socket emit errors */ }
  });
}

function emitUnreadSummaryToUsers(userIds, dbSnapshot){
  if(!Array.isArray(userIds) || !userIds.length) return;
  const unique = Array.from(new Set(userIds.filter(Boolean)));
  unique.forEach(uid=> emitUnreadSummaryToUser(uid, dbSnapshot));
}

function emitProfileRefreshEvent(targetUuid, payload){
  if(!targetUuid || !io) return;
  const sockets = getUserSocketIds(targetUuid);
  if(!sockets.length) return;
  sockets.forEach(socketId=>{
    try{ io.to(socketId).emit('profile:refresh', payload); }catch(e){ /* ignore */ }
  });
}

function notifyContactsProfileUpdated(user, dbSnapshot){
  if(!user || !user.uuid) return;
  const db = dbSnapshot || readDB();
  const watcherUuids = new Set();
  const friends = Array.isArray(user.friends) ? user.friends : [];
  friends.forEach(uuid=>{ if(uuid && uuid !== user.uuid) watcherUuids.add(uuid); });
  (db.rooms||[]).forEach(room=>{
    if(!room || !Array.isArray(room.members)) return;
    if(room.members.includes(user.uuid)){
      room.members.forEach(member=>{ if(member && member !== user.uuid) watcherUuids.add(member); });
    }
  });
  watcherUuids.forEach(uuid=> emitProfileRefreshEvent(uuid, { uuid: user.uuid }));
}

registerConnectionHandlers(io, {
  readDB,
  writeDB,
  sessionCookieName: SESSION_COOKIE_NAME,
  defaultHistoryLimit: DEFAULT_HISTORY_LIMIT,
  getSessionTokenFromSocket,
  resolveSessionUserId,
  getSocketClientKind,
  registerAuthenticatedSocket,
  collectRecentMessages,
  buildUnreadSummaryPayload,
  emitUnreadSummaryToUser,
  attachTelemetrySocketHandlers,
  attachMessageSocketHandlers,
  broadcastPresence,
  isDmRoomId,
  createMessageRecord,
  updateMessageReaction,
  emitUnreadSummaryToUsers,
  notifyUsersOfMessage,
  incrementUnreadCount,
  userHasActiveFocus
});
// initial presence snapshot after server start (once sockets connect this will update again)
broadcastPresence();

const authMiddleware = createAuthMiddleware({
  readDB,
  sessionCookieName: SESSION_COOKIE_NAME,
  broadcastPresence,
  getPresenceInterval,
  setPresenceInterval
});

const voiceService = createVoiceService({
  baseDir: __dirname,
  readDB,
  io,
  authMiddleware,
  voiceServerUrl: VOICE_SERVER_URL,
  voiceServerSecret: VOICE_SERVER_SECRET,
  voiceTokenTtlMs: VOICE_TOKEN_TTL_MS,
  voiceBridgeRetryMs: VOICE_BRIDGE_RETRY_MS,
  voiceServerCaPath: VOICE_SERVER_CA_PATH,
  voiceServerRejectUnauthorized: VOICE_SERVER_REJECT_UNAUTHORIZED
});

const {
  closeVoiceService,
  connectVoiceBridge,
  emitCurrentVoiceParticipantsToSocket,
  registerVoiceRoutes
} = voiceService;

registerAuthRoutes(app, {
  authMiddleware,
  readDB,
  writeDB,
  sessionCookieName: SESSION_COOKIE_NAME,
  sessionCookieMaxAgeSeconds: SESSION_COOKIE_MAX_AGE_SECONDS,
  defaultHistoryLimit: DEFAULT_HISTORY_LIMIT,
  collectRecentMessages,
  buildUnreadSummaryPayload
});

registerNotificationRoutes(app, { authMiddleware });
registerVoiceRoutes(app);

// Users
app.get('/api/users/:uuid', authMiddleware, (req,res)=>{
  const db = readDB();
  const user = db.users.find(u=>u.uuid===req.params.uuid);
  if(!user) return res.status(404).json({ error:'not found' });
  res.json({ user: sanitizeUserForClient(user) });
});

registerRoomRoutes(app, {
  authMiddleware,
  readDB,
  writeDB,
  adminRoleName: ADMIN_ROLE_NAME,
  io,
  applyUnreadForMessage,
  emitUnreadSummaryToUsers
});

registerMessageRoutes(app, {
  authMiddleware,
  readDB,
  writeDB,
  io,
  isDmRoomId,
  createMessageRecord,
  updateMessageReaction,
  collectRecentMessages,
  defaultHistoryLimit: DEFAULT_HISTORY_LIMIT,
  maxMessageLimit: MAX_MESSAGE_LIMIT,
  emitUnreadSummaryToUsers,
  notifyUsersOfMessage,
  incrementUnreadCount,
  userHasActiveFocus,
  emitCurrentVoiceParticipantsToSocket
});

registerBlogRoutes(app, {
  authMiddleware,
  readDB,
  writeDB,
  clearTopbarUnread,
  emitBlogPostNotifications,
  emitBlogCommentNotification,
  emitUnreadSummaryToUsers,
  incrementTopbarUnread
});

registerMediaRoutes(app, {
  authMiddleware,
  readDB,
  writeDB,
  upload,
  uploadDir: UPLOAD_DIR
});

registerFriendRoutes(app, {
  authMiddleware,
  readDB,
  writeDB,
  io,
  createMembershipSystemMessage,
  applyUnreadForMessage,
  emitUnreadSummaryToUsers,
  emitFriendRequestNotification,
  emitRoomInviteNotification
});

registerUserSettingsRoutes(app, {
  authMiddleware,
  readDB,
  writeDB,
  deriveTimezoneFromSource,
  sanitizeUserForClient,
  broadcastPresence,
  notifyContactsProfileUpdated,
  sortRoomsByOrder,
  normalizeRoomOrderInput,
  isDmRoomId,
  normalizeRoomNotificationChannel
});

registerRoomSettingsRoutes(app, {
  authMiddleware,
  readDB,
  writeDB,
  adminRoleName: ADMIN_ROLE_NAME,
  io,
  isGroupChatRoomForUser,
  sanitizeIncomingChannels,
  pruneUnreadState,
  normalizeRoomNotificationChannel,
  sanitizeRoleColor,
  createMembershipSystemMessage,
  syncRoomAdminState,
  applyUnreadForMessage,
  emitUnreadSummaryToUsers
});

// fallback to serve the configured web entry HTML
app.get('*', (req,res)=>{
  res.sendFile(path.join(FRONTEND_DIR, FRONTEND_ENTRY_FILE));
});

async function startServer(){
  await initializeDatabase();
  repairRoomPreferenceDefaults(readDB, writeDB);
  connectVoiceBridge();
  server.listen(PORT, ()=>{
    console.log(tlsServerOptions ? 'HTTPS server listening on' : 'HTTP server listening on', PORT);
    console.log('Database mode:', DB_MODE);
  });
  if(redirectServer){
    redirectServer.listen(HTTP_REDIRECT_PORT, ()=>{
      console.log('HTTP redirect listening on', HTTP_REDIRECT_PORT);
    });
  }
}

function closeNodeServer(instance){
  if(!instance || typeof instance.close !== 'function') return Promise.resolve();
  return new Promise(resolve=>{
    try{
      instance.close(()=> resolve());
    }catch(err){
      resolve();
    }
  });
}

function forceCloseNodeServerConnections(instance){
  if(!instance) return;
  try{
    if(typeof instance.closeIdleConnections === 'function') instance.closeIdleConnections();
  }catch(err){
  }
  try{
    if(typeof instance.closeAllConnections === 'function') instance.closeAllConnections();
  }catch(err){
  }
}

let isShuttingDown = false;

async function shutdownServer(signal){
  if(isShuttingDown) return;
  isShuttingDown = true;
  try{
    await new Promise(resolve=>{
      try{
        io.close(()=> resolve());
      }catch(err){
        resolve();
      }
    });
    forceCloseNodeServerConnections(redirectServer);
    forceCloseNodeServerConnections(server);
    await closeNodeServer(redirectServer);
    await closeNodeServer(server);
    closeVoiceService();
    await closeDatabase();
  }catch(err){
    console.error('Failed to close database store cleanly', err);
  }
  if(signal) process.exit(0);
}

process.on('SIGINT', ()=>{ shutdownServer('SIGINT'); });
process.on('SIGTERM', ()=>{ shutdownServer('SIGTERM'); });

startServer().catch(err=>{
  console.error('Failed to start server', err);
  process.exit(1);
});
