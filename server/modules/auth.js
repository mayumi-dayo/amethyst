const { v4: uuidv4 } = require('uuid');
const bcrypt = require('bcryptjs');
const requestIp = require('request-ip');
const fetch = require('node-fetch');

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

function createSessionCookie(token, req, sessionCookieName, sessionCookieMaxAgeSeconds){
	const parts = [
		`${sessionCookieName}=${encodeURIComponent(token)}`,
		`Max-Age=${sessionCookieMaxAgeSeconds}`,
		'Path=/',
		'HttpOnly',
		'SameSite=Lax'
	];
	if(isSecureRequest(req)) parts.push('Secure');
	return parts.join('; ');
}

function createClearedSessionCookie(req, sessionCookieName){
	const parts = [
		`${sessionCookieName}=`,
		'Max-Age=0',
		'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
		'Path=/',
		'HttpOnly',
		'SameSite=Lax'
	];
	if(isSecureRequest(req)) parts.push('Secure');
	return parts.join('; ');
}

// A browser can send several cookies with the same name (e.g. a stale one from another path
// or an earlier deployment). Collect every value so a dead token can't shadow a live one.
function getSessionTokenCandidates(cookieHeader, sessionCookieName){
	if(!cookieHeader || typeof cookieHeader !== 'string') return [];
	const out = [];
	for(const part of cookieHeader.split(';')){
		const trimmed = part.trim();
		const sep = trimmed.indexOf('=');
		if(sep === -1 || trimmed.slice(0, sep).trim() !== sessionCookieName) continue;
		const raw = trimmed.slice(sep + 1).trim();
		let value = raw;
		try{ value = decodeURIComponent(raw); }catch(err){}
		if(value && !out.includes(value)) out.push(value);
	}
	return out;
}

function pickSessionToken(candidates, dbSnapshot){
	if(dbSnapshot){
		const valid = candidates.find(token => resolveSessionUserId(dbSnapshot, token));
		if(valid) return valid;
	}
	return candidates[0] || null;
}

function getSessionTokenFromRequest(req, sessionCookieName, dbSnapshot){
	return pickSessionToken(getSessionTokenCandidates(req && req.headers ? req.headers.cookie : '', sessionCookieName), dbSnapshot);
}

function getSessionTokenFromSocket(socket, sessionCookieName, dbSnapshot){
	const header = socket && socket.handshake && socket.handshake.headers ? socket.handshake.headers.cookie : '';
	return pickSessionToken(getSessionTokenCandidates(header, sessionCookieName), dbSnapshot);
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

function createAuthMiddleware(deps){
	const {
		readDB,
		sessionCookieName,
		broadcastPresence,
		getPresenceInterval,
		setPresenceInterval
	} = deps;
	return function authMiddleware(req,res,next){
		const db = readDB();
		const token = getSessionTokenFromRequest(req, sessionCookieName, db);
		if(!token) return res.status(401).json({ error: 'missing token' });
		const uid = resolveSessionUserId(db, token);
		if(!uid){
			// Tell the browser to drop the dead cookie so it can't keep shadowing a fresh login.
			res.setHeader('Set-Cookie', createClearedSessionCookie(req, sessionCookieName));
			return res.status(401).json({ error: 'invalid token' });
		}
		req.userId = uid;
		req.sessionToken = token;
		if(typeof getPresenceInterval === 'function' && typeof setPresenceInterval === 'function' && !getPresenceInterval()){
			try{ setPresenceInterval(setInterval(broadcastPresence, 60000)); }catch(err){}
		}
		broadcastPresence();
		next();
	};
}

function registerAuthRoutes(app, deps){
	const {
		authMiddleware,
		readDB,
		writeDB,
		sessionCookieName,
		sessionCookieMaxAgeSeconds,
		defaultHistoryLimit,
		collectRecentMessages,
		buildUnreadSummaryPayload
	} = deps;

	app.post('/api/login', async (req,res)=>{
		try{
			const { uuid, password, lang } = req.body || {};
			if(!uuid || !password) return res.status(400).json({ error: 'missing uuid/password' });
			const db = readDB();
			const user = db.users.find(entry=>entry.uuid === uuid);
			if(!user) return res.status(401).json({ error: 'uuid not found' });
			let passMatch = false;
			try{ passMatch = bcrypt.compareSync(password, user.password); }catch(err){ passMatch = false; }
			if(!passMatch && user.password === password){
				const hashed = bcrypt.hashSync(password, 10);
				user.password = hashed;
				writeDB(db);
				passMatch = true;
			}
			if(!passMatch) return res.status(401).json({ error: 'incorrect password' });
			const clientIp = requestIp.getClientIp(req) || req.headers['x-forwarded-for'] || req.connection.remoteAddress || '';
			try{
				// Bounded: a slow/blocked lookup must never hold the login request open.
				const response = await fetch(`http://ip-api.com/json/${clientIp}`, { timeout: 2000 });
				const info = await response.json();
				if(info && info.countryCode) user.lastCountry = info.countryCode;
			}catch(err){}
			try{
				const tzLabel = deriveTimezoneFromSource(req.body || {});
				if(tzLabel) user.lastTimezone = tzLabel;
			}catch(err){}
			if(!db.sessions || typeof db.sessions !== 'object') db.sessions = {};
			// Drop any dead session tokens this browser still presents.
			for(const stale of getSessionTokenCandidates(req.headers && req.headers.cookie, sessionCookieName)){
				if(!resolveSessionUserId(db, stale)) delete db.sessions[stale];
			}
			const token = uuidv4();
			db.sessions[token] = user.uuid;
			user.lang = lang || user.lang || 'en';
			writeDB(db);
			const roomIds = db.rooms.filter(room=>room.members && room.members.includes(user.uuid)).map(room=>room.id);
			const messages = typeof collectRecentMessages === 'function'
				? collectRecentMessages(db, roomIds, defaultHistoryLimit)
				: [];
			const unread = typeof buildUnreadSummaryPayload === 'function'
				? buildUnreadSummaryPayload(db, user.uuid)
				: { total: 0, rooms: {}, channels: {} };
			res.setHeader('Set-Cookie', createSessionCookie(token, req, sessionCookieName, sessionCookieMaxAgeSeconds));
			return res.json({ user: sanitizeUserForClient(user), messages, unread });
		}catch(err){
			console.error('login error', err);
			return res.status(500).json({ error: 'login failed' });
		}
	});

	app.post('/api/logout', (req,res)=>{
		try{
			const tokens = getSessionTokenCandidates(req.headers && req.headers.cookie, sessionCookieName);
			if(tokens.length){
				const db = readDB();
				let changed = false;
				for(const token of tokens){
					if(db.sessions && db.sessions[token]){ delete db.sessions[token]; changed = true; }
				}
				if(changed) writeDB(db);
			}
		}catch(err){
			console.warn('logout cleanup failed', err);
		}
		res.setHeader('Set-Cookie', createClearedSessionCookie(req, sessionCookieName));
		return res.json({ ok: true });
	});

	app.get('/api/uuid-exists/:uuid', (req,res)=>{
		try{
			const db = readDB();
			const exists = !!db.users.find(user=>user.uuid === req.params.uuid);
			return res.json({ exists });
		}catch(err){
			return res.status(500).json({ error: 'failed' });
		}
	});

	app.post('/api/register', (req,res)=>{
		const { name, uuid, password, lang } = req.body || {};
		if(!/^[-_A-Za-z0-9]+$/.test(uuid)) return res.status(400).json({ error: 'invalid uuid chars' });
		const db = readDB();
		if(db.users.find(user=>user.uuid === uuid)) return res.status(400).json({ error: 'uuid exists' });
		if(typeof password !== 'string' || password.length < 1) return res.status(400).json({ error: 'password_too_short' });
		const hashed = bcrypt.hashSync(password, 10);
		const user = {
			uuid,
			name,
			password: hashed,
			profile: { banner: null, photo: null, text: '', nameplate: null },
			status: '',
			lang: lang || 'en',
			lastCountry: null,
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
		if(!Array.isArray(db.users)) db.users = [];
		db.users.push(user);
		writeDB(db);
		res.json({ ok: true, user: sanitizeUserForClient(user) });
	});

	app.get('/api/me', authMiddleware, (req,res)=>{
		const db = readDB();
		const user = db.users.find(entry=>entry.uuid === req.userId);
		if(!user) return res.status(404).json({ error: 'not found' });
		const unread = typeof buildUnreadSummaryPayload === 'function'
			? buildUnreadSummaryPayload(db, req.userId)
			: { total: 0, rooms: {}, channels: {} };
		res.json({ user: sanitizeUserForClient(user), unread });
	});
}

module.exports = {
	createAuthMiddleware,
	createClearedSessionCookie,
	createSessionCookie,
	deriveTimezoneFromSource,
	getSessionTokenFromRequest,
	getSessionTokenFromSocket,
	getSessionTokenCandidates,
	parseCookieHeader,
	registerAuthRoutes,
	resolveSessionUserId,
	sanitizeUserForClient
};
