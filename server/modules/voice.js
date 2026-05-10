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

	function registerVoiceAccessToken(userId, displayName){
		cleanupExpiredVoiceTokens();
		const token = uuidv4();
		const expiresAt = Date.now() + voiceTokenTtlMs;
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
			const user = db.users.find(entry=>entry.uuid === req.userId);
			const displayName = (user && user.name) ? user.name : req.userId;
			const tokenInfo = registerVoiceAccessToken(req.userId, displayName);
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
		registerVoiceRoutes
	};
}

module.exports = {
	createVoiceService
};