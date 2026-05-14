const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const WebSocket = require('ws');

const { resolveConfigPath } = require('./config');

function buildVoiceBridgeSocketOptions({ baseDir, url, caPath, rejectUnauthorized } = {}){
	if(typeof url !== 'string' || !/^wss:/i.test(url)) return {};
	const options = {};
	const resolvedCaPath = resolveConfigPath(baseDir, caPath);
	if(resolvedCaPath){
		options.ca = fs.readFileSync(resolvedCaPath);
	}
	if(typeof rejectUnauthorized === 'boolean'){
		options.rejectUnauthorized = rejectUnauthorized;
	}
	return options;
}

function createVoiceService(deps){
	const {
		baseDir,
		readDB,
		io,
		authMiddleware,
		voiceServerUrl,
		voiceServerSecret,
		voiceTokenTtlMs,
		voiceBridgeRetryMs,
		voiceServerCaPath,
		voiceServerRejectUnauthorized
	} = deps;

	const voiceBridgeSocketOptions = buildVoiceBridgeSocketOptions({
		baseDir,
		url: voiceServerUrl,
		caPath: voiceServerCaPath,
		rejectUnauthorized: voiceServerRejectUnauthorized === null ? undefined : voiceServerRejectUnauthorized
	});

	const pendingVoiceTokens = new Map();
	const roomVoiceParticipants = new Map();
	let voiceBridgeSocket = null;
	let voiceBridgeReady = false;
	let voiceBridgeReconnectTimer = null;
	let cleanupInterval = null;
	let stopped = false;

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
		}catch(err){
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

	function voiceParticipantMapKey(roomId, channelId){
		return `${roomId || ''}::${channelId || ''}`;
	}

	function emitVoiceParticipantsToRoom(roomId, channelId, participants){
		if(!io || !roomId || !channelId) return;
		try{ io.to(roomId).emit('voice:participants', { roomId, channelId, participants }); }catch(err){}
	}

	function storeVoiceParticipants(payload){
		if(!payload || !payload.roomId || !payload.channelId) return;
		const normalizedParticipants = Array.isArray(payload.participants)
			? payload.participants.map(entry=> ({
				userId: entry && entry.userId ? String(entry.userId) : '',
				displayName: entry && entry.displayName ? String(entry.displayName) : '',
				muted: !!(entry && entry.muted)
			})).filter(entry=> entry.userId)
			: [];
		const key = voiceParticipantMapKey(payload.roomId, payload.channelId);
		if(normalizedParticipants.length) roomVoiceParticipants.set(key, normalizedParticipants);
		else roomVoiceParticipants.delete(key);
		emitVoiceParticipantsToRoom(payload.roomId, payload.channelId, normalizedParticipants);
	}

	function emitCurrentVoiceParticipantsToSocket(socket, userId, dbSnapshot=null, options={}){
		if(!socket || !userId) return;
		const db = dbSnapshot || readDB();
		const requestedRoomId = options && options.roomId ? String(options.roomId) : '';
		const roomIds = new Set((db.rooms || []).filter(room=> Array.isArray(room.members) && room.members.includes(userId)).map(room=>room.id));
		roomVoiceParticipants.forEach((participants, key)=>{
			const separatorIndex = key.indexOf('::');
			const roomId = separatorIndex === -1 ? key : key.slice(0, separatorIndex);
			const channelId = separatorIndex === -1 ? '' : key.slice(separatorIndex + 2);
			if(!roomIds.has(roomId) || !channelId) return;
			if(requestedRoomId && roomId !== requestedRoomId) return;
			try{ socket.emit('voice:participants', { roomId, channelId, participants }); }catch(err){}
		});
	}

	function scheduleVoiceBridgeReconnect(){
		if(stopped || voiceBridgeReconnectTimer) return;
		voiceBridgeReconnectTimer = setTimeout(()=>{
			voiceBridgeReconnectTimer = null;
			connectVoiceBridge();
		}, voiceBridgeRetryMs);
	}

	function connectVoiceBridge(){
		if(stopped || !voiceServerUrl) return;
		if(voiceBridgeSocket && (voiceBridgeSocket.readyState === WebSocket.OPEN || voiceBridgeSocket.readyState === WebSocket.CONNECTING)) return;
		try{
			voiceBridgeSocket = new WebSocket(voiceServerUrl, voiceBridgeSocketOptions);
			voiceBridgeSocket.on('open', ()=>{
				voiceBridgeReady = false;
				sendVoiceBridge({ type: 'hello', role: 'main', secret: voiceServerSecret, serverTime: Date.now() });
			});
			voiceBridgeSocket.on('message', data=>{
				let payload = null;
				try{ payload = JSON.parse(data); }catch(err){ return; }
				if(!payload || typeof payload !== 'object') return;
				if(payload.type === 'hello-ack'){
					voiceBridgeReady = true;
					flushVoiceTokens();
					return;
				}
				if(payload.type === 'participants'){
					storeVoiceParticipants(payload);
				}
			});
			voiceBridgeSocket.on('close', ()=>{
				voiceBridgeSocket = null;
				voiceBridgeReady = false;
				scheduleVoiceBridgeReconnect();
			});
			voiceBridgeSocket.on('error', ()=>{
				voiceBridgeReady = false;
				try{ voiceBridgeSocket.close(); }catch(err){}
			});
		}catch(err){
			voiceBridgeSocket = null;
			voiceBridgeReady = false;
			scheduleVoiceBridgeReconnect();
		}
	}

	function registerVoiceAccessToken(userId, displayName, scope={}){
		cleanupExpiredVoiceTokens();
		const token = uuidv4();
		const expiresAt = Date.now() + voiceTokenTtlMs;
		const meta = {
			userId,
			displayName,
			expiresAt,
			roomId: scope.roomId || '',
			channelId: scope.channelId || ''
		};
		pendingVoiceTokens.set(token, meta);
		if(!voiceBridgeSocket || voiceBridgeSocket.readyState !== WebSocket.OPEN){
			connectVoiceBridge();
		}
		if(voiceBridgeReady){
			sendVoiceBridge({ type: 'register-token', token, userId, displayName, expiresAt, roomId: meta.roomId, channelId: meta.channelId });
		}
		return { token, expiresAt };
	}

	function registerVoiceRoutes(app){
		app.post('/api/voice/token', authMiddleware, (req, res)=>{
			if(!voiceServerUrl){
				return res.status(503).json({ error: 'voice_disabled' });
			}
			if(!voiceBridgeReady){
				connectVoiceBridge();
				return res.status(503).json({ error: 'voice_unavailable' });
			}
			const db = readDB();
			const roomId = typeof req.body?.roomId === 'string' ? req.body.roomId.trim() : '';
			const channelId = typeof req.body?.channelId === 'string' ? req.body.channelId.trim() : '';
			const room = (db.rooms || []).find(entry=>entry && entry.id === roomId);
			if(!room || !Array.isArray(room.members) || !room.members.includes(req.userId)){
				return res.status(403).json({ error: 'forbidden' });
			}
			const roomChannels = Array.isArray(room.channels) ? room.channels : [];
			const targetChannel = roomChannels.find(entry=> entry && (entry.channel === channelId || entry.id === channelId));
			if(!targetChannel || String(targetChannel.type || 'text').toLowerCase() !== 'voice'){
				return res.status(404).json({ error: 'voice_channel_not_found' });
			}
			const user = db.users.find(entry=>entry.uuid === req.userId);
			const displayName = (user && user.name) ? user.name : req.userId;
			const tokenInfo = registerVoiceAccessToken(req.userId, displayName, { roomId, channelId });
			res.json({ token: tokenInfo.token, expiresAt: tokenInfo.expiresAt, url: voiceServerUrl });
		});
	}

	function closeVoiceService(){
		stopped = true;
		voiceBridgeReady = false;
		if(voiceBridgeReconnectTimer){
			clearTimeout(voiceBridgeReconnectTimer);
			voiceBridgeReconnectTimer = null;
		}
		if(cleanupInterval){
			clearInterval(cleanupInterval);
			cleanupInterval = null;
		}
		if(voiceBridgeSocket){
			const socket = voiceBridgeSocket;
			voiceBridgeSocket = null;
			try{ socket.close(); }catch(err){}
		}
	}

	cleanupInterval = setInterval(cleanupExpiredVoiceTokens, voiceTokenTtlMs);

	return {
		closeVoiceService,
		connectVoiceBridge,
		emitCurrentVoiceParticipantsToSocket,
		registerVoiceRoutes
	};
}

module.exports = {
	createVoiceService
};