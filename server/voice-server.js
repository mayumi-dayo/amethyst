const WebSocket = require('ws');
const { v4: uuidv4 } = require('uuid');

const PORT = Number(process.env.VOICE_SERVER_PORT) || 7000;
const SECRET = process.env.VOICE_SERVER_SECRET || 'matcha-voice-secret';
const TOKEN_TTL_MS = Number(process.env.VOICE_TOKEN_TTL_MS) || 60 * 1000;
const HEARTBEAT_INTERVAL_MS = 10000;

const server = new WebSocket.Server({ port: PORT });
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

function broadcastParticipants(key){
  const members = channelMembers.get(key);
  if(!members || !members.size) return;
  const [roomId, channelId] = splitChannelKey(key);
  const participants = Array.from(members)
    .filter(ws=> ws.authenticated)
    .map(ws=> ({ userId: ws.userId, displayName: ws.displayName || ws.userId, muted: !!ws.muted }));
  const payload = JSON.stringify({ type: 'participants', roomId, channelId, participants });
  members.forEach(ws=> safeSend(ws, payload));
}

function leaveCurrentChannel(ws){
  if(!ws.currentChannelKey) return;
  const members = channelMembers.get(ws.currentChannelKey);
  if(members){
    members.delete(ws);
    if(!members.size) channelMembers.delete(ws.currentChannelKey);
    else broadcastParticipants(ws.currentChannelKey);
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

log(`Voice server listening on ws://localhost:${PORT}`);
