const fs = require('fs');
const https = require('https');
const path = require('path');
const WebSocket = require('ws');
const { v4: uuidv4 } = require('uuid');

const PORT = Number(process.env.VOICE_SERVER_PORT) || 7000;
const SECRET = process.env.VOICE_SERVER_SECRET || 'matcha-voice-secret';
const TOKEN_TTL_MS = Number(process.env.VOICE_TOKEN_TTL_MS) || 60 * 1000;
const HEARTBEAT_INTERVAL_MS = 10000;

function getStringConfigValue(...values){
  for(const value of values){
    if(value === undefined || value === null) continue;
    const normalized = String(value).trim();
    if(normalized) return normalized;
  }
  return '';
}

function getBooleanConfigValue(...values){
  for(const value of values){
    if(value === undefined || value === null || value === '') continue;
    if(typeof value === 'boolean') return value;
    const normalized = String(value).trim().toLowerCase();
    if(['1', 'true', 'yes', 'on'].includes(normalized)) return true;
    if(['0', 'false', 'no', 'off'].includes(normalized)) return false;
  }
  return null;
}

function resolveConfigPath(filePath){
  const normalized = getStringConfigValue(filePath);
  if(!normalized) return '';
  return path.isAbsolute(normalized) ? normalized : path.join(__dirname, normalized);
}

function loadTlsCredentials({ keyPath, certPath, caPath, label }){
  const resolvedKeyPath = resolveConfigPath(keyPath);
  const resolvedCertPath = resolveConfigPath(certPath);
  if(!resolvedKeyPath || !resolvedCertPath){
    throw new Error(`${label} requires both key and cert paths.`);
  }
  const options = {
    key: fs.readFileSync(resolvedKeyPath),
    cert: fs.readFileSync(resolvedCertPath)
  };
  const resolvedCaPath = resolveConfigPath(caPath);
  if(resolvedCaPath){
    options.ca = fs.readFileSync(resolvedCaPath);
  }
  return options;
}

const TLS_KEY_PATH = getStringConfigValue(process.env.VOICE_SERVER_TLS_KEY_PATH, process.env.TLS_KEY_PATH, process.env.HTTPS_KEY_PATH);
const TLS_CERT_PATH = getStringConfigValue(process.env.VOICE_SERVER_TLS_CERT_PATH, process.env.TLS_CERT_PATH, process.env.HTTPS_CERT_PATH);
const TLS_CA_PATH = getStringConfigValue(process.env.VOICE_SERVER_TLS_CA_PATH, process.env.TLS_CA_PATH, process.env.HTTPS_CA_PATH);
const TLS_ENABLED_OVERRIDE = getBooleanConfigValue(process.env.VOICE_SERVER_TLS_ENABLED, process.env.VOICE_SERVER_HTTPS_ENABLED, process.env.TLS_ENABLED, process.env.HTTPS_ENABLED);
const TLS_ENABLED = TLS_ENABLED_OVERRIDE !== null ? TLS_ENABLED_OVERRIDE : !!(TLS_KEY_PATH && TLS_CERT_PATH);
const tlsServerOptions = TLS_ENABLED ? loadTlsCredentials({
  keyPath: TLS_KEY_PATH,
  certPath: TLS_CERT_PATH,
  caPath: TLS_CA_PATH,
  label: 'Voice HTTPS server'
}) : null;
const httpServer = tlsServerOptions ? https.createServer(tlsServerOptions) : null;
const server = new WebSocket.Server(tlsServerOptions ? { server: httpServer } : { port: PORT });
const tokenStore = new Map(); // token -> { userId, displayName, expiresAt }
const channelMembers = new Map(); // channelKey -> Set<ws>
const mainSockets = new Set();

function log(...args){
  console.log('[voice]', ...args);
}

function safeSend(ws, payload){
  if(!ws || ws.readyState !== WebSocket.OPEN) return;
  try{
    ws.send(typeof payload === 'string' ? payload : JSON.stringify(payload));
  }catch(e){
    log('send failed', e.message);
  }
}

function channelKey(roomId, channelId){
  return `${roomId || ''}::${channelId || ''}`;
}

function splitChannelKey(key){
  const idx = key.indexOf('::');
  if(idx === -1) return [key, ''];
  return [key.slice(0, idx), key.slice(idx + 2)];
}

function cleanupToken(token){
  const entry = tokenStore.get(token);
  if(entry && entry.expiresAt < Date.now()){
    tokenStore.delete(token);
  }
}

function purgeExpiredTokens(){
  const now = Date.now();
  tokenStore.forEach((entry, token)=>{
    if(entry.expiresAt < now) tokenStore.delete(token);
  });
}

function buildParticipantsPayload(key){
  const [roomId, channelId] = splitChannelKey(key);
  const members = channelMembers.get(key);
  const participants = Array.from(members || [])
    .filter(ws=> ws.authenticated)
    .map(ws=> ({ userId: ws.userId, displayName: ws.displayName || ws.userId, muted: !!ws.muted }));
  return { type: 'participants', roomId, channelId, participants };
}

function broadcastParticipants(key){
  if(!key) return;
  const members = channelMembers.get(key);
  const payload = buildParticipantsPayload(key);
  if(members && members.size){
    const serialized = JSON.stringify(payload);
    members.forEach(ws=> safeSend(ws, serialized));
  }
  mainSockets.forEach(ws=> safeSend(ws, payload));
}

function leaveCurrentChannel(ws){
  if(!ws.currentChannelKey) return;
  const key = ws.currentChannelKey;
  const members = channelMembers.get(key);
  if(members){
    members.delete(ws);
    if(!members.size) channelMembers.delete(key);
    broadcastParticipants(key);
  }
  ws.currentChannelKey = null;
}

function handleAudioChunk(ws, msg){
  if(!ws.currentChannelKey) return;
  if(typeof msg.chunk !== 'string' || !msg.chunk.length) return;
  const members = channelMembers.get(ws.currentChannelKey);
  if(!members || !members.size) return;
  const [roomId, channelId] = splitChannelKey(ws.currentChannelKey);
  const payload = JSON.stringify({
    type: 'audio-chunk',
    roomId,
    channelId,
    userId: ws.userId,
    displayName: ws.displayName || ws.userId,
    chunk: msg.chunk,
    mimeType: msg.mimeType || 'audio/webm;codecs=opus'
  });
  members.forEach(peer=>{
    if(peer === ws || peer.readyState !== WebSocket.OPEN) return;
    safeSend(peer, payload);
  });
}

function registerTokenFromMain(message){
  if(!message || typeof message.token !== 'string') return;
  const expiresAt = Number(message.expiresAt) || (Date.now() + TOKEN_TTL_MS);
  tokenStore.set(message.token, {
    userId: message.userId,
    displayName: message.displayName || message.userId,
    expiresAt
  });
}

server.on('connection', (ws, req)=>{
  ws.isAlive = true;
  ws.id = uuidv4();
  ws.muted = false;

  ws.on('pong', ()=>{ ws.isAlive = true; });

  ws.on('message', data => {
    let msg;
    try{
      msg = JSON.parse(data);
    }catch(e){
      log('invalid message json');
      return;
    }
    if(!msg || typeof msg !== 'object') return;

    if(msg.type === 'hello' && msg.role === 'main'){
      if(msg.secret !== SECRET){
        safeSend(ws, { type: 'error', error: 'unauthorized' });
        try{ ws.close(4403, 'unauthorized'); }catch(e){}
        return;
      }
      ws.role = 'main';
      mainSockets.add(ws);
      safeSend(ws, { type: 'hello-ack', serverTime: Date.now() });
      // replay active tokens to new bridge
      tokenStore.forEach((entry, token)=>{
        safeSend(ws, { type: 'register-token', token, userId: entry.userId, displayName: entry.displayName, expiresAt: entry.expiresAt });
      });
      channelMembers.forEach((_, key)=>{
        safeSend(ws, buildParticipantsPayload(key));
      });
      return;
    }

    if(msg.type === 'register-token' && ws.role === 'main'){
      registerTokenFromMain(msg);
      return;
    }

    if(msg.type === 'authenticate'){
      const entry = msg.token ? tokenStore.get(msg.token) : null;
      if(!entry || entry.expiresAt < Date.now()){
        log('authentication failed for token', msg.token);
        safeSend(ws, { type: 'error', error: 'invalid_token' });
        try{ ws.close(4403, 'invalid token'); }catch(e){}
        return;
      }
      ws.authenticated = true;
      ws.userId = entry.userId;
      ws.displayName = entry.displayName || entry.userId;
      safeSend(ws, { type: 'auth-ok', userId: ws.userId, displayName: ws.displayName });
      return;
    }

    if(!ws.authenticated){
      safeSend(ws, { type: 'error', error: 'not_authenticated' });
      return;
    }

    switch(msg.type){
      case 'join-voice':{
        const roomId = typeof msg.roomId === 'string' ? msg.roomId.trim() : '';
        const channelId = typeof msg.channelId === 'string' ? msg.channelId.trim() : '';
        if(!roomId || !channelId) return;
        leaveCurrentChannel(ws);
        const key = channelKey(roomId, channelId);
        if(!channelMembers.has(key)) channelMembers.set(key, new Set());
        channelMembers.get(key).add(ws);
        ws.currentChannelKey = key;
        safeSend(ws, { type: 'join-ack', roomId, channelId });
        log(`uuid ${ws.userId} joined ${roomId}:${channelId}`);
        broadcastParticipants(key);
        break;
      }
      case 'leave-voice':{
        const prevKey = ws.currentChannelKey;
        leaveCurrentChannel(ws);
        if(prevKey) broadcastParticipants(prevKey);
        safeSend(ws, { type: 'leave-ack' });
        break;
      }
      case 'set-mute':{
        const muted = !!msg.muted;
        if(ws.muted === muted) break;
        ws.muted = muted;
        if(ws.currentChannelKey) broadcastParticipants(ws.currentChannelKey);
        break;
      }
      case 'audio-chunk':{
        handleAudioChunk(ws, msg);
        break;
      }
      default:
        safeSend(ws, { type: 'error', error: 'unknown_type' });
    }
  });

  ws.on('close', ()=>{
    if(ws.role === 'main'){ mainSockets.delete(ws); }
    leaveCurrentChannel(ws);
  });

  ws.on('error', (err)=>{
    log('socket error', err.message);
  });
});

setInterval(()=>{
  server.clients.forEach(ws => {
    if(!ws.isAlive){
      try{ ws.terminate(); }catch(e){}
      return;
    }
    ws.isAlive = false;
    try{ ws.ping(); }catch(e){ /* ignore */ }
  });
  purgeExpiredTokens();
}, HEARTBEAT_INTERVAL_MS);

if(httpServer){
  httpServer.listen(PORT, ()=>{
    log(`Voice server listening on wss://localhost:${PORT}`);
  });
}else{
  log(`Voice server listening on ws://localhost:${PORT}`);
}
