const express = require('express');
const bodyParser = require('body-parser');
const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const crypto = require('crypto');
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');
const bcrypt = require('bcryptjs');
const requestIp = require('request-ip');
const fetch = require('node-fetch');
const multer = require('multer');
const musicMetadata = require('music-metadata');
const WebSocket = require('ws');
const webpush = require('web-push');
const { createAppStateStore } = require('./storage');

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

function parseCookieHeader(cookieHeader){
  if(!cookieHeader || typeof cookieHeader !== 'string') return {};
  return cookieHeader.split(';').reduce((cookies, part)=>{
    const trimmed = part.trim();
    if(!trimmed) return cookies;
    const separatorIndex = trimmed.indexOf('=');
    if(separatorIndex === -1) return cookies;
    const key = trimmed.slice(0, separatorIndex).trim();
    const value = trimmed.slice(separatorIndex + 1).trim();
    if(!key) return cookies;
    try{
      cookies[key] = decodeURIComponent(value);
    }catch(err){
      cookies[key] = value;
    }
    return cookies;
  }, {});
}

function isSecureRequest(req){
  if(!req || !req.headers) return false;
  return !!req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

function createSessionCookie(token, req){
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    `Max-Age=${SESSION_COOKIE_MAX_AGE_SECONDS}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax'
  ];
  if(isSecureRequest(req)) parts.push('Secure');
  return parts.join('; ');
}

function createClearedSessionCookie(req){
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    'Path=/',
    'HttpOnly',
    'SameSite=Lax'
  ];
  if(isSecureRequest(req)) parts.push('Secure');
  return parts.join('; ');
}

function getSessionTokenFromRequest(req){
  const cookies = parseCookieHeader(req && req.headers ? req.headers.cookie : '');
  return cookies[SESSION_COOKIE_NAME] || null;
}

function getSessionTokenFromSocket(socket){
  const cookies = parseCookieHeader(socket && socket.handshake && socket.handshake.headers ? socket.handshake.headers.cookie : '');
  return cookies[SESSION_COOKIE_NAME] || null;
}

function resolveSessionUserId(dbSnapshot, token){
  if(!dbSnapshot || !dbSnapshot.sessions || !token) return null;
  const session = dbSnapshot.sessions[token];
  if(typeof session === 'string') return session;
  if(session && typeof session === 'object' && typeof session.userId === 'string') return session.userId;
  return null;
}

function sanitizeUserForClient(user){
  if(!user || typeof user !== 'object') return null;
  const safeUser = Object.assign({}, user);
  if(user.profile && typeof user.profile === 'object'){
    safeUser.profile = Object.assign({}, user.profile);
  }
  delete safeUser.password;
  delete safeUser.passwordHash;
  delete safeUser.hash;
  return safeUser;
}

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

function getNumberConfigValue(...values){
  for(const value of values){
    if(value === undefined || value === null || value === '') continue;
    const num = Number(value);
    if(Number.isFinite(num)) return num;
  }
  return null;
}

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

function parseByteSizeConfigValue(...values){
  for(const value of values){
    if(value === undefined || value === null || value === '') continue;
    if(typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.floor(value);
    const normalized = String(value).trim().toLowerCase();
    if(!normalized) continue;
    const match = normalized.match(/^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/i);
    if(!match) continue;
    const amount = Number(match[1]);
    if(!Number.isFinite(amount) || amount < 0) continue;
    const unit = (match[2] || 'b').toLowerCase();
    const multiplier = unit === 'gb'
      ? 1024 * 1024 * 1024
      : unit === 'mb'
        ? 1024 * 1024
        : unit === 'kb'
          ? 1024
          : 1;
    return Math.floor(amount * multiplier);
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

function buildHttpsRedirectLocation(req, httpsPort){
  const hostHeader = String((req && req.headers && req.headers.host) || 'localhost').trim();
  const hostWithoutPort = hostHeader.replace(/:\d+$/, '');
  const normalizedPort = Number(httpsPort);
  const targetHost = normalizedPort === 443 ? hostWithoutPort : `${hostWithoutPort}:${normalizedPort}`;
  return `https://${targetHost}${(req && req.url) || '/'}`;
}

function buildVoiceBridgeSocketOptions(url, { caPath, rejectUnauthorized } = {}){
  if(typeof url !== 'string' || !/^wss:/i.test(url)) return {};
  const options = {};
  const resolvedCaPath = resolveConfigPath(caPath);
  if(resolvedCaPath){
    options.ca = fs.readFileSync(resolvedCaPath);
  }
  if(typeof rejectUnauthorized === 'boolean'){
    options.rejectUnauthorized = rejectUnauthorized;
  }
  return options;
}

const SERVER_CONF = readServerConfig();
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
const CLIENT_CACHE_DATA = getBooleanConfigValue(process.env.CLIENT_CACHE_DATA, SERVER_CONF.client_cache_data) ?? true;
const DEBUG_FRONTEND = getBooleanConfigValue(process.env.DEBUG_FRONTEND, process.env.DEBUG, SERVER_CONF.debug) ?? false;
const MAX_FILE_UPLOAD_SIZE_BYTES = parseByteSizeConfigValue(process.env.MAX_FILE_UPLOAD_SIZE, SERVER_CONF.max_file_upload_size, 20 * 1024 * 1024);
const PUSH_SUBJECT = getStringConfigValue(process.env.PUSH_SUBJECT, SERVER_CONF.push_subject, 'mailto:noreply@amethyst.local');
const PUSH_PUBLIC_KEY = getStringConfigValue(process.env.PUSH_PUBLIC_KEY, SERVER_CONF.push_public_key, SERVER_CONF.vapid_public_key);
const PUSH_PRIVATE_KEY = getStringConfigValue(process.env.PUSH_PRIVATE_KEY, SERVER_CONF.push_private_key, SERVER_CONF.vapid_private_key);
const FRONTEND_ENTRY_FILE = DEBUG_FRONTEND ? 'debug.html' : 'index.html';
const VOICE_BRIDGE_SOCKET_OPTIONS = buildVoiceBridgeSocketOptions(VOICE_SERVER_URL, {
  caPath: VOICE_SERVER_CA_PATH,
  rejectUnauthorized: VOICE_SERVER_REJECT_UNAUTHORIZED === null ? undefined : VOICE_SERVER_REJECT_UNAUTHORIZED
});
const DEFAULT_DB = { users:[], sessions:{}, rooms:[], messages:[], blogs:[], blogComments:[], friendRequests:[], roomInvites:[], roomPrefs:[], unreadState:{}, uploads:[], pushSubscriptions:[], pushVapidKeys:null };
const dbStore = createAppStateStore({ mode: DB_MODE, databaseUrl: DATABASE_URL, dbPath: DB_PATH, logger: console });
// presence broadcast interval handle
let presenceInterval = null;
let db = null;

function extractTimezoneFields(source){
  const out = {};
  if(!source || typeof source !== 'object') return out;
  const timezoneKeys = ['clientTimezone', 'clientTimeZone', 'timezone', 'timeZone', 'tzName'];
  for(const key of timezoneKeys){
    const val = source[key];
    if(typeof val === 'string' && val.trim()){
      out.timezoneName = val.trim();
      break;
    }
  }
  const offsetKeys = ['clientOffsetMinutes', 'offsetMinutes', 'timezoneOffset', 'timezoneOffsetMinutes', 'clientTimezoneOffset', 'tzOffset'];
  for(const key of offsetKeys){
    if(Object.prototype.hasOwnProperty.call(source, key)){
      const num = Number(source[key]);
      if(Number.isFinite(num)){
        out.offsetMinutes = num;
        break;
      }
    }
  }
  const timeKeys = ['clientTimeString', 'clientLocalString', 'clientTime', 'clientLocalTime', 'timeString'];
  for(const key of timeKeys){
    const val = source[key];
    if(typeof val === 'string' && val.trim()){
      out.timeString = val.trim();
      break;
    }
  }
  return out;
}

function formatOffsetLabel(offsetMinutes){
  if(!Number.isFinite(offsetMinutes)) return null;
  // clamp to +/-14 hours as sane world range
  if(Math.abs(offsetMinutes) > 14 * 60) return null;
  const total = Math.round(offsetMinutes);
  const sign = total >= 0 ? '+' : '-';
  const abs = Math.abs(total);
  const hours = Math.floor(abs / 60);
  const minutes = abs % 60;
  return `UTC${sign}${String(hours).padStart(2,'0')}:${String(minutes).padStart(2,'0')}`;
}

function deriveTimezoneFromSource(source){
  const { timezoneName, offsetMinutes, timeString } = extractTimezoneFields(source);
  if(timezoneName) return timezoneName;
  if(Number.isFinite(offsetMinutes)){
    const label = formatOffsetLabel(offsetMinutes);
    if(label) return label;
  }
  if(timeString){
    const match = timeString.match(/GMT([+-]\d{4})/i);
    if(match){
      const raw = match[1];
      const sign = raw.startsWith('-') ? '-' : '+';
      const hours = raw.slice(1,3);
      const minutes = raw.slice(3,5);
      return `UTC${sign}${hours}:${minutes}`;
    }
  }
  return null;
}

function formatLogTimestamp(dateInput){
  const now = dateInput ? new Date(dateInput) : new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${pad(now.getHours())}:${pad(now.getMinutes())}, ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function sanitizeChannelName(name){
  if(typeof name !== 'string') return null;
  const trimmed = name.trim();
  if(!trimmed) return null;
  return trimmed.slice(0, 120);
}

function sanitizeChannelType(value){
  if(typeof value !== 'string') return 'text';
  const lowered = value.trim().toLowerCase();
  return lowered === 'voice' ? 'voice' : 'text';
}

function sanitizeRoleColor(value){
  if(typeof value !== 'string') return null;
  const trimmed = value.trim();
  if(!trimmed) return null;
  const hex = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  if(!/^[0-9a-f]{6}$/i.test(hex)) return null;
  return `#${hex.toLowerCase()}`;
}

function writeDB(nextDb){
  db = nextDb;
  dbStore.save(nextDb).catch(err=> console.error('Failed to persist database state', err));
}

function normalizeRoomChannels(room){
  if(!room || typeof room !== 'object') return { updated: false, byId: new Map(), byName: new Map(), firstChannel: null };
  const isDmRoom = typeof room.id === 'string' && room.id.includes(':');
  if(isDmRoom){
    const existing = Array.isArray(room.channels) ? room.channels : [];
    const first = existing[0];
    const alreadyNormalized = first && typeof first === 'object' && first.channel === 'dm' && first.name === 'dm' && existing.length === 1;
    let updated = !alreadyNormalized;
    if(!alreadyNormalized){ room.channels = [{ channel: 'dm', name: 'dm', type: 'text' }]; }
    const record = room.channels[0];
    if(record && record.type !== 'text'){
      record.type = 'text';
      updated = true;
    }
    const byId = new Map([['dm', record]]);
    const byName = new Map([['dm', record]]);
    return { updated, byId, byName, firstChannel: 'dm' };
  }
  const input = Array.isArray(room.channels) ? room.channels : [];
  const normalized = [];
  const byId = new Map();
  const byName = new Map();
  const nameSeen = new Set();
  let updated = false;
  input.forEach(entry => {
    if(entry === null || entry === undefined) return;
    let id = null;
    let name = null;
    if(typeof entry === 'string'){
      name = sanitizeChannelName(entry);
    }else if(typeof entry === 'object'){
      if(typeof entry.channel === 'string' && entry.channel.trim()) id = entry.channel.trim();
      else if(typeof entry.id === 'string' && entry.id.trim()) id = entry.id.trim();
      const candidateName = (typeof entry.name === 'string' && entry.name.trim()) ? entry.name.trim() :
        (typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim() : null);
      name = sanitizeChannelName(candidateName || '');
    }
    if(!name) return;
    const lowerName = name.toLowerCase();
    if(nameSeen.has(lowerName)) return;
    nameSeen.add(lowerName);
    if(!id || byId.has(id)){ id = uuidv4(); updated = true; }
    const record = { channel: id, name, type: sanitizeChannelType(entry && entry.type) };
    normalized.push(record);
    byId.set(id, record);
    if(!byName.has(lowerName)) byName.set(lowerName, record);
  });
  if(!normalized.length){
    const fallback = { channel: uuidv4(), name: 'general', type: 'text' };
    normalized.push(fallback);
    byId.set(fallback.channel, fallback);
    byName.set(fallback.name.toLowerCase(), fallback);
    updated = true;
  }
  room.channels = normalized;
  const firstChannel = normalized[0]?.channel || null;
  return { updated, byId, byName, firstChannel };
}

function ensureRoomHasAdminRole(room){
  if(!room) return;
  if(!Array.isArray(room.roles)) room.roles = [];
  if(!room.roles.includes(ADMIN_ROLE_NAME)) room.roles.unshift(ADMIN_ROLE_NAME);
}

function ensureRoomAdminAssignments(room){
  if(!room) return;
  if(!room.roleAssignments || typeof room.roleAssignments !== 'object') room.roleAssignments = {};
  if(!Array.isArray(room.admins)) room.admins = [];
  const assignments = room.roleAssignments;
  const derived = new Set();
  Object.entries(assignments).forEach(([memberId, list])=>{
    if(!memberId) return;
    if(Array.isArray(list)){
      const nextList = Array.from(new Set(list.filter(v=> typeof v === 'string')));
      assignments[memberId] = nextList;
      if(nextList.includes(ADMIN_ROLE_NAME)) derived.add(memberId);
    }else{
      assignments[memberId] = [];
    }
  });
  room.admins.forEach(memberId=>{
    if(!memberId) return;
    const normalized = typeof memberId === 'string' ? memberId.trim() : '';
    if(!normalized) return;
    derived.add(normalized);
    const current = Array.isArray(assignments[normalized]) ? Array.from(new Set(assignments[normalized])) : [];
    if(!current.includes(ADMIN_ROLE_NAME)) current.push(ADMIN_ROLE_NAME);
    assignments[normalized] = current;
  });
  room.admins = Array.from(derived);
}

function syncRoomAdminState(room){
  if(!room) return;
  ensureRoomHasAdminRole(room);
  ensureRoomAdminAssignments(room);
}

function removeRoomArtifacts(db, roomId){
  if(!db || !roomId) return;
  db.messages = Array.isArray(db.messages) ? db.messages.filter(m=>m.roomId !== roomId) : [];
  db.roomInvites = Array.isArray(db.roomInvites) ? db.roomInvites.filter(i=>i.roomId !== roomId) : [];
  db.roomPrefs = Array.isArray(db.roomPrefs) ? db.roomPrefs.filter(pref=>pref.roomId !== roomId) : [];
  db.rooms = Array.isArray(db.rooms) ? db.rooms.filter(r=>r.id !== roomId) : [];
}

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
      syncRoomAdminState(room);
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

function sanitizeIncomingChannels(input, currentChannels){
  const current = Array.isArray(currentChannels) ? currentChannels : [];
  const currentByName = new Map();
  current.forEach(ch=>{
    if(!ch || !ch.channel || !ch.name) return;
    currentByName.set(String(ch.name).toLowerCase(), ch);
  });
  const result = [];
  const namesSeen = new Set();
  const arr = Array.isArray(input) ? input : [];
  arr.forEach(entry => {
    if(entry === null || entry === undefined) return;
    let id = null;
    let name = null;
    let entryType = 'text';
    if(typeof entry === 'string'){
      name = sanitizeChannelName(entry);
    }else if(typeof entry === 'object'){
      if(typeof entry.channel === 'string' && entry.channel.trim()) id = entry.channel.trim();
      else if(typeof entry.id === 'string' && entry.id.trim()) id = entry.id.trim();
      const candidateName = (typeof entry.name === 'string' && entry.name.trim()) ? entry.name.trim()
        : (typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim() : null);
      name = sanitizeChannelName(candidateName || '');
      entryType = sanitizeChannelType(entry.type);
    }
    if(!name) return;
    const lowered = name.toLowerCase();
    if(namesSeen.has(lowered)) return;
    namesSeen.add(lowered);
    if(!id){
      const existing = currentByName.get(lowered);
      if(existing && existing.channel) id = existing.channel;
    }
    if(!id) id = uuidv4();
    result.push({ channel: id, name, type: entryType });
  });
  if(!result.length){
    if(current.length) return current.slice();
    return [{ channel: uuidv4(), name: 'general', type: 'text' }];
  }
  return result;
}

function readDB(){
  if(!db) throw new Error('Database not initialized');
  const result = normalizeDatabase(db);
  if(result.updated){
    try{ writeDB(db); }catch(e){ /* ignore write errors */ }
  }
  return db;
}

async function initializeDatabase(){
  db = await dbStore.init({ defaultData: DEFAULT_DB });
  const result = normalizeDatabase(db);
  if(result.updated){
    await dbStore.save(db);
  }
}
function sanitizeEmojiInput(raw){
  if(typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if(!trimmed) return null;
  if(trimmed.length > 10) return null;
  return trimmed;
}
function normalizeRoomOrderInput(order){
  const seen = new Set();
  const normalized = [];
  if(!Array.isArray(order)) return normalized;
  order.forEach(id => {
    if(typeof id !== 'string') return;
    const trimmed = id.trim();
    if(!trimmed) return;
    if(seen.has(trimmed)) return;
    seen.add(trimmed);
    normalized.push(trimmed);
  });
  return normalized;
}
function sortRoomsByOrder(rooms, order){
  if(!Array.isArray(rooms)) return [];
  const indexMap = new Map();
  (Array.isArray(order) ? order : []).forEach((id, idx) => {
    if(typeof id !== 'string') return;
    const trimmed = id.trim();
    if(!trimmed || indexMap.has(trimmed)) return;
    indexMap.set(trimmed, idx);
  });
  const fallbackIndex = Number.MAX_SAFE_INTEGER;
  return [...rooms].sort((a, b) => {
    const aIdx = indexMap.has(a.id) ? indexMap.get(a.id) : fallbackIndex;
    const bIdx = indexMap.has(b.id) ? indexMap.get(b.id) : fallbackIndex;
    if(aIdx === bIdx){
      const aLabel = String(a.name || a.id || '');
      const bLabel = String(b.name || b.id || '');
      return aLabel.localeCompare(bLabel);
    }
    return aIdx - bIdx;
  });
}
function updateMessageReaction(messageId, emojiRaw, userId, action='add'){
  const emoji = sanitizeEmojiInput(emojiRaw);
  if(!emoji || !messageId || !userId) return null;
  const db = readDB();
  const msg = db.messages.find(m=>m.id===messageId);
  if(!msg || msg.deleted) return null;
  if(!msg.reactions || typeof msg.reactions !== 'object') msg.reactions = {};
  const current = Array.isArray(msg.reactions[emoji]) ? msg.reactions[emoji].slice() : [];
  const hasUser = current.includes(userId);
  let changed = false;
  if(action === 'remove'){
    if(hasUser){
      const updated = current.filter(u=>u!==userId);
      if(updated.length){ msg.reactions[emoji] = updated; }
      else { delete msg.reactions[emoji]; }
      changed = true;
    }
  }else{
    if(!hasUser){
      current.push(userId);
      msg.reactions[emoji] = current;
      changed = true;
    }
  }
  if(changed){ writeDB(db); }
  const usersList = (msg.reactions && Array.isArray(msg.reactions[emoji])) ? msg.reactions[emoji] : [];
  return { changed, payload: { messageId: msg.id, emoji, users: usersList, roomId: msg.roomId } };
}
function serverDmKey(a,b){
  if(!a || !b) return '';
  const parts = [String(a), String(b)];
  return parts.sort().join(':');
}
function isDmRoomId(roomId, userId){
  if(!roomId || typeof roomId !== 'string') return false;
  if(!userId) return false;
  const parts = roomId.split(':');
  if(parts.length !== 2) return false;
  if(!parts.includes(userId)) return false;
  return serverDmKey(parts[0], parts[1]) === roomId;
}

function isGroupChatRoomForUser(room, userId){
  if(!room || !userId) return false;
  if(isDmRoomId(room.id, userId)) return false;
  const info = normalizeRoomChannels(room);
  const channels = Array.from(info.byId.values());
  if(channels.length !== 1) return false;
  const channel = channels[0] || null;
  if(!channel) return false;
  if(channel.channel !== 'dm') return false;
  if(String(channel.name || '').toLowerCase() !== 'dm') return false;
  if(String(channel.type || 'text').toLowerCase() !== 'text') return false;
  return Array.isArray(room.members) && room.members.includes(userId);
}

function getNotifiableRoomChannels(room){
  if(!room) return [];
  const info = normalizeRoomChannels(room);
  const channels = Array.from(info.byId.values());
  const textChannels = channels.filter(channel => String(channel?.type || 'text').toLowerCase() !== 'voice');
  return textChannels.length ? textChannels : channels;
}

function getDefaultNotificationChannelForRoom(roomOrRoomId, userId=null){
  if(typeof roomOrRoomId === 'string'){
    return (userId && isDmRoomId(roomOrRoomId, userId)) ? 'dm' : '';
  }
  const channels = getNotifiableRoomChannels(roomOrRoomId);
  return channels[0]?.channel || '';
}

function getRoomSystemNotificationChannel(roomOrRoomId, userId=null){
  if(roomOrRoomId && typeof roomOrRoomId === 'object'){
    const configured = normalizeRoomNotificationChannel(roomOrRoomId, roomOrRoomId.notificationChannel, userId);
    if(configured) return configured;
  }
  return getDefaultNotificationChannelForRoom(roomOrRoomId, userId);
}

function normalizeRoomNotificationChannel(roomOrRoomId, requestedChannel, userId=null){
  if(roomOrRoomId && typeof roomOrRoomId === 'object'){
    const channels = getNotifiableRoomChannels(roomOrRoomId);
    const candidate = typeof requestedChannel === 'string' ? requestedChannel.trim() : '';
    if(candidate){
      const match = channels.find(channel => channel.channel === candidate || channel.name === candidate);
      if(match) return match.channel;
    }
  }
  return getDefaultNotificationChannelForRoom(roomOrRoomId, userId);
}

function createMessageRecord({ roomId, channel, text, attachments, replyTo, author }){
  const now = Date.now();
  return {
    id: uuidv4(),
    roomId,
    channel,
    text,
    attachments,
    replyTo,
    author,
    ts: now,
    reactions: {},
    edited: false,
    editedTs: null,
    deleted: false,
    deletedBy: null,
    deletedTs: null
  };
}

function createMembershipSystemMessage(db, room, memberId, systemType){
  if(!db || !room || !memberId || !systemType) return null;
  const channel = getRoomSystemNotificationChannel(room, memberId) || 'dm';
  if(!channel) return null;
  const message = createMessageRecord({
    roomId: room.id,
    channel,
    text: '',
    attachments: [],
    replyTo: null,
    author: memberId
  });
  message.systemType = systemType;
  db.messages.push(message);
  return message;
}

function collectRecentMessages(db, roomIds, limitPerRoom = DEFAULT_HISTORY_LIMIT){
  if(!db || !Array.isArray(db.messages) || !Array.isArray(roomIds) || !roomIds.length) return [];
  const roomSet = new Set(roomIds);
  const grouped = {};
  db.messages.forEach(msg=>{
    if(msg && roomSet.has(msg.roomId)){
      if(!grouped[msg.roomId]) grouped[msg.roomId] = [];
      grouped[msg.roomId].push(msg);
    }
  });
  const out = [];
  Object.values(grouped).forEach(list=>{
    list.sort((a,b)=> (Number(a.ts||0) - Number(b.ts||0)));
    const slice = list.slice(-limitPerRoom);
    out.push(...slice);
  });
  return out;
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
  const suffix = `${trimmed ? '\n' : ''}client_cache_data=${CLIENT_CACHE_DATA ? 'true' : 'false'}\n`;
  res.type('text/plain');
  res.set('Cache-Control', 'no-store');
  res.send(`${trimmed}${suffix}`);
});
app.get('/notificationdaemon.js', (req, res)=>{
  res.sendFile(path.join(ASSETS_DIR, 'notificationdaemon.js'));
});
app.get('/sw.js', (req, res)=>{
  res.sendFile(path.join(ASSETS_DIR, 'notificationdaemon.js'));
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

function computeFileMd5(buffer){
  return crypto.createHash('md5').update(buffer).digest('hex');
}

function ensureUploadsCollection(db){
  if(Array.isArray(db.uploads)) return db.uploads;
  db.uploads = [];
  return db.uploads;
}

function findUploadRecordByMd5(db, md5){
  if(!md5) return null;
  const uploads = ensureUploadsCollection(db);
  for(const record of uploads){
    if(!record || record.md5 !== md5) continue;
    const filename = typeof record.filename === 'string' ? record.filename : '';
    const resolvedPath = filename ? path.join(UPLOAD_DIR, filename) : null;
    if(resolvedPath && fs.existsSync(resolvedPath)) return record;
  }
  return null;
}

function findUploadRecordByFilename(db, filename){
  if(!filename) return null;
  const normalizedFilename = path.basename(String(filename || ''));
  if(!normalizedFilename) return null;
  const uploads = ensureUploadsCollection(db);
  for(const record of uploads){
    if(!record || record.filename !== normalizedFilename) continue;
    const resolvedPath = path.join(UPLOAD_DIR, normalizedFilename);
    if(fs.existsSync(resolvedPath)) return record;
  }
  return null;
}

function getUploadFilenameFromUrl(urlValue){
  if(typeof urlValue !== 'string' || !urlValue.trim()) return '';
  try{
    const parsed = new URL(urlValue, 'http://localhost');
    if(!String(parsed.pathname || '').startsWith('/uploads/')) return '';
    return path.basename(parsed.pathname || '');
  }catch(e){
    return '';
  }
}

const uploadAudioMetadataCache = new Map();

function pictureToDataUrl(picture){
  if(!picture || !picture.data || !picture.data.length) return '';
  const mimeType = typeof picture.format === 'string' && picture.format.trim()
    ? picture.format.trim()
    : 'image/jpeg';
  return `data:${mimeType};base64,${Buffer.from(picture.data).toString('base64')}`;
}

async function getUploadAudioMetadata(record){
  if(!record || !record.filename) return null;
  const cacheKey = String(record.filename);
  if(uploadAudioMetadataCache.has(cacheKey)) return uploadAudioMetadataCache.get(cacheKey);
  const request = (async()=>{
    try{
      const filePath = path.join(UPLOAD_DIR, record.filename);
      if(!fs.existsSync(filePath)) return null;
      const parsed = await musicMetadata.parseFile(filePath, { skipCovers: false });
      const common = parsed?.common || {};
      const pictures = Array.isArray(common.picture) ? common.picture : [];
      return {
        title: typeof common.title === 'string' ? common.title.trim() : '',
        artist: typeof common.artist === 'string' ? common.artist.trim() : '',
        album: typeof common.album === 'string' ? common.album.trim() : '',
        pictureUrl: pictureToDataUrl(pictures[0])
      };
    }catch(e){
      return null;
    }
  })();
  uploadAudioMetadataCache.set(cacheKey, request);
  return request;
}

function createUploadRecord({ file, md5, filename, userId }){
  return {
    id: uuidv4(),
    filename,
    originalName: file.originalname || filename,
    url: '/uploads/' + filename,
    md5,
    mimetype: file.mimetype || null,
    size: Number(file.size) || 0,
    uploadedBy: userId || null,
    ts: Date.now()
  };
}

function persistUploadedFile(file, userId){
  if(!file || !file.buffer) return { error: 'no file' };
  const db = readDB();
  const md5 = computeFileMd5(file.buffer);
  const existing = findUploadRecordByMd5(db, md5);
  if(existing){
    return {
      deduplicated: true,
      url: existing.url || ('/uploads/' + existing.filename),
      name: existing.originalName || file.originalname || existing.filename,
      type: existing.mimetype || file.mimetype || null,
      md5,
      filename: existing.filename
    };
  }

  const ext = path.extname(file.originalname || '').toLowerCase();
  const filename = uuidv4() + ext;
  const filePath = path.join(UPLOAD_DIR, filename);
  fs.writeFileSync(filePath, file.buffer);

  const record = createUploadRecord({ file, md5, filename, userId });
  ensureUploadsCollection(db).push(record);
  writeDB(db);

  return {
    deduplicated: false,
    url: record.url,
    name: record.originalName,
    type: record.mimetype,
    md5,
    filename
  };
}

// create app server and attach socket.io
const tlsServerOptions = TLS_ENABLED ? loadTlsCredentials({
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

// map of userUuid -> Set of socket ids
const userSockets = new Map();
const socketClientKinds = new Map();
// track per-socket typing activity so we can emit stop events on disconnect
const typingStates = new Map();
// track which conversations (room + channel) each socket is actively viewing
const socketFocusMap = new Map();
// track aggregated active conversations per user (across sockets)
const activeConversationsByUser = new Map();

const pendingVoiceTokens = new Map(); // token -> { userId, displayName, expiresAt }
let voiceBridgeSocket = null;
let voiceBridgeReady = false;
let voiceBridgeReconnectTimer = null;

function cleanupExpiredVoiceTokens(){
  const now = Date.now();
  pendingVoiceTokens.forEach((meta, token)=>{
    if(!meta || meta.expiresAt < now){ pendingVoiceTokens.delete(token); }
  });
}

function sendVoiceBridge(payload){
  if(!voiceBridgeSocket || voiceBridgeSocket.readyState !== WebSocket.OPEN) return false;
  try{
    voiceBridgeSocket.send(JSON.stringify(payload));
    return true;
  }catch(e){
    return false;
  }
}

function flushVoiceTokens(){
  if(!voiceBridgeReady) return;
  cleanupExpiredVoiceTokens();
  pendingVoiceTokens.forEach((meta, token)=>{
    sendVoiceBridge({ type: 'register-token', token, userId: meta.userId, displayName: meta.displayName, expiresAt: meta.expiresAt });
  });
}

function scheduleVoiceBridgeReconnect(){
  if(voiceBridgeReconnectTimer) return;
  voiceBridgeReconnectTimer = setTimeout(()=>{
    voiceBridgeReconnectTimer = null;
    connectVoiceBridge();
  }, VOICE_BRIDGE_RETRY_MS);
}

function connectVoiceBridge(){
  if(!VOICE_SERVER_URL) return;
  if(voiceBridgeSocket && (voiceBridgeSocket.readyState === WebSocket.OPEN || voiceBridgeSocket.readyState === WebSocket.CONNECTING)) return;
  try{
    voiceBridgeSocket = new WebSocket(VOICE_SERVER_URL, VOICE_BRIDGE_SOCKET_OPTIONS);
    voiceBridgeSocket.on('open', ()=>{
      voiceBridgeReady = false;
      sendVoiceBridge({ type: 'hello', role: 'main', secret: VOICE_SERVER_SECRET, serverTime: Date.now() });
    });
    voiceBridgeSocket.on('message', (data)=>{
      let payload = null;
      try{ payload = JSON.parse(data); }catch(e){ return; }
      if(!payload || typeof payload !== 'object') return;
      if(payload.type === 'hello-ack'){
        voiceBridgeReady = true;
        flushVoiceTokens();
      }
    });
    voiceBridgeSocket.on('close', ()=>{
      voiceBridgeReady = false;
      scheduleVoiceBridgeReconnect();
    });
    voiceBridgeSocket.on('error', ()=>{
      voiceBridgeReady = false;
      try{ voiceBridgeSocket.close(); }catch(e){}
    });
  }catch(e){
    voiceBridgeReady = false;
    scheduleVoiceBridgeReconnect();
  }
}

function registerVoiceAccessToken(userId, displayName){
  cleanupExpiredVoiceTokens();
  const token = uuidv4();
  const expiresAt = Date.now() + VOICE_TOKEN_TTL_MS;
  const meta = { userId, displayName, expiresAt };
  pendingVoiceTokens.set(token, meta);
  if(!voiceBridgeSocket || voiceBridgeSocket.readyState !== WebSocket.OPEN){
    connectVoiceBridge();
  }
  if(voiceBridgeReady){
    sendVoiceBridge({ type: 'register-token', token, userId, displayName, expiresAt });
  }
  return { token, expiresAt };
}

setInterval(cleanupExpiredVoiceTokens, VOICE_TOKEN_TTL_MS);

function normalizeChannelKey(channel){
  if(typeof channel === 'string' && channel.trim()) return channel.trim();
  return '__default__';
}

function conversationKey(roomId, channel){
  return `${roomId || ''}::${normalizeChannelKey(channel)}`;
}

function ensureUnreadStore(db){
  if(!db.unreadState || typeof db.unreadState !== 'object') db.unreadState = {};
  return db.unreadState;
}

function ensureUserUnreadEntry(db, userId){
  const store = ensureUnreadStore(db);
  if(!store[userId]) store[userId] = { rooms: {} };
  if(!store[userId].rooms || typeof store[userId].rooms !== 'object') store[userId].rooms = {};
  return store[userId];
}

function ensureRoomUnreadEntry(db, userId, roomId){
  const userEntry = ensureUserUnreadEntry(db, userId);
  if(!userEntry.rooms[roomId]) userEntry.rooms[roomId] = { total: 0, channels: {} };
  if(!userEntry.rooms[roomId].channels || typeof userEntry.rooms[roomId].channels !== 'object'){
    userEntry.rooms[roomId].channels = {};
  }
  if(typeof userEntry.rooms[roomId].total !== 'number' || !Number.isFinite(userEntry.rooms[roomId].total)){
    userEntry.rooms[roomId].total = 0;
  }
  return userEntry.rooms[roomId];
}

function pruneRoomEntryIfEmpty(db, userId, roomId){
  const store = ensureUnreadStore(db);
  const userEntry = store[userId];
  if(!userEntry || !userEntry.rooms || !userEntry.rooms[roomId]) return;
  const roomEntry = userEntry.rooms[roomId];
  const hasChannelUnread = Object.values(roomEntry.channels || {}).some(val => Number(val) > 0);
  if(hasChannelUnread || Number(roomEntry.total) > 0) return;
  delete userEntry.rooms[roomId];
}

function incrementUnreadCount(db, userId, roomId, channel){
  if(!userId || !roomId) return false;
  const channelKey = normalizeChannelKey(channel);
  const roomEntry = ensureRoomUnreadEntry(db, userId, roomId);
  roomEntry.channels[channelKey] = (roomEntry.channels[channelKey] || 0) + 1;
  roomEntry.total = (roomEntry.total || 0) + 1;
  return true;
}

function clearUnreadForConversation(db, userId, roomId, channel){
  if(!userId || !roomId) return false;
  const channelKey = normalizeChannelKey(channel);
  const store = ensureUnreadStore(db);
  const userEntry = store[userId];
  if(!userEntry || !userEntry.rooms || !userEntry.rooms[roomId]) return false;
  const roomEntry = userEntry.rooms[roomId];
  const prev = roomEntry.channels[channelKey] || 0;
  if(!prev) return false;
  roomEntry.channels[channelKey] = 0;
  roomEntry.total = Math.max(0, (roomEntry.total || 0) - prev);
  pruneRoomEntryIfEmpty(db, userId, roomId);
  return true;
}

function buildUnreadSummaryPayload(db, userId){
  const store = ensureUnreadStore(db);
  const userEntry = store[userId];
  if(!userEntry || !userEntry.rooms) return { rooms: {} };
  const out = {};
  Object.entries(userEntry.rooms).forEach(([roomId, roomEntry])=>{
    if(!roomEntry) return;
    const channels = {};
    let recomputedTotal = 0;
    Object.entries(roomEntry.channels || {}).forEach(([chKey, value])=>{
      const count = Number(value) || 0;
      if(count > 0){
        channels[chKey] = count;
        recomputedTotal += count;
      }
    });
    const total = recomputedTotal;
    if(Number(roomEntry.total) !== total) roomEntry.total = total;
    if(total > 0 || Object.keys(channels).length){
      out[roomId] = { total, channels };
    }
  });
  return { rooms: out };
}

function updateUserFocusForSocket(socketId, userId, roomId, channel, isActive){
  if(!socketId || !userId || !roomId) return;
  const key = conversationKey(roomId, channel);
  let socketSet = socketFocusMap.get(socketId);
  if(!socketSet){
    socketSet = new Set();
    socketFocusMap.set(socketId, socketSet);
  }
  const userMap = activeConversationsByUser.get(userId) || new Map();
  if(isActive){
    if(!socketSet.has(key)){
      socketSet.add(key);
      userMap.set(key, (userMap.get(key) || 0) + 1);
    }
  }else if(socketSet.has(key)){
    socketSet.delete(key);
    const prev = userMap.get(key) || 0;
    if(prev <= 1) userMap.delete(key);
    else userMap.set(key, prev - 1);
  }
  if(socketSet.size === 0) socketFocusMap.delete(socketId);
  if(userMap.size === 0) activeConversationsByUser.delete(userId);
  else activeConversationsByUser.set(userId, userMap);
}

function releaseSocketFocus(socketId, userId){
  const socketSet = socketFocusMap.get(socketId);
  if(!socketSet) return;
  const userMap = activeConversationsByUser.get(userId);
  if(userMap){
    socketSet.forEach(key=>{
      const prev = userMap.get(key) || 0;
      if(prev <= 1) userMap.delete(key);
      else userMap.set(key, prev - 1);
    });
    if(userMap.size === 0) activeConversationsByUser.delete(userId);
    else activeConversationsByUser.set(userId, userMap);
  }
  socketFocusMap.delete(socketId);
}

function userHasActiveFocus(userId, roomId, channel){
  if(!userId || !roomId) return false;
  const userMap = activeConversationsByUser.get(userId);
  if(!userMap) return false;
  const key = conversationKey(roomId, channel);
  return (userMap.get(key) || 0) > 0;
}

function resolveMessageRecipients(db, roomId, authorId){
  const recipients = new Set();
  const room = (db.rooms || []).find(r=>r.id===roomId);
  if(room && Array.isArray(room.members)){
    room.members.forEach(member=>{
      if(member && member !== authorId) recipients.add(member);
    });
  }else if(typeof roomId === 'string' && roomId.includes(':')){
    roomId.split(':').forEach(part=>{
      const trimmed = part && part.trim();
      if(trimmed && trimmed !== authorId) recipients.add(trimmed);
    });
  }
  return Array.from(recipients);
}

function applyUnreadForMessage(db, msg, authorId){
  if(!db || !msg || !msg.roomId) return [];
  const recipients = resolveMessageRecipients(db, msg.roomId, authorId);
  if(!recipients.length) return [];
  const changed = new Set();
  recipients.forEach(userId=>{
    if(userHasActiveFocus(userId, msg.roomId, msg.channel)) return;
    if(incrementUnreadCount(db, userId, msg.roomId, msg.channel)){
      changed.add(userId);
    }
  });
  return Array.from(changed);
}

function getUserById(db, userId){
  if(!db || !Array.isArray(db.users)) return null;
  return db.users.find(u=>u && u.uuid === userId) || null;
}

function buildUserNotificationSummary(user){
  if(!user) return null;
  return {
    uuid: user.uuid,
    name: user.name || user.uuid,
    avatar: (user.profile && user.profile.photo) ? user.profile.photo : DEFAULT_AVATAR
  };
}

function stripMarkdownForNotification(md=''){
  try{
    let s = String(md || '');
    s = s.replace(/```[\s\S]*?```/g, '');
    s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
    s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
    s = s.replace(/[>*_`#~]/g, '');
    s = s.replace(/\s+/g, ' ').trim();
    return s.slice(0, 200);
  }catch(e){
    return String(md || '').slice(0, 200);
  }
}

function buildPushNotificationUrl(notification){
  const type = notification && notification.type;
  if(type === 'dm-message') return '/#messages';
  if(type === 'room-message') return '/#rooms';
  if(type === 'friend-request' || type === 'room-invite') return '/#friends';
  if(type === 'blog-post' || type === 'blog-comment') return '/#blogs';
  return '/';
}

function buildPushNotificationPayload(notification){
  const type = notification && notification.type;
  const data = notification && notification.data ? notification.data : {};
  const fallbackSender = data.senderName || data.authorName || data.senderUuid || data.authorUuid || 'Someone';
  const fallbackRoom = data.roomName || data.roomId || data.channel || 'Room';
  const icon = data.senderAvatar || data.authorAvatar || data.roomIcon || '/amethyst.png';
  const payload = {
    title: 'Amethyst',
    body: 'You have a new notification.',
    icon,
    badge: '/amethyst.png',
    tag: `notif:${notification && notification.id ? notification.id : Date.now()}`,
    url: buildPushNotificationUrl(notification)
  };
  if(type === 'dm-message'){
    payload.title = fallbackSender;
    payload.body = stripMarkdownForNotification(data.messageText || '') || 'Open to view the message.';
  }else if(type === 'room-message'){
    payload.title = `${fallbackSender} in ${fallbackRoom}`;
    payload.body = stripMarkdownForNotification(data.messageText || '') || 'Open the room to view.';
  }else if(type === 'friend-request'){
    payload.title = 'New friend request';
    payload.body = `${fallbackSender} wants to be your friend`;
  }else if(type === 'room-invite'){
    payload.title = 'Room invite';
    payload.body = `${fallbackSender} invited you to ${data.roomName || data.roomId || 'a room'}`;
  }else if(type === 'blog-post'){
    payload.title = `${fallbackSender} posted a new blog`;
    payload.body = (data.blogTitle || '').trim() || 'New blog entry';
  }else if(type === 'blog-comment'){
    const blogTitle = (data.blogTitle || '').trim() || 'your blog';
    payload.title = `${fallbackSender} commented on ${blogTitle}`;
    payload.body = stripMarkdownForNotification(data.commentText || '') || 'Open to view the comment.';
  }
  return payload;
}

function ensurePushSubscriptionsCollection(db){
  if(!Array.isArray(db.pushSubscriptions)) db.pushSubscriptions = [];
  return db.pushSubscriptions;
}

function ensurePushVapidKeys(db){
  const configuredKeys = (PUSH_PUBLIC_KEY && PUSH_PRIVATE_KEY)
    ? { publicKey: PUSH_PUBLIC_KEY, privateKey: PUSH_PRIVATE_KEY }
    : null;
  if(configuredKeys){
    const existing = db.pushVapidKeys;
    const needsUpdate = !existing || existing.publicKey !== configuredKeys.publicKey || existing.privateKey !== configuredKeys.privateKey;
    if(needsUpdate) db.pushVapidKeys = configuredKeys;
    return { keys: db.pushVapidKeys, mutated: needsUpdate };
  }
  if(db.pushVapidKeys && db.pushVapidKeys.publicKey && db.pushVapidKeys.privateKey){
    return { keys: db.pushVapidKeys, mutated: false };
  }
  db.pushVapidKeys = webpush.generateVAPIDKeys();
  return { keys: db.pushVapidKeys, mutated: true };
}

function configureWebPush(){
  const dbSnapshot = readDB();
  const { keys, mutated } = ensurePushVapidKeys(dbSnapshot);
  if(mutated) writeDB(dbSnapshot);
  webpush.setVapidDetails(PUSH_SUBJECT, keys.publicKey, keys.privateKey);
  return keys;
}

function sanitizePushSubscription(subscription){
  if(!subscription || typeof subscription !== 'object') return null;
  const endpoint = typeof subscription.endpoint === 'string' ? subscription.endpoint.trim() : '';
  if(!endpoint) return null;
  const keys = subscription.keys && typeof subscription.keys === 'object' ? subscription.keys : {};
  const p256dh = typeof keys.p256dh === 'string' ? keys.p256dh.trim() : '';
  const auth = typeof keys.auth === 'string' ? keys.auth.trim() : '';
  if(!p256dh || !auth) return null;
  return {
    endpoint,
    expirationTime: Number.isFinite(Number(subscription.expirationTime)) ? Number(subscription.expirationTime) : null,
    keys: { p256dh, auth }
  };
}

function upsertPushSubscription(db, userId, subscription, userAgent=''){
  const subscriptions = ensurePushSubscriptionsCollection(db);
  const now = Date.now();
  const existing = subscriptions.find(entry=> entry && entry.endpoint === subscription.endpoint);
  if(existing){
    existing.userId = userId;
    existing.subscription = subscription;
    existing.endpoint = subscription.endpoint;
    existing.userAgent = userAgent || existing.userAgent || '';
    existing.updatedAt = now;
    return existing;
  }
  const entry = {
    id: uuidv4(),
    userId,
    endpoint: subscription.endpoint,
    subscription,
    userAgent: userAgent || '',
    createdAt: now,
    updatedAt: now
  };
  subscriptions.push(entry);
  return entry;
}

function removePushSubscriptionByEndpoint(db, endpoint, userId=null){
  if(!endpoint) return false;
  const subscriptions = ensurePushSubscriptionsCollection(db);
  const originalLength = subscriptions.length;
  db.pushSubscriptions = subscriptions.filter(entry=>{
    if(!entry || entry.endpoint !== endpoint) return true;
    if(userId && entry.userId !== userId) return true;
    return false;
  });
  return db.pushSubscriptions.length !== originalLength;
}

function getUserPushSubscriptions(db, userId){
  return ensurePushSubscriptionsCollection(db).filter(entry=> entry && entry.userId === userId && entry.subscription && entry.endpoint);
}

function getSocketClientKind(socket){
  const rawKind = socket && socket.handshake && socket.handshake.query ? socket.handshake.query.clientKind : '';
  return rawKind === 'notificationdaemon' ? 'notificationdaemon' : 'app';
}

function isNotificationDaemonSocketId(socketId){
  return socketClientKinds.get(socketId) === 'notificationdaemon';
}

function getUserSocketIds(userId, { includeNotificationDaemons = true } = {}){
  const sockets = userSockets.get(userId);
  if(!sockets || !sockets.size) return [];
  return Array.from(sockets).filter(socketId=> includeNotificationDaemons || !isNotificationDaemonSocketId(socketId));
}

function userHasForegroundSocket(userId){
  return getUserSocketIds(userId, { includeNotificationDaemons: false }).length > 0;
}

async function emitPushNotificationToUser(userId, payload){
  if(!userId || !payload) return;
  if(userHasForegroundSocket(userId)) return;
  const dbSnapshot = readDB();
  const subscriptions = getUserPushSubscriptions(dbSnapshot, userId);
  if(!subscriptions.length) return;
  configureWebPush();
  const notificationPayload = JSON.stringify(buildPushNotificationPayload(payload));
  const staleEndpoints = [];
  await Promise.all(subscriptions.map(async entry=>{
    try{
      await webpush.sendNotification(entry.subscription, notificationPayload);
    }catch(err){
      if(err && (err.statusCode === 404 || err.statusCode === 410)) staleEndpoints.push(entry.endpoint);
      else console.warn('push notification failed', err);
    }
  }));
  if(staleEndpoints.length){
    const dbUpdated = readDB();
    let mutated = false;
    staleEndpoints.forEach(endpoint=>{
      if(removePushSubscriptionByEndpoint(dbUpdated, endpoint)) mutated = true;
    });
    if(mutated) writeDB(dbUpdated);
  }
}

function getRoomPreferenceEntry(db, userId, roomId){
  if(!db || !roomId || !userId) return null;
  db.roomPrefs = db.roomPrefs || [];
  return db.roomPrefs.find(p=>p.userId===userId && p.roomId===roomId) || null;
}

function looksLikeDmRoomId(roomId){
  return typeof roomId === 'string' && roomId.includes(':');
}

function repairRoomPreferenceDefaults(){
  try{
    const db = readDB();
    db.roomPrefs = Array.isArray(db.roomPrefs) ? db.roomPrefs : [];
    let mutated = false;
    db.roomPrefs.forEach(pref=>{
      if(!pref || typeof pref !== 'object') return;
      if(typeof pref.notifySound === 'undefined'){
        pref.notifySound = true;
        mutated = true;
      }
      if(typeof pref.notifyBrowser === 'undefined'){
        pref.notifyBrowser = true;
        mutated = true;
      }
      if(looksLikeDmRoomId(pref.roomId) && !pref._notifyExplicit){
        if(pref.notifySound === false){
          pref.notifySound = true;
          mutated = true;
        }
        if(pref.notifyBrowser === false){
          pref.notifyBrowser = true;
          mutated = true;
        }
      }
    });
    if(mutated){
      writeDB(db);
    }
  }catch(err){ console.warn('room preference repair failed', err); }
}

function roomNotificationsEnabled(){
  // Notifications are always emitted server-side; room-specific muting happens on the client.
  return true;
}

function emitNotificationToUser(userId, payload){
  if(!userId || !payload) return;
  const sockets = userSockets.get(userId);
  if(!sockets || !sockets.size) return;
  sockets.forEach(socketId => {
    try{ io.to(socketId).emit('notification', payload); }catch(e){ /* ignore socket emit errors */ }
  });
}

function userAllowsNotification(user){
  // Server no longer filters notifications by preference; ensure user exists only.
  return !!user;
}

function sendNotificationToUser(user, type, data){
  if(!user || !type) return;
  if(!userAllowsNotification(user, type)) return;
  const payload = { id: uuidv4(), type, ts: Date.now(), data };
  emitNotificationToUser(user.uuid, payload);
  emitPushNotificationToUser(user.uuid, payload).catch(err=> console.warn('push delivery failed', err));
}

function notifyUsersOfMessage(db, msg, authorId){
  if(!db || !msg || !msg.roomId) return;
  if(msg.systemType) return;
  const recipients = resolveMessageRecipients(db, msg.roomId, authorId);
  if(!Array.isArray(recipients) || !recipients.length) return;
  const senderUser = getUserById(db, authorId);
  const senderSummary = buildUserNotificationSummary(senderUser) || { uuid: authorId, name: authorId, avatar: DEFAULT_AVATAR };
  const room = (db.rooms || []).find(r=>r.id===msg.roomId) || null;
  recipients.forEach(userId => {
    const user = getUserById(db, userId);
    if(!user) return;
    const type = msg.channel === 'dm' ? 'dm-message' : 'room-message';
    const data = {
      senderUuid: senderSummary.uuid,
      senderName: senderSummary.name,
      senderAvatar: senderSummary.avatar,
      messageId: msg.id,
      messageText: msg.text || '',
      roomId: msg.roomId,
      channel: msg.channel || ''
    };
    if(room){
      data.roomName = room.name || null;
    }
    sendNotificationToUser(user, type, data);
  });
}

function emitFriendRequestNotification(db, fromUuid, toUuid){
  if(!db || !fromUuid || !toUuid) return;
  const target = getUserById(db, toUuid);
  if(!target) return;
  const senderSummary = buildUserNotificationSummary(getUserById(db, fromUuid)) || { uuid: fromUuid, name: fromUuid, avatar: DEFAULT_AVATAR };
  const data = {
    senderUuid: senderSummary.uuid,
    senderName: senderSummary.name,
    senderAvatar: senderSummary.avatar
  };
  sendNotificationToUser(target, 'friend-request', data);
}

function emitRoomInviteNotification(db, fromUuid, toUuid, room){
  if(!db || !toUuid) return;
  const target = getUserById(db, toUuid);
  if(!target) return;
  const senderSummary = buildUserNotificationSummary(getUserById(db, fromUuid)) || { uuid: fromUuid, name: fromUuid, avatar: DEFAULT_AVATAR };
  const data = {
    senderUuid: senderSummary.uuid,
    senderName: senderSummary.name,
    senderAvatar: senderSummary.avatar,
    roomId: room && room.id ? room.id : null,
    roomName: room && room.name ? room.name : (room && room.id ? room.id : null)
  };
  sendNotificationToUser(target, 'room-invite', data);
}

function emitBlogPostNotifications(db, blog){
  if(!db || !blog || !blog.author) return;
  const author = getUserById(db, blog.author);
  if(!author) return;
  const authorSummary = buildUserNotificationSummary(author) || { uuid: blog.author, name: blog.author, avatar: DEFAULT_AVATAR };
  const friends = Array.isArray(author.friends) ? author.friends : [];
  friends.forEach(friendId => {
    if(!friendId || friendId === authorSummary.uuid) return;
    const friend = getUserById(db, friendId);
    if(!friend || friend.notifyBlogs === false) return;
    const data = {
      authorUuid: authorSummary.uuid,
      authorName: authorSummary.name,
      authorAvatar: authorSummary.avatar,
      blogId: blog.id,
      blogTitle: blog.title || ''
    };
    sendNotificationToUser(friend, 'blog-post', data);
  });
}

function emitBlogCommentNotification(db, blog, comment){
  if(!db || !blog || !comment || !blog.author) return;
  if(blog.author === comment.author) return;
  const target = getUserById(db, blog.author);
  if(!target || target.notifyBlogs === false) return;
  const authorSummary = buildUserNotificationSummary(getUserById(db, comment.author)) || { uuid: comment.author, name: comment.author, avatar: DEFAULT_AVATAR };
  const data = {
    authorUuid: authorSummary.uuid,
    authorName: authorSummary.name,
    authorAvatar: authorSummary.avatar,
    blogId: blog.id,
    blogTitle: blog.title || '',
    commentId: comment.id,
    commentText: comment.text || ''
  };
  sendNotificationToUser(target, 'blog-comment', data);
}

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
  if(!targetUuid || !userSockets.size || !io) return;
  const sockets = userSockets.get(targetUuid);
  if(!sockets || !sockets.size) return;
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

// compute and emit presence snapshot to all sockets
function broadcastPresence(){
  try{
    const db = readDB();
    const now = Date.now();
    const presence = db.users.map(u => {
      const connected = userHasForegroundSocket(u.uuid);
      const lastAct = u.lastActivity || 0;
      const idle = connected && ((now - lastAct) > 7 * 60 * 1000);
      const isDndActive = connected && !!u.dnd;
      let color = 'grey';
      if(isDndActive){
        color = 'red';
      }else if(connected){
        color = idle ? 'yellow' : 'green';
      }
      return { uuid: u.uuid, color, lastActivity: lastAct, dnd: isDndActive };
    });
    io.emit('presence:update', presence);
  }catch(e){ /* ignore presence errors */ }
}

io.on('connection', (socket) => {
  const connectionTs = formatLogTimestamp();
  const clientKind = getSocketClientKind(socket);
  const isNotificationDaemonSocket = clientKind === 'notificationdaemon';
  const token = getSessionTokenFromSocket(socket);
  const db = readDB();
  const uid = resolveSessionUserId(db, token);
  if(!uid){
    // unauth socket can still listen but we won't send history
    console.log(`\x1b[32msocket connected without auth user=unknown kind=${clientKind} ts=${connectionTs}\x1b[0m`);
    return;
  }
  console.log(`\x1b[32m${connectionTs} : ${uid} connected type=${clientKind}\x1b[0m`);
  if(!isNotificationDaemonSocket){
    // mark activity immediately on connect
    try{
      const dbConn = readDB();
      const userConn = dbConn.users.find(u=>u.uuid===uid);
      if(userConn){
        userConn.lastActivity = Date.now();
        writeDB(dbConn);
      }
    }catch(e){}
    // attempt to record lastCountry from socket connection IP (best-effort)
    try{
      const clientIp = requestIp.getClientIp(socket.request) || socket.handshake.address || '';
      (async ()=>{
        try{
          const r = await fetch(`http://ip-api.com/json/${clientIp}`);
          const info = await r.json();
          if(info){
            const db2 = readDB();
            const user = db2.users.find(u=>u.uuid===uid);
            if(user){
              if(info.countryCode) user.lastCountry = info.countryCode;
              writeDB(db2);
              // notify the connected socket so client UI can update flag immediately
              try{ socket.emit('profile:update', { lastCountry: user.lastCountry || null, lastTimezone: user.lastTimezone || null }); }catch(e){}
            }
          }
        }catch(e){}
      })();
    }catch(e){}
    // update timezone from client-provided hints (query params)
    try{
      const tzLabel = deriveTimezoneFromSource(socket.handshake.query || {});
      if(tzLabel){
        const dbTz = readDB();
        const userTz = dbTz.users.find(u=>u.uuid===uid);
        if(userTz && userTz.lastTimezone !== tzLabel){
          userTz.lastTimezone = tzLabel;
          writeDB(dbTz);
        }
      }
      const dbSnapshot = readDB();
      const userSnapshot = dbSnapshot.users.find(u=>u.uuid===uid);
      if(userSnapshot){
        try{ socket.emit('profile:update', { lastCountry: userSnapshot.lastCountry || null, lastTimezone: userSnapshot.lastTimezone || null }); }catch(e){}
      }
    }catch(e){}
  }
  // track
  socketClientKinds.set(socket.id, clientKind);
  userSockets.set(uid, (userSockets.get(uid) || new Set()).add(socket.id));

  if(!isNotificationDaemonSocket){
    // send history for rooms the user is a member of
    const roomsForUser = db.rooms.filter(r => r.members && r.members.includes(uid)).map(r=>r.id);
    const history = collectRecentMessages(db, roomsForUser, DEFAULT_HISTORY_LIMIT);
    socket.emit('history', history);
    try{ socket.emit('unread:summary', buildUnreadSummaryPayload(db, uid)); }catch(e){ /* ignore unread push errors */ }
  }

  socket.on('join', (roomId) => {
    if(isNotificationDaemonSocket) return;
    socket.join(roomId);
    // joining a room should not mark activity; only user-initiated actions do
    broadcastPresence();
  });

  socket.on('conversation:focus', (payload = {}) => {
    if(isNotificationDaemonSocket) return;
    try{
      const roomId = typeof payload.roomId === 'string' ? payload.roomId : null;
      const channel = typeof payload.channel === 'string' ? payload.channel : null;
      const isActive = !!payload.active;
      if(!roomId) return;
      updateUserFocusForSocket(socket.id, uid, roomId, channel, isActive);
      if(isActive){
        const dbFocus = readDB();
        const didClear = clearUnreadForConversation(dbFocus, uid, roomId, channel);
        if(didClear){
          writeDB(dbFocus);
          emitUnreadSummaryToUser(uid, dbFocus);
        }
      }
    }catch(e){ console.warn('conversation:focus handler failed', e); }
  });

  socket.on('message', (payload = {}) => {
    if(isNotificationDaemonSocket) return;
    // mark activity on message send
    try{
      const db2 = readDB();
      const user2 = db2.users.find(u=>u.uuid===uid);
      if(user2){ user2.lastActivity = Date.now(); writeDB(db2); }
    }catch(e){}
    broadcastPresence();
    // expected payload: { roomId, channel, text }
    const { roomId, channel } = payload || {};
    const attachments = Array.isArray(payload.attachments) ? payload.attachments : [];
    const text = typeof payload.text === 'string' ? payload.text : '';
    if(!roomId || (!text && attachments.length===0)) return;
    const db2 = readDB();
    let room = db2.rooms.find(r=>r.id===roomId);
    if(!room){
      if(typeof roomId === 'string' && roomId.includes(':')){
        const parts = roomId.split(':').map(s=>s.trim()).filter(Boolean);
        if(parts.length === 2 && parts.includes(uid)){
          const other = parts.find(p=>p!==uid);
          const newRoom = { id: roomId, name: null, channels: [{ channel: 'dm', name: 'dm', type: 'text' }], admins: Array.from(new Set([uid, other])), icon: null, members: [uid, other] };
          db2.rooms.push(newRoom);
          room = newRoom;
        }
      }
      if(!room) return;
    }
    const isDM = isDmRoomId(roomId, uid);
    const roomChannels = Array.isArray(room.channels) ? room.channels : [];
    let resolvedChannel = (typeof channel === 'string' && channel.trim()) ? channel.trim() : null;
    if(isDM){
      resolvedChannel = 'dm';
    }else{
      if(resolvedChannel){
        const match = roomChannels.find(ch=>ch && ch.channel === resolvedChannel)
          || roomChannels.find(ch=>ch && ch.name === resolvedChannel);
        resolvedChannel = match ? match.channel : null;
      }
      if(!resolvedChannel){
        resolvedChannel = roomChannels[0]?.channel || null;
      }
      if(!resolvedChannel) return;
      const targetChannelMeta = roomChannels.find(ch=> ch && ch.channel === resolvedChannel);
      if(targetChannelMeta && targetChannelMeta.type === 'voice'){
        return;
      }
    }
    const safeReplyTo = (typeof payload.replyTo === 'string' && payload.replyTo.trim().length) ? payload.replyTo.trim() : null;
    const msg = createMessageRecord({ roomId, channel: resolvedChannel, text, attachments, replyTo: safeReplyTo, author: uid });
    db2.messages.push(msg);
    const changedUsers = applyUnreadForMessage(db2, msg, uid);
    writeDB(db2);
    io.to(roomId).emit('message', msg);
    emitUnreadSummaryToUsers(changedUsers, db2);
    notifyUsersOfMessage(db2, msg, uid);
    // mark author activity
    try{
      const userMsg = db2.users.find(u=>u.uuid===uid);
      if(userMsg){ userMsg.lastActivity = Date.now(); }
    }catch(e){}
  });

  socket.on('reaction', (payload = {}) => {
    if(isNotificationDaemonSocket) return;
    const { messageId, emoji, action } = payload;
    const result = updateMessageReaction(messageId, emoji, uid, action === 'remove' ? 'remove' : 'add');
    if(!result || !result.payload) return;
    if(result.changed && result.payload.roomId){
      io.to(result.payload.roomId).emit('reaction:update', result.payload);
    }else if(!result.changed && result.payload.roomId){
      // no change needed, but if the requester is missing context send an ack directly
      try{ socket.emit('reaction:update', result.payload); }catch(e){}
    }
  });

  // explicit activity ping from client (e.g., navigation, typing, focus)
  socket.on('activity', () => {
    if(isNotificationDaemonSocket) return;
    try{
      const db2 = readDB();
      const user2 = db2.users.find(u=>u.uuid===uid);
      if(user2){ user2.lastActivity = Date.now(); writeDB(db2); }
    }catch(e){}
    broadcastPresence();
  });

  // typing indicators
  socket.on('typing:start', (data = {}) => {
    if(isNotificationDaemonSocket) return;
    const { roomId, channel } = data;
    if(!roomId || !channel) return;

    const typingKey = `${roomId}::${channel}`;
    const currentState = typingStates.get(socket.id) || new Map();
    currentState.set(typingKey, { roomId, channel });
    typingStates.set(socket.id, currentState);

    // Broadcast only to peers who joined the same room.
    socket.to(roomId).emit('typing:start', {
      uuid: uid,
      roomId,
      channel
    });
  });

  socket.on('typing:stop', (data = {}) => {
    if(isNotificationDaemonSocket) return;
    const { roomId, channel } = data;
    if(!roomId || !channel) return;

    const typingKey = `${roomId}::${channel}`;
    const currentState = typingStates.get(socket.id);
    if(currentState){
      currentState.delete(typingKey);
      if(currentState.size === 0){
        typingStates.delete(socket.id);
      }
    }

    // Broadcast only to peers who joined the same room.
    socket.to(roomId).emit('typing:stop', {
      uuid: uid,
      roomId,
      channel
    });
  });

  socket.on('disconnect', () => {
    const s = userSockets.get(uid);
    if(s){ s.delete(socket.id); if(s.size===0) userSockets.delete(uid); }
    socketClientKinds.delete(socket.id);
    releaseSocketFocus(socket.id, uid);
    const typingMap = typingStates.get(socket.id);
    if(typingMap){
      typingMap.forEach(({ roomId, channel }) => {
        try{
          socket.to(roomId).emit('typing:stop', {
            uuid: uid,
            roomId,
            channel
          });
        }catch(e){ /* ignore */ }
      });
      typingStates.delete(socket.id);
    }
  const disconnectTs = formatLogTimestamp();
  console.log(`\x1b[31m${disconnectTs} : ${uid || 'unknown'} disconnected type=${clientKind}\x1b[0m`);
    if(!isNotificationDaemonSocket) broadcastPresence();
  });
});
// initial presence snapshot after server start (once sockets connect this will update again)
broadcastPresence();

function authMiddleware(req,res,next){
  const token = getSessionTokenFromRequest(req);
  if(!token) return res.status(401).json({ error: 'missing token' });
  const db = readDB();
  const uid = resolveSessionUserId(db, token);
  if(!uid) return res.status(401).json({ error: 'invalid token' });
  req.userId = uid;
  req.sessionToken = token;
  // start periodic presence broadcasting once
  if(!presenceInterval){
    try{ presenceInterval = setInterval(broadcastPresence, 60000); }catch(e){}
  }
  // push an updated presence snapshot (cheap)
  broadcastPresence();
  next();
}

// login: sets an httpOnly session cookie and returns a sanitized user object
app.post('/api/login', async (req,res)=>{
  try{
    const { uuid, password, lang } = req.body || {};
    if(!uuid || !password) return res.status(400).json({ error: 'missing uuid/password' });
    const db = readDB();
    const user = db.users.find(u=>u.uuid===uuid);
    if(!user){
      return res.status(401).json({ error: 'uuid not found' });
    }
    // verify password; support migrating plain-text -> bcrypt hash on first login
    let passMatch = false;
    try{ passMatch = bcrypt.compareSync(password, user.password); }catch(e){ passMatch = false; }
    if(!passMatch){
      // fallback: if stored password is plain text, accept and upgrade to hash
      if(user.password === password){
        const hashed = bcrypt.hashSync(password, 10);
        user.password = hashed;
        writeDB(db);
        passMatch = true;
      }
    }
    if(!passMatch) return res.status(401).json({ error: 'incorrect password' });
    // record last country via IP lookup (best-effort)
    const clientIp = requestIp.getClientIp(req) || req.headers['x-forwarded-for'] || req.connection.remoteAddress || '';
    try{
      const r = await fetch(`http://ip-api.com/json/${clientIp}`);
      const info = await r.json();
      if(info){
        if(info.countryCode) user.lastCountry = info.countryCode;
      }
    }catch(e){}
    // derive timezone from client-provided clock information
    try{
      const tzLabel = deriveTimezoneFromSource(req.body || {});
      if(tzLabel) user.lastTimezone = tzLabel;
    }catch(e){}
    const token = uuidv4();
    db.sessions[token] = user.uuid;
    user.lang = lang || user.lang || 'en';
    writeDB(db);
    // load recent chat history for rooms where the user is a member
    const roomIds = db.rooms.filter(r=>r.members && r.members.includes(user.uuid)).map(r=>r.id);
    const messages = collectRecentMessages(db, roomIds, DEFAULT_HISTORY_LIMIT);
    const unread = buildUnreadSummaryPayload(db, user.uuid);
    res.setHeader('Set-Cookie', createSessionCookie(token, req));
    return res.json({ user: sanitizeUserForClient(user), messages, unread });
  }catch(err){
    console.error('login error', err);
    return res.status(500).json({ error: 'login failed' });
  }
});

app.post('/api/logout', (req,res)=>{
  try{
    const token = getSessionTokenFromRequest(req);
    if(token){
      const db = readDB();
      if(db.sessions && db.sessions[token]){
        delete db.sessions[token];
        writeDB(db);
      }
    }
  }catch(err){
    console.warn('logout cleanup failed', err);
  }
  res.setHeader('Set-Cookie', createClearedSessionCookie(req));
  return res.json({ ok: true });
});

app.get('/api/push/public-key', authMiddleware, (req,res)=>{
  try{
    const keys = configureWebPush();
    return res.json({ publicKey: keys.publicKey });
  }catch(err){
    console.error('push public key error', err);
    return res.status(500).json({ error: 'push_unavailable' });
  }
});

app.post('/api/push/subscribe', authMiddleware, (req,res)=>{
  try{
    const subscription = sanitizePushSubscription(req.body && req.body.subscription);
    if(!subscription) return res.status(400).json({ error: 'invalid_subscription' });
    const userAgent = typeof (req.body && req.body.userAgent) === 'string' ? req.body.userAgent.trim().slice(0, 512) : '';
    const db = readDB();
    configureWebPush();
    upsertPushSubscription(db, req.userId, subscription, userAgent);
    writeDB(db);
    return res.json({ ok: true });
  }catch(err){
    console.error('push subscribe error', err);
    return res.status(500).json({ error: 'push_subscribe_failed' });
  }
});

app.post('/api/push/unsubscribe', authMiddleware, (req,res)=>{
  try{
    const endpoint = typeof (req.body && req.body.endpoint) === 'string' ? req.body.endpoint.trim() : '';
    if(!endpoint) return res.status(400).json({ error: 'missing_endpoint' });
    const db = readDB();
    const removed = removePushSubscriptionByEndpoint(db, endpoint, req.userId);
    if(removed) writeDB(db);
    return res.json({ ok: true, removed });
  }catch(err){
    console.error('push unsubscribe error', err);
    return res.status(500).json({ error: 'push_unsubscribe_failed' });
  }
});

app.post('/api/voice/token', authMiddleware, (req,res)=>{
  if(!VOICE_SERVER_URL){
    return res.status(503).json({ error: 'voice_disabled' });
  }
  if(!voiceBridgeReady){
    connectVoiceBridge();
    return res.status(503).json({ error: 'voice_unavailable' });
  }
  const db = readDB();
  const user = db.users.find(u=>u.uuid === req.userId);
  const displayName = (user && user.name) ? user.name : req.userId;
  const tokenInfo = registerVoiceAccessToken(req.userId, displayName);
  res.json({ token: tokenInfo.token, expiresAt: tokenInfo.expiresAt, url: VOICE_SERVER_URL });
});

// public endpoint: check if a uuid exists (to improve client messaging)
app.get('/api/uuid-exists/:uuid', (req,res)=>{
  try{
    const db = readDB();
    const exists = !!db.users.find(u=>u.uuid===req.params.uuid);
    return res.json({ exists });
  }catch(err){
    return res.status(500).json({ error: 'failed' });
  }
});
//after user registration, init user and user settings
app.post('/api/register', (req,res)=>{
  const { name, uuid, password, lang } = req.body;
  if(!/^[-_A-Za-z0-9]+$/.test(uuid)) return res.status(400).json({ error: 'invalid uuid chars' });
  const db = readDB();
  if(db.users.find(u=>u.uuid===uuid)) return res.status(400).json({ error: 'uuid exists' });
  if(typeof password !== 'string' || password.length < 1) return res.status(400).json({ error: 'password_too_short' });
  const hashed = bcrypt.hashSync(password, 10);
  const user = {
    uuid,
    name,
    password: hashed,
    profile:{ banner:null, photo:null, text:'', nameplate:null },
    status:'',
    lang: lang || 'en',
    lastCountry:null,
    lastTimezone: null,
    theme: 'lavender',
    showFriendProfileInDirectMessages: false,
    customFontUrl: '',
    customFontName: '',
    notifySoundGlobal: true,
    notifySoundVolume: 1,
    notifyBrowserGlobal: false,
    notifyBlogs: true,
    pinnedBlogs: []
  };
  db.users.push(user);
  writeDB(db);
  res.json({ ok:true, user: sanitizeUserForClient(user) });
});

app.get('/api/me', authMiddleware, (req,res)=>{
  const db = readDB();
  const user = db.users.find(u=>u.uuid===req.userId);
  if(!user) return res.status(404).json({ error:'not found' });
  const unread = buildUnreadSummaryPayload(db, req.userId);
  res.json({ user: sanitizeUserForClient(user), unread });
});

// Users
app.get('/api/users/:uuid', authMiddleware, (req,res)=>{
  const db = readDB();
  const user = db.users.find(u=>u.uuid===req.params.uuid);
  if(!user) return res.status(404).json({ error:'not found' });
  res.json({ user: sanitizeUserForClient(user) });
});

// Rooms
app.post('/api/rooms', authMiddleware, (req,res)=>{
  const { name, channels = [], admins = [], icon, background = null } = req.body;
  const db = readDB();
  const sanitizedChannels = sanitizeIncomingChannels(channels, []);
  const normalizedAdmins = Array.from(new Set([req.userId, ...(Array.isArray(admins) ? admins : [])]
    .map(value => typeof value === 'string' ? value.trim() : '')
    .filter(Boolean)));
  const room = {
    id: uuidv4(),
    name,
    channels: sanitizedChannels,
    admins: normalizedAdmins,
    icon: icon||null,
    background: background||null,
    members: normalizedAdmins.slice(),
    roles: [],
    roleAssignments: {},
    roleColors: {}
  };
  normalizedAdmins.forEach(adminId=>{
    room.roleAssignments[adminId] = [ADMIN_ROLE_NAME];
  });
  syncRoomAdminState(room);
  db.rooms.push(room);
  writeDB(db);
  res.json({ room });
});

app.get('/api/rooms', authMiddleware, (req,res)=>{
  const db = readDB();
  // invite-only: return only rooms that the user is a member of
  const rooms = db.rooms.filter(r=> (r.members||[]).includes(req.userId));
  const user = db.users.find(u=>u.uuid===req.userId);
  const ordered = sortRoomsByOrder(rooms, user?.roomOrder);
  res.json({ rooms: ordered });
});

app.post('/api/rooms/order', authMiddleware, (req,res)=>{
  const db = readDB();
  const user = db.users.find(u=>u.uuid===req.userId);
  if(!user) return res.status(404).json({ error: 'user not found' });
  const candidateRooms = db.rooms.filter(r=> (r.members||[]).includes(req.userId) && !isDmRoomId(r.id, req.userId));
  const validIds = new Set(candidateRooms.map(r=>r.id));
  const normalized = normalizeRoomOrderInput(req.body && req.body.order);
  const filtered = normalized.filter(id=> validIds.has(id));
  user.roomOrder = filtered;
  writeDB(db);
  res.json({ order: filtered });
});

// get room minimal info by id (name/icon) if requester is a member or has an invite for it
app.get('/api/rooms/:id', authMiddleware, (req,res)=>{
  const db = readDB();
  const room = db.rooms.find(r=>r.id===req.params.id);
  if(!room) return res.status(404).json({ error:'not found' });
  const isMember = (room.members||[]).includes(req.userId);
  const hasInvite = db.roomInvites.some(i=>i.roomId===room.id && i.to===req.userId);
  if(!isMember && !hasInvite) return res.status(403).json({ error:'not allowed' });
  // return minimal, non-sensitive information
  const out = { id: room.id, name: room.name || null, icon: room.icon || null };
  res.json({ room: out });
});

// respond to a room invite (accept or decline)
app.post('/api/room-invites/respond', authMiddleware, (req,res)=>{
  const { inviteId, accept } = req.body;
  const db = readDB();
  const inv = db.roomInvites.find(i=>i.id===inviteId);
  if(!inv) return res.status(404).json({ error: 'invite not found' });
  if(inv.to !== req.userId) return res.status(403).json({ error: 'not your invite' });
  if(accept){
    const room = db.rooms.find(r=>r.id===inv.roomId);
    if(room){
      room.members = room.members || [];
      if(!room.members.includes(req.userId)){
        room.members.push(req.userId);
        const systemMessage = createMembershipSystemMessage(db, room, req.userId, 'member-joined');
        db.roomInvites = db.roomInvites.filter(i=>i.id!==inviteId);
        writeDB(db);
        if(systemMessage){
          const changedUsers = applyUnreadForMessage(db, systemMessage, req.userId);
          try{ io && io.to(room.id).emit('message', systemMessage); }catch(e){}
          emitUnreadSummaryToUsers(changedUsers, db);
        }
        return res.json({ ok:true });
      }
    }
  }
  db.roomInvites = db.roomInvites.filter(i=>i.id!==inviteId);
  writeDB(db);
  res.json({ ok:true });
});

app.post('/api/rooms/:id/invite', authMiddleware, (req,res)=>{
  const { uuid } = req.body; // user to invite
  const db = readDB();
  const room = db.rooms.find(r=>r.id===req.params.id);
  if(!room) return res.status(404).json({ error:'room not found' });
  // create invite
  db.roomInvites.push({ id: uuidv4(), roomId: room.id, from: req.userId, to: uuid });
  writeDB(db);
  if(uuid){ emitRoomInviteNotification(db, req.userId, uuid, room); }
  res.json({ ok:true });
});

app.post('/api/rooms/:id/update', authMiddleware, (req,res)=>{
  const db = readDB();
  const room = db.rooms.find(r=>r.id===req.params.id);
  if(!room) return res.status(404).json({ error:'room not found' });
  const previousMembers = Array.isArray(room.members) ? room.members.map(memberId => String(memberId || '').trim()).filter(Boolean) : [];
  const previousMemberSet = new Set(previousMembers);
  const payloadKeys = Object.keys(req.body || {});
  const requestedMembers = Array.isArray(req.body?.members)
    ? req.body.members.map(memberId => typeof memberId === 'string' ? memberId.trim() : '').filter(Boolean)
    : null;
  const groupMemberCanEditSharedSettings = isGroupChatRoomForUser(room, req.userId)
    && payloadKeys.length > 0
    && payloadKeys.every(key => ['name', 'icon', 'background', 'banner'].includes(key));
  const groupMemberCanAddMembers = isGroupChatRoomForUser(room, req.userId)
    && payloadKeys.length === 1
    && payloadKeys[0] === 'members'
    && Array.isArray(requestedMembers)
    && previousMembers.every(memberId => requestedMembers.includes(memberId));
  if(!room.admins.includes(req.userId) && !groupMemberCanEditSharedSettings && !groupMemberCanAddMembers) return res.status(403).json({ error:'not admin' });
  if(!Array.isArray(room.roles)) room.roles = [];
  ensureRoomHasAdminRole(room);
  if(!room.roleColors || typeof room.roleColors !== 'object') room.roleColors = {};
  if(!room.roleAssignments || typeof room.roleAssignments !== 'object') room.roleAssignments = {};
  const { name, channels, admins, icon, members, banner, roles, roleAssignments, roleColors, notificationChannel } = req.body;
  if(name!==undefined) room.name = name;
  if(channels!==undefined) room.channels = sanitizeIncomingChannels(channels, room.channels);
  if(admins!==undefined){
    if(Array.isArray(admins)){
      room.admins = Array.from(new Set(admins.map(value => typeof value === 'string' ? value.trim() : '').filter(Boolean)));
    }else{
      room.admins = [];
    }
  }
  if(icon!==undefined) room.icon = icon;
  if(Object.prototype.hasOwnProperty.call(req.body, 'background')) room.background = req.body.background || null;
  if(Object.prototype.hasOwnProperty.call(req.body, 'notificationChannel')){
    room.notificationChannel = normalizeRoomNotificationChannel(room, notificationChannel, req.userId);
  }
  // persist banner URL when provided by admin
  if(banner!==undefined) room.banner = banner;
  // allow admins to update room membership (used for kicking users)
  if(members!==undefined && Array.isArray(members)) room.members = members;
  if(Array.isArray(roles)){
    const cleanedRoles = Array.from(new Set(roles.map(r=> typeof r === 'string' ? r.trim() : '').filter(Boolean)));
    if(!cleanedRoles.includes(ADMIN_ROLE_NAME)) cleanedRoles.unshift(ADMIN_ROLE_NAME);
    room.roles = cleanedRoles;
    // drop assignments referencing removed roles
    Object.keys(room.roleAssignments).forEach(memberId=>{
      const assignments = Array.isArray(room.roleAssignments[memberId]) ? room.roleAssignments[memberId] : [];
      const filtered = assignments.filter(roleName => cleanedRoles.includes(roleName));
      if(filtered.length) room.roleAssignments[memberId] = filtered;
      else delete room.roleAssignments[memberId];
    });
    const validRoleSet = new Set(cleanedRoles);
    Object.keys(room.roleColors).forEach(roleName=>{
      if(!validRoleSet.has(roleName)) delete room.roleColors[roleName];
    });
  }
  if(roleAssignments && typeof roleAssignments === 'object'){
    const nextAssignments = {};
    const validRoles = new Set(room.roles || []);
    Object.entries(roleAssignments).forEach(([memberId, value])=>{
      if(typeof memberId !== 'string') return;
      if(!Array.isArray(value)) return;
      const cleaned = Array.from(new Set(value.map(r=> typeof r === 'string' ? r.trim() : '').filter(roleName => roleName && validRoles.has(roleName))));
      if(cleaned.length) nextAssignments[memberId] = cleaned;
    });
    room.roleAssignments = nextAssignments;
  }
  if(roleColors && typeof roleColors === 'object'){
    const validRoles = new Set(room.roles || []);
    const cleanedColors = {};
    Object.entries(roleColors).forEach(([roleName, colorValue])=>{
      if(typeof roleName !== 'string') return;
      if(!validRoles.has(roleName)) return;
      const color = sanitizeRoleColor(typeof colorValue === 'string' ? colorValue : String(colorValue || ''));
      if(color) cleanedColors[roleName] = color;
    });
    room.roleColors = cleanedColors;
  }else if(Array.isArray(roles)){
    const validRoles = new Set(room.roles || []);
    Object.keys(room.roleColors).forEach(roleName=>{
      if(!validRoles.has(roleName)) delete room.roleColors[roleName];
    });
  }
  if(Array.isArray(room.members)){
    const memberSet = new Set(room.members.map(m=> String(m)));
    Object.keys(room.roleAssignments).forEach(memberId=>{
      if(!memberSet.has(memberId)) delete room.roleAssignments[memberId];
    });
  }
  const joinedSystemMessages = [];
  if(members!==undefined && Array.isArray(members) && previousMemberSet.size > 0 && Array.isArray(room.members)){
    const emittedMemberIds = new Set();
    room.members.forEach(memberId=>{
      const normalizedMemberId = String(memberId || '').trim();
      if(!normalizedMemberId || previousMemberSet.has(normalizedMemberId) || emittedMemberIds.has(normalizedMemberId)) return;
      emittedMemberIds.add(normalizedMemberId);
      const systemMessage = createMembershipSystemMessage(db, room, normalizedMemberId, 'member-joined');
      if(systemMessage) joinedSystemMessages.push(systemMessage);
    });
  }
  if(Array.isArray(channels)){
    room.notificationChannel = normalizeRoomNotificationChannel(room, room.notificationChannel, req.userId);
    const prefs = Array.isArray(db.roomPrefs) ? db.roomPrefs : [];
    prefs.forEach(pref=>{
      if(!pref || pref.roomId !== room.id) return;
      pref.notificationChannel = normalizeRoomNotificationChannel(room, pref.notificationChannel, pref.userId);
    });
  }
  syncRoomAdminState(room);
  writeDB(db);
  if(joinedSystemMessages.length){
    const changedUsers = new Set();
    joinedSystemMessages.forEach(systemMessage=>{
      const unreadUsers = applyUnreadForMessage(db, systemMessage, systemMessage.author || req.userId);
      (Array.isArray(unreadUsers) ? unreadUsers : []).forEach(userId=> changedUsers.add(userId));
      try{ io && io.to(room.id).emit('message', systemMessage); }catch(e){}
    });
    emitUnreadSummaryToUsers(Array.from(changedUsers), db);
  }
  res.json({ room });
});

app.post('/api/rooms/:id/leave', authMiddleware, (req,res)=>{
  const db = readDB();
  const room = db.rooms.find(r=>r.id===req.params.id);
  if(!room) return res.status(404).json({ error:'room not found' });
  room.members = Array.isArray(room.members) ? room.members : [];
  room.admins = Array.isArray(room.admins) ? room.admins : [];
  if(!room.members.includes(req.userId)) return res.status(403).json({ error:'not a member' });
  const isGroupChat = isGroupChatRoomForUser(room, req.userId);
  if(!isGroupChat && room.admins.includes(req.userId) && room.admins.length === 1){
    return res.status(400).json({ error:'A room cannot be wtihout an owner. Please set another user as admin before leaving.' });
  }
  room.members = room.members.filter(memberId=>memberId !== req.userId);
  room.admins = room.admins.filter(memberId=>memberId !== req.userId);
  if(room.roleAssignments && typeof room.roleAssignments === 'object') delete room.roleAssignments[req.userId];
  db.roomPrefs = Array.isArray(db.roomPrefs) ? db.roomPrefs.filter(pref=> !(pref.roomId === room.id && pref.userId === req.userId)) : [];
  if(isGroupChat && room.members.length === 0){
    removeRoomArtifacts(db, room.id);
    writeDB(db);
    return res.json({ ok:true, deleted:true, roomId: room.id });
  }
  const systemMessage = createMembershipSystemMessage(db, room, req.userId, 'member-left');
  syncRoomAdminState(room);
  writeDB(db);
  if(systemMessage){
    const changedUsers = applyUnreadForMessage(db, systemMessage, req.userId);
    try{ io && io.to(room.id).emit('message', systemMessage); }catch(e){}
    emitUnreadSummaryToUsers(changedUsers, db);
  }
  return res.json({ ok:true, deleted:false, room });
});

// Delete a room (admin only). Removes room, its messages, invites referencing it.
app.delete('/api/rooms/:id', authMiddleware, (req,res)=>{
  const db = readDB();
  const room = db.rooms.find(r=>r.id===req.params.id);
  if(!room) return res.status(404).json({ error: 'room not found' });
  if(!room.admins.includes(req.userId)) return res.status(403).json({ error: 'not admin' });
  removeRoomArtifacts(db, room.id);
  writeDB(db);
  res.json({ ok:true });
});

// Messages: save and fetch by room
app.post('/api/messages', authMiddleware, (req,res)=>{
  const { roomId, channel } = req.body || {};
  const attachments = Array.isArray(req.body?.attachments) ? req.body.attachments : [];
  const text = typeof req.body?.text === 'string' ? req.body.text : '';
  if(!roomId || (!text && attachments.length === 0)) return res.status(400).json({ error: 'message_empty' });
  const db = readDB();
  // allow posting into existing rooms; if the room doesn't exist but the roomId
  // looks like a DM key (user1:user2) create a lightweight DM room on the fly
  let room = db.rooms.find(r=>r.id===roomId);
  if(!room){
    try{
      if(typeof roomId === 'string' && roomId.includes(':')){
        const parts = roomId.split(':').map(s=>s.trim()).filter(Boolean);
        if(parts.length === 2){
          // create DM room with the two participants if caller is one of them
          if(parts.includes(req.userId)){
            const other = parts.find(p=>p!==req.userId);
            const newRoom = { id: roomId, name: null, channels: [{ channel: 'dm', name: 'dm', type: 'text' }], admins: Array.from(new Set([req.userId, other])), icon: null, members: [req.userId, other] };
            db.rooms.push(newRoom);
            room = newRoom;
            writeDB(db);
          }
        }
      }
    }catch(e){ /* ignore and fallthrough to 404 below */ }
  }
  if(!room) return res.status(404).json({ error:'room not found' });
  const isDM = isDmRoomId(roomId, req.userId);
  const roomChannels = Array.isArray(room.channels) ? room.channels : [];
  let resolvedChannel = (typeof channel === 'string' && channel.trim()) ? channel.trim() : null;
  if(isDM){
    resolvedChannel = 'dm';
  }else{
    if(resolvedChannel){
      const match = roomChannels.find(ch=>ch && ch.channel === resolvedChannel)
        || roomChannels.find(ch=>ch && ch.name === resolvedChannel);
      resolvedChannel = match ? match.channel : null;
    }
    if(!resolvedChannel){
      resolvedChannel = roomChannels[0]?.channel || null;
    }
    if(!resolvedChannel){
      return res.status(400).json({ error: 'channel not found' });
    }
    const targetChannelMeta = roomChannels.find(ch=> ch && ch.channel === resolvedChannel);
    if(targetChannelMeta && targetChannelMeta.type === 'voice'){
      return res.status(400).json({ error: 'voice_channel_no_text' });
    }
  }
  const safeReplyTo = (typeof req.body?.replyTo === 'string' && req.body.replyTo.trim().length) ? req.body.replyTo.trim() : null;
  const msg = createMessageRecord({ roomId, channel: resolvedChannel, text, attachments, replyTo: safeReplyTo, author: req.userId });
  db.messages.push(msg);
  const changedUsers = applyUnreadForMessage(db, msg, req.userId);
  writeDB(db);
  try{ io && io.to(roomId).emit('message', msg); }catch(e){}
  emitUnreadSummaryToUsers(changedUsers, db);
  notifyUsersOfMessage(db, msg, req.userId);
  res.json({ msg, action: 'create' });
});

app.post('/api/messages/:id/reactions', authMiddleware, (req,res)=>{
  const { emoji, action } = req.body || {};
  const messageId = req.params.id;
  const result = updateMessageReaction(messageId, emoji, req.userId, action === 'remove' ? 'remove' : 'add');
  if(!result || !result.payload) return res.status(404).json({ error: 'message not found or invalid emoji' });
  if(result.changed && result.payload.roomId){
    try{ io && io.to(result.payload.roomId).emit('reaction:update', result.payload); }catch(e){}
  }
  res.json({ ok:true, reaction: result.payload });
});

app.post('/api/messages/:id/edit', authMiddleware, (req,res)=>{
  const newText = typeof req.body?.text === 'string' ? req.body.text : '';
  if(!newText || !newText.trim()) return res.status(400).json({ error: 'edit_message_empty' });
  const db = readDB();
  const msg = db.messages.find(m=>m.id === req.params.id);
  if(!msg) return res.status(404).json({ error: 'message not found' });
  if(msg.author !== req.userId) return res.status(403).json({ error: 'forbidden' });
  if(msg.deleted) return res.status(400).json({ error: 'message deleted' });
  msg.text = newText;
  msg.edited = true;
  msg.editedTs = Date.now();
  writeDB(db);
  try{ io && io.to(msg.roomId).emit('message:update', msg); }catch(e){}
  res.json({ msg });
});

app.delete('/api/messages/:id', authMiddleware, (req,res)=>{
  const db = readDB();
  const msg = db.messages.find(m=>m.id === req.params.id);
  if(!msg) return res.status(404).json({ error: 'message not found' });
  if(msg.author !== req.userId) return res.status(403).json({ error: 'forbidden' });
  if(!msg.deleted){
    msg.deleted = true;
    msg.deletedBy = req.userId;
    msg.deletedTs = Date.now();
    msg.text = '';
    msg.attachments = [];
    msg.reactions = {};
    writeDB(db);
  }else{
    writeDB(db);
  }
  try{ io && io.to(msg.roomId).emit('message:update', msg); }catch(e){}
  res.json({ msg });
});

app.get('/api/messages', authMiddleware, (req,res)=>{
  const { roomId } = req.query;
  const channelRaw = (typeof req.query.channel === 'string' && req.query.channel.trim()) ? req.query.channel.trim() : null;
  const limitRaw = parseInt(req.query.limit, 10);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), MAX_MESSAGE_LIMIT) : DEFAULT_HISTORY_LIMIT;
  const beforeTsNum = Number(req.query.beforeTs);
  const beforeTs = Number.isFinite(beforeTsNum) ? beforeTsNum : null;
  const db = readDB();
  if(roomId){
    // only return messages for rooms the requester is a member of
    const room = db.rooms.find(r=>r.id===roomId);
    // allow DM-style roomIds like 'a:b' if requester is one of the parts
    const isDM = typeof roomId === 'string' && roomId.includes(':') && roomId.split(':').map(s=>s.trim()).includes(req.userId);
    const isMember = room && (room.members||[]).includes(req.userId);
    if(!isMember && !isDM){
      // return empty list rather than exposing other rooms' messages
      return res.json({ messages: [], hasMore: false, nextCursor: null });
    }
    let resolvedChannel = channelRaw;
    if(resolvedChannel && resolvedChannel !== 'dm' && room){
      const roomChannels = Array.isArray(room.channels) ? room.channels : [];
      const match = roomChannels.find(ch=>ch && (ch.channel === resolvedChannel || ch.name === resolvedChannel));
      resolvedChannel = match ? match.channel : null;
    }
    let filtered = db.messages.filter(m=>{
      if(!m || m.roomId !== roomId) return false;
      if(!resolvedChannel) return true;
      const msgChannel = m.channel || '';
      if(msgChannel === resolvedChannel) return true;
      if(resolvedChannel === 'dm' && !msgChannel) return true;
      return false;
    });
    filtered.sort((a,b)=> (Number(a.ts||0) - Number(b.ts||0)));
    let working = filtered;
    if(beforeTs !== null){
      working = filtered.filter(m=> Number(m.ts||0) < beforeTs);
    }
    const slice = working.slice(-limit);
    const hasMore = working.length > slice.length;
    const nextCursor = slice.length ? (slice[0].ts || null) : null;
    return res.json({ messages: slice, hasMore, nextCursor });
  }
  // if no roomId provided, return only recent messages for rooms the user is a member of
  const roomsForUser = db.rooms.filter(r => (r.members||[]).includes(req.userId)).map(r=>r.id);
  const messages = collectRecentMessages(db, roomsForUser, limit);
  res.json({ messages, hasMore: false, nextCursor: null });
});

// Blogs: only friends can see
function canViewBlog(db, blogId, userId){
  if(!db || !blogId || !userId) return null;
  const blog = db.blogs.find(b=>b.id===blogId);
  if(!blog) return null;
  if(!Array.isArray(blog.hearts)) blog.hearts = [];
  const user = db.users.find(u=>u.uuid===userId);
  if(!user) return null;
  user.friends = user.friends || [];
  if(blog.author === userId) return blog;
  if(user.friends.includes(blog.author)) return blog;
  return null;
}

function syncBlogCommentCount(db, blog){
  if(!db || !blog || !blog.id) return 0;
  db.blogComments = db.blogComments || [];
  const count = db.blogComments.reduce((total, comment)=> total + (comment && comment.blogId === blog.id ? 1 : 0), 0);
  blog.commentsCount = count;
  return count;
}

function findBlogCommentWithBlog(db, commentId){
  db.blogComments = db.blogComments || [];
  const comment = db.blogComments.find(entry=>entry && entry.id === commentId);
  if(!comment) return { comment: null, blog: null };
  const blog = (db.blogs || []).find(entry=>entry && entry.id === comment.blogId) || null;
  return { comment, blog };
}

function collectBlogCommentDescendantIds(db, blogId, parentId){
  const descendants = new Set();
  const queue = [parentId];
  const comments = Array.isArray(db.blogComments) ? db.blogComments : [];
  while(queue.length){
    const currentId = queue.shift();
    comments.forEach(comment=>{
      if(!comment || comment.blogId !== blogId || comment.replyTo !== currentId || descendants.has(comment.id)) return;
      descendants.add(comment.id);
      queue.push(comment.id);
    });
  }
  return descendants;
}

function serializeBlogForClient(db, blog){
  if(!blog) return null;
  if(!Array.isArray(blog.hearts)) blog.hearts = [];
  const commentsCount = syncBlogCommentCount(db, blog);
  return Object.assign({}, blog, { commentsCount });
}

app.post('/api/blogs', authMiddleware, (req,res)=>{
  const { title, markdown, attachments=[] } = req.body;
  const db = readDB();
  db.blogComments = db.blogComments || [];
  const blog = { id: uuidv4(), author: req.userId, title, markdown, attachments, ts: Date.now(), hearts: [], commentsCount: 0, editedTs: null };
  db.blogs.push(blog);
  writeDB(db);
  emitBlogPostNotifications(db, blog);
  res.json({ blog: serializeBlogForClient(db, blog) });
});

app.post('/api/blogs/:blogId/edit', authMiddleware, (req,res)=>{
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const markdown = typeof req.body?.markdown === 'string' ? req.body.markdown : '';
  if(!title) return res.status(400).json({ error: 'missing title' });
  const db = readDB();
  db.blogComments = db.blogComments || [];
  const blog = db.blogs.find(entry=>entry.id === req.params.blogId);
  if(!blog) return res.status(404).json({ error: 'blog not found' });
  if(blog.author !== req.userId) return res.status(403).json({ error: 'forbidden' });
  blog.title = title;
  blog.markdown = markdown;
  blog.editedTs = Date.now();
  writeDB(db);
  res.json({ blog: serializeBlogForClient(db, blog) });
});

app.get('/api/blogs', authMiddleware, (req,res)=>{
  const db = readDB();
  db.blogComments = db.blogComments || [];
  // return only blogs from friends for this prototype we'll treat all users as allowed only if they're friends
  const friends = db.users.find(u=>u.uuid===req.userId).friends || [];
  const blogs = db.blogs
    .filter(b=>friends.includes(b.author) || b.author===req.userId)
    .map(blog=> serializeBlogForClient(db, blog));
  writeDB(db);
  res.json({ blogs });
});

app.post('/api/blogs/:blogId/heart', authMiddleware, (req,res)=>{
  const db = readDB();
  const blog = canViewBlog(db, req.params.blogId, req.userId);
  if(!blog) return res.status(404).json({ error: 'blog not found' });
  if(!Array.isArray(blog.hearts)) blog.hearts = [];
  const idx = blog.hearts.indexOf(req.userId);
  if(idx >= 0){
    blog.hearts.splice(idx, 1);
  }else{
    blog.hearts.push(req.userId);
  }
  writeDB(db);
  res.json({ blogId: blog.id, hearts: blog.hearts.slice() });
});

app.delete('/api/blogs/:blogId', authMiddleware, (req,res)=>{
  const db = readDB();
  const blog = db.blogs.find(b=>b.id === req.params.blogId);
  if(!blog) return res.status(404).json({ error: 'blog not found' });
  if(blog.author !== req.userId) return res.status(403).json({ error: 'forbidden' });
  db.blogs = db.blogs.filter(b=>b.id !== blog.id);
  db.blogComments = (db.blogComments || []).filter(c=>c.blogId !== blog.id);
  writeDB(db);
  res.json({ ok:true, blogId: blog.id });
});

app.get('/api/blogs/:blogId/comments', authMiddleware, (req,res)=>{
  const db = readDB();
  db.blogComments = db.blogComments || [];
  const blog = canViewBlog(db, req.params.blogId, req.userId);
  if(!blog) return res.status(404).json({ error: 'blog not found' });
  const comments = db.blogComments.filter(c=>c.blogId === blog.id).sort((a,b)=>a.ts - b.ts);
  res.json({ comments });
});

app.post('/api/blogs/:blogId/comments', authMiddleware, (req,res)=>{
  const db = readDB();
  db.blogComments = db.blogComments || [];
  const blog = canViewBlog(db, req.params.blogId, req.userId);
  if(!blog) return res.status(404).json({ error: 'blog not found' });
  const text = (req.body && req.body.text) ? String(req.body.text).trim() : '';
  const attachments = Array.isArray(req.body?.attachments)
    ? req.body.attachments
        .map(entry=>({
          name: entry && entry.name ? String(entry.name) : '',
          url: entry && entry.url ? String(entry.url) : '',
          type: entry && entry.type ? String(entry.type) : ''
        }))
        .filter(entry=>entry.url)
    : [];
  if(!text && !attachments.length) return res.status(400).json({ error: 'missing text' });
  const replyToRaw = req.body && req.body.replyTo ? String(req.body.replyTo).trim() : '';
  let replyTo = null;
  if(replyToRaw){
    const parentComment = db.blogComments.find(comment=>comment && comment.id === replyToRaw && comment.blogId === blog.id);
    if(!parentComment) return res.status(400).json({ error: 'invalid reply target' });
    replyTo = parentComment.id;
  }
  const comment = { id: uuidv4(), blogId: blog.id, author: req.userId, text, attachments, replyTo, ts: Date.now() };
  db.blogComments.push(comment);
  blog.commentsCount = Number(blog.commentsCount || 0) + 1;
  writeDB(db);
  emitBlogCommentNotification(db, blog, comment);
  res.json({ comment, commentsCount: blog.commentsCount });
});

app.post('/api/blog-comments/:commentId/edit', authMiddleware, (req,res)=>{
  const db = readDB();
  const { comment, blog } = findBlogCommentWithBlog(db, req.params.commentId);
  if(!comment || !blog || !canViewBlog(db, blog.id, req.userId)) return res.status(404).json({ error: 'comment not found' });
  if(comment.author !== req.userId) return res.status(403).json({ error: 'forbidden' });
  if(comment.deleted) return res.status(400).json({ error: 'comment deleted' });
  const text = req.body && typeof req.body.text === 'string' ? req.body.text.trim() : '';
  const attachments = Array.isArray(comment.attachments) ? comment.attachments.filter(entry=>entry && entry.url) : [];
  if(!text && !attachments.length) return res.status(400).json({ error: 'missing text' });
  comment.text = text;
  comment.editedTs = Date.now();
  writeDB(db);
  res.json({ comment });
});

app.delete('/api/blog-comments/:commentId', authMiddleware, (req,res)=>{
  const db = readDB();
  const { comment, blog } = findBlogCommentWithBlog(db, req.params.commentId);
  if(!comment || !blog || !canViewBlog(db, blog.id, req.userId)) return res.status(404).json({ error: 'comment not found' });
  if(comment.author !== req.userId) return res.status(403).json({ error: 'forbidden' });
  if(!comment.deleted){
    comment.deleted = true;
    comment.deletedTs = Date.now();
    comment.editedTs = null;
    comment.text = '';
    comment.attachments = [];
    comment.reactions = {};
  }
  const commentsCount = syncBlogCommentCount(db, blog);
  writeDB(db);
  res.json({ ok: true, comment, commentsCount });
});

app.post('/api/blog-comments/:commentId/react', authMiddleware, (req,res)=>{
  const db = readDB();
  const { comment, blog } = findBlogCommentWithBlog(db, req.params.commentId);
  if(!comment || !blog || !canViewBlog(db, blog.id, req.userId)) return res.status(404).json({ error: 'comment not found' });
  if(comment.deleted) return res.status(400).json({ error: 'comment deleted' });
  const emoji = typeof req.body?.emoji === 'string' && req.body.emoji.trim() ? req.body.emoji.trim() : '❤️';
  if(emoji.length > 16) return res.status(400).json({ error: 'invalid reaction' });
  const reactions = comment.reactions && typeof comment.reactions === 'object' ? comment.reactions : {};
  const users = Array.isArray(reactions[emoji]) ? reactions[emoji].map(String) : [];
  if(users.includes(req.userId)){
    reactions[emoji] = users.filter(userId=>userId !== req.userId);
    if(!reactions[emoji].length) delete reactions[emoji];
  }else{
    reactions[emoji] = users.concat(req.userId);
  }
  comment.reactions = reactions;
  writeDB(db);
  res.json({ comment });
});

// Upload endpoint: accept a single file and return a URL to the saved file
app.post('/api/upload', authMiddleware, (req, res)=>{
  upload.single('file')(req, res, function(err){
    if(err){ return res.status(400).json({ error: String(err.message || err) }); }
    if(!req.file){ return res.status(400).json({ error: 'no file' }); }
    try{
      const uploaded = persistUploadedFile(req.file, req.userId);
      if(uploaded.error) return res.status(400).json({ error: uploaded.error });
      res.json({
        url: uploaded.url,
        name: uploaded.name,
        type: uploaded.type,
        md5: uploaded.md5,
        deduplicated: uploaded.deduplicated
      });
    }catch(uploadError){
      res.status(500).json({ error: String(uploadError.message || uploadError) });
    }
  });
});

app.get('/api/upload-metadata', authMiddleware, async (req, res)=>{
  const filename = getUploadFilenameFromUrl(typeof req.query?.url === 'string' ? req.query.url : '');
  if(!filename) return res.status(400).json({ error: 'invalid upload url' });
  const db = readDB();
  const record = findUploadRecordByFilename(db, filename);
  if(!record) return res.status(404).json({ error: 'upload not found' });
  const filePath = path.join(UPLOAD_DIR, filename);
  let size = Number(record.size) || 0;
  if(!(size > 0)){
    try{ size = fs.statSync(filePath).size; }catch(e){ size = 0; }
  }
  const metadata = await getUploadAudioMetadata(record);
  res.json({
    url: record.url || `/uploads/${filename}`,
    originalName: record.originalName || filename,
    size,
    metadata
  });
});

// Friends
app.post('/api/friends/request', authMiddleware, (req,res)=>{
  const to = typeof req.body?.to === 'string' ? req.body.to.trim() : '';
  if(!to) return res.status(400).json({ error:'missing uuid' });
  if(to === req.userId) return res.status(400).json({ error:'cannot friend yourself' });
  const db = readDB();
  const fromUser = db.users.find(u=>u.uuid===req.userId);
  if(!fromUser) return res.status(404).json({ error:'user not found' });
  const toUser = db.users.find(u=>u.uuid===to);
  if(!toUser) return res.status(404).json({ error:'not found' });
  fromUser.friends = Array.isArray(fromUser.friends) ? fromUser.friends : [];
  if(fromUser.friends.includes(to)) return res.status(409).json({ error:'already friends' });
  const existingRequest = (db.friendRequests || []).find(f=>f.from===req.userId && f.to===to);
  if(existingRequest) return res.status(409).json({ error:'request already sent' });
  db.friendRequests.push({ id: uuidv4(), from: req.userId, to, ts: Date.now() });
  writeDB(db);
  if(to){ emitFriendRequestNotification(db, req.userId, to); }
  res.json({ ok:true });
});

app.get('/api/friends', authMiddleware, (req,res)=>{
  const db = readDB();
  const user = db.users.find(u=>u.uuid===req.userId);
  user.friends = user.friends || [];
  const incoming = db.friendRequests.filter(f=>f.to===req.userId);
  const outgoing = db.friendRequests.filter(f=>f.from===req.userId);
  const invites = db.roomInvites.filter(i=>i.to===req.userId);
  res.json({ uuid: user.uuid, friends: user.friends, incoming, outgoing, invites });
});

app.post('/api/friends.respond', authMiddleware, (req,res)=>{
  const { requestId, accept } = req.body;
  const db = readDB();
  const fr = db.friendRequests.find(f=>f.id===requestId);
  if(!fr) return res.status(404).json({ error:'not found' });
  if(fr.to!==req.userId) return res.status(403).json({ error:'not yours' });
  if(accept){
    const a = db.users.find(u=>u.uuid===fr.from);
    const b = db.users.find(u=>u.uuid===fr.to);
    a.friends = a.friends || []; b.friends = b.friends || [];
    if(!a.friends.includes(b.uuid)) a.friends.push(b.uuid);
    if(!b.friends.includes(a.uuid)) b.friends.push(a.uuid);
  }
  db.friendRequests = db.friendRequests.filter(f=>f.id!==requestId);
  writeDB(db);
  res.json({ ok:true });
});

app.post('/api/friends/unfriend', authMiddleware, (req,res)=>{
  const otherUuid = typeof req.body?.uuid === 'string' ? req.body.uuid.trim() : '';
  if(!otherUuid) return res.status(400).json({ error:'missing uuid' });
  const db = readDB();
  const user = db.users.find(u=>u.uuid===req.userId);
  if(!user) return res.status(404).json({ error:'user not found' });
  user.friends = Array.isArray(user.friends) ? user.friends.filter(uuid => uuid !== otherUuid) : [];
  const otherUser = db.users.find(u=>u.uuid===otherUuid);
  if(otherUser){
    otherUser.friends = Array.isArray(otherUser.friends) ? otherUser.friends.filter(uuid => uuid !== req.userId) : [];
  }
  writeDB(db);
  res.json({ ok:true });
});

// Settings update
app.post('/api/settings', authMiddleware, (req,res)=>{
  try{
  const { status, lang, profile, autoscroll, name, theme, membersPanelExpanded, showFriendProfileInDirectMessages, alwaysShowNavigationBar, notifySoundGlobal, notifySoundVolume, notifySoundCustomUrl, notifySoundCustomName, customFontUrl, customFontName, browserNotify, notifyBlogs, pinnedBlogs } = req.body;
    const db = readDB();
    const user = db.users.find(u=>u.uuid===req.userId);
    if(!user) return res.status(404).json({ error: 'user not found' });
    if(status!==undefined) user.status = status;
  if(lang!==undefined) user.lang = lang;
  // persist lastTimezone derived from client hints
  try{
    const tzLabel = deriveTimezoneFromSource(req.body || {});
    if(tzLabel) user.lastTimezone = tzLabel;
    else if(Object.prototype.hasOwnProperty.call(req.body || {}, 'lastTimezone') && !req.body.lastTimezone){
      user.lastTimezone = null;
    }
  }catch(e){}
    if(autoscroll!==undefined) user.autoscroll = !!autoscroll;
    if(profile!==undefined){
      user.profile = Object.assign(user.profile || {}, profile);
      if(Object.prototype.hasOwnProperty.call(profile, 'nameplate')){
        user.profile.nameplate = profile.nameplate ? String(profile.nameplate) : null;
      }
    }
    if(name!==undefined && typeof name === 'string' && name.trim()) user.name = name.trim();
    // expanded theme support (add new themes here as they are introduced)
  const allowedThemes = ['light','dark','forest','pico','lavender','cheeto','tropical','deep-ocean','crimson','haxx0r','lesbian','mlm','sakura'];
    if(theme!==undefined && allowedThemes.includes(theme)) user.theme = theme;
    // persist UI preferences (members panel) if provided
    if(typeof membersPanelExpanded !== 'undefined') user.membersPanelExpanded = !!membersPanelExpanded;
    if(typeof showFriendProfileInDirectMessages !== 'undefined') user.showFriendProfileInDirectMessages = !!showFriendProfileInDirectMessages;
    if(typeof alwaysShowNavigationBar !== 'undefined') user.alwaysShowNavigationBar = !!alwaysShowNavigationBar;
    if(typeof notifySoundGlobal !== 'undefined') user.notifySoundGlobal = !!notifySoundGlobal;
    if(typeof notifySoundVolume !== 'undefined'){
      const num = Number(notifySoundVolume);
      if(Number.isFinite(num)){
        const clamped = Math.min(1, Math.max(0, num));
        user.notifySoundVolume = clamped;
      }
    }
    if(typeof notifySoundCustomUrl !== 'undefined'){
      user.notifySoundCustomUrl = notifySoundCustomUrl ? String(notifySoundCustomUrl) : '';
    }
    if(typeof notifySoundCustomName !== 'undefined'){
      user.notifySoundCustomName = notifySoundCustomName ? String(notifySoundCustomName).slice(0,120) : '';
    }
    if(typeof customFontUrl !== 'undefined'){
      user.customFontUrl = customFontUrl ? String(customFontUrl) : '';
    }
    if(typeof customFontName !== 'undefined'){
      user.customFontName = customFontName ? String(customFontName).slice(0,120) : '';
    }
    if(typeof browserNotify !== 'undefined') user.notifyBrowserGlobal = !!browserNotify;
    if(typeof notifyBlogs !== 'undefined') user.notifyBlogs = !!notifyBlogs;
    if(typeof pinnedBlogs !== 'undefined'){
      user.pinnedBlogs = Array.isArray(pinnedBlogs)
        ? Array.from(new Set(pinnedBlogs.map(value=>typeof value === 'string' ? value.trim() : '').filter(Boolean))).slice(0, 500)
        : [];
    }
  // DND flag support
  if(typeof req.body.dnd !== 'undefined') user.dnd = !!req.body.dnd;
  writeDB(db);
  // reflect presence change immediately if DND or status changed
  broadcastPresence();
  notifyContactsProfileUpdated(user, db);
  return res.json({ user: sanitizeUserForClient(user) });
  }catch(err){
    console.error('settings update failed', err);
    return res.status(500).json({ error: 'settings update failed' });
  }
});

// Per-user, per-room settings (e.g., notifySound, notifyBrowser)
app.get('/api/room-settings/:id', authMiddleware, (req,res)=>{
  try{
    const db = readDB();
    const roomId = req.params.id;
    const list = db.roomPrefs || [];
    const room = (db.rooms || []).find(r=>r.id===roomId) || null;
    const pref = list.find(p=>p.userId===req.userId && p.roomId===roomId) || null;
    const storedDisable = pref && typeof pref.disableBackgrounds !== 'undefined' ? !!pref.disableBackgrounds : null;
    const out = {
      notifySound: pref ? (pref.notifySound !== false) : true,
      notifyBrowser: pref ? (pref.notifyBrowser !== false) : true,
      customBackground: pref ? (pref.customBackground || '') : '',
      disableBackgrounds: storedDisable !== null ? storedDisable : isDmRoomId(roomId, req.userId),
      notificationChannel: normalizeRoomNotificationChannel(room || roomId, pref ? pref.notificationChannel : '', req.userId)
    };
    return res.json({ settings: out });
  }catch(err){ return res.status(500).json({ error: 'failed' }); }
});

app.post('/api/room-settings/:id', authMiddleware, (req,res)=>{
  try{
    const { notifySound, notifyBrowser, customBackground, disableBackgrounds, notificationChannel } = req.body || {};
    const db = readDB();
    db.roomPrefs = db.roomPrefs || [];
    const roomId = req.params.id;
    const room = (db.rooms || []).find(r=>r.id===roomId) || null;
    let pref = db.roomPrefs.find(p=>p.userId===req.userId && p.roomId===roomId);
    const boolWithDefault = (value, fallback=true)=> (typeof value === 'undefined' ? fallback : !!value);
    if(!pref){
      pref = {
        userId: req.userId,
        roomId,
        notifySound: boolWithDefault(notifySound, true),
        notifyBrowser: boolWithDefault(notifyBrowser, true),
        customBackground: typeof customBackground === 'string' ? customBackground : '',
        disableBackgrounds: typeof disableBackgrounds === 'undefined' ? false : !!disableBackgrounds,
        notificationChannel: normalizeRoomNotificationChannel(room || roomId, notificationChannel, req.userId),
        _notifyExplicit: (typeof notifySound !== 'undefined') || (typeof notifyBrowser !== 'undefined')
      };
      db.roomPrefs.push(pref);
    }else{
      if(typeof notifySound !== 'undefined'){
        pref.notifySound = !!notifySound;
        pref._notifyExplicit = true;
      }
      if(typeof notifyBrowser !== 'undefined'){
        pref.notifyBrowser = !!notifyBrowser;
        pref._notifyExplicit = true;
      }
      if(Object.prototype.hasOwnProperty.call(req.body, 'customBackground')) pref.customBackground = typeof customBackground === 'string' ? customBackground : (customBackground ? String(customBackground) : '');
      if(Object.prototype.hasOwnProperty.call(req.body, 'disableBackgrounds')) pref.disableBackgrounds = !!disableBackgrounds;
      if(Object.prototype.hasOwnProperty.call(req.body, 'notificationChannel')) pref.notificationChannel = normalizeRoomNotificationChannel(room || roomId, notificationChannel, req.userId);
    }
    writeDB(db);
    return res.json({ ok:true, settings: {
      notifySound: pref.notifySound!==false,
      notifyBrowser: pref.notifyBrowser!==false,
      customBackground: pref.customBackground || '',
      disableBackgrounds: !!pref.disableBackgrounds,
      notificationChannel: pref.notificationChannel || normalizeRoomNotificationChannel(room || roomId, '', req.userId)
    }});
  }catch(err){ return res.status(500).json({ error: 'failed' }); }
});

// fallback to serve the configured web entry HTML
app.get('*', (req,res)=>{
  res.sendFile(path.join(FRONTEND_DIR, FRONTEND_ENTRY_FILE));
});

async function startServer(){
  await initializeDatabase();
  repairRoomPreferenceDefaults();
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

async function shutdownServer(signal){
  try{
    await closeNodeServer(redirectServer);
    await closeNodeServer(server);
    await dbStore.close();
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
