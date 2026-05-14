const requestIp = require('request-ip');
const fetch = require('node-fetch');

function createTelemetryService(deps){
	const {
		io,
		readDB,
		writeDB,
		isDmRoomId,
		deriveTimezoneFromSource,
		buildUnreadSummaryPayload,
		clearUnreadForConversation
	} = deps;

	const userSockets = new Map();
	const socketClientKinds = new Map();
	const typingStates = new Map();
	const socketFocusMap = new Map();
	const activeConversationsByUser = new Map();
	let presenceInterval = null;

	function conversationKey(roomId, channel){
		return `${roomId || ''}::${(typeof channel === 'string' && channel.trim()) ? channel.trim() : '__default__'}`;
	}

	function getSocketClientKind(socket){
		const rawKind = socket && socket.handshake && socket.handshake.query ? socket.handshake.query.clientKind : '';
		return rawKind === 'notificationdaemon' ? 'notificationdaemon' : 'app';
	}

	function getUserSocketIds(userId, { includeNotificationDaemons = true } = {}){
		const sockets = userSockets.get(userId);
		if(!sockets || !sockets.size) return [];
		return Array.from(sockets).filter(socketId=> includeNotificationDaemons || socketClientKinds.get(socketId) !== 'notificationdaemon');
	}

	function userHasForegroundSocket(userId){
		return getUserSocketIds(userId, { includeNotificationDaemons: false }).length > 0;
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
		return (userMap.get(conversationKey(roomId, channel)) || 0) > 0;
	}

	function userCanAccessRoom(roomId, userId){
		if(!roomId || !userId) return false;
		const db = readDB();
		const room = (db.rooms || []).find(entry=>entry && entry.id === roomId);
		if(room) return Array.isArray(room.members) && room.members.includes(userId);
		return typeof isDmRoomId === 'function' && isDmRoomId(roomId, userId);
	}

	function markUserActivity(userId){
		try{
			const db = readDB();
			const user = db.users.find(entry=>entry.uuid === userId);
			if(user){
				user.lastActivity = Date.now();
				writeDB(db);
			}
		}catch(err){}
	}

	function broadcastPresence(){
		try{
			const db = readDB();
			const now = Date.now();
			const presence = db.users.map(user=>{
				const connected = userHasForegroundSocket(user.uuid);
				const lastAct = user.lastActivity || 0;
				const idle = connected && ((now - lastAct) > 7 * 60 * 1000);
				const isDndActive = connected && !!user.dnd;
				let color = 'grey';
				if(isDndActive) color = 'red';
				else if(connected) color = idle ? 'yellow' : 'green';
				return { uuid: user.uuid, color, lastActivity: lastAct, dnd: isDndActive };
			});
			io.emit('presence:update', presence);
		}catch(err){}
	}

	function registerAuthenticatedSocket(socket, context){
		const { uid, clientKind, isNotificationDaemonSocket } = context;
		if(!isNotificationDaemonSocket){
			markUserActivity(uid);
			try{
				const clientIp = requestIp.getClientIp(socket.request) || socket.handshake.address || '';
				(async()=>{
					try{
						const response = await fetch(`http://ip-api.com/json/${clientIp}`);
						const info = await response.json();
						if(info){
							const db = readDB();
							const user = db.users.find(entry=>entry.uuid === uid);
							if(user){
								if(info.countryCode) user.lastCountry = info.countryCode;
								writeDB(db);
								try{ socket.emit('profile:update', { lastCountry: user.lastCountry || null, lastTimezone: user.lastTimezone || null }); }catch(err){}
							}
						}
					}catch(err){}
				})();
			}catch(err){}
			try{
				const tzLabel = deriveTimezoneFromSource(socket.handshake.query || {});
				if(tzLabel){
					const db = readDB();
					const user = db.users.find(entry=>entry.uuid === uid);
					if(user && user.lastTimezone !== tzLabel){
						user.lastTimezone = tzLabel;
						writeDB(db);
					}
				}
				const dbSnapshot = readDB();
				const userSnapshot = dbSnapshot.users.find(entry=>entry.uuid === uid);
				if(userSnapshot){
					try{ socket.emit('profile:update', { lastCountry: userSnapshot.lastCountry || null, lastTimezone: userSnapshot.lastTimezone || null }); }catch(err){}
				}
			}catch(err){}
		}
		socketClientKinds.set(socket.id, clientKind);
		userSockets.set(uid, (userSockets.get(uid) || new Set()).add(socket.id));
	}

	function attachTelemetrySocketHandlers(socket, context){
		const {
			uid,
			isNotificationDaemonSocket,
			emitUnreadSummaryToUser
		} = context;

		socket.on('join', roomId=>{
			if(isNotificationDaemonSocket) return;
			if(typeof roomId !== 'string' || !userCanAccessRoom(roomId, uid)){
				try{ socket.emit('join:error', { roomId, error: 'forbidden' }); }catch(err){}
				return;
			}
			socket.join(roomId);
			broadcastPresence();
		});

		socket.on('conversation:focus', (payload = {})=>{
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
			}catch(err){ console.warn('conversation:focus handler failed', err); }
		});

		socket.on('activity', ()=>{
			if(isNotificationDaemonSocket) return;
			markUserActivity(uid);
			broadcastPresence();
		});

		socket.on('typing:start', (data = {})=>{
			if(isNotificationDaemonSocket) return;
			const { roomId, channel } = data;
			if(!roomId || !channel) return;
			if(!userCanAccessRoom(roomId, uid)) return;
			const typingKey = `${roomId}::${channel}`;
			const currentState = typingStates.get(socket.id) || new Map();
			currentState.set(typingKey, { roomId, channel });
			typingStates.set(socket.id, currentState);
			socket.to(roomId).emit('typing:start', { uuid: uid, roomId, channel });
		});

		socket.on('typing:stop', (data = {})=>{
			if(isNotificationDaemonSocket) return;
			const { roomId, channel } = data;
			if(!roomId || !channel) return;
			if(!userCanAccessRoom(roomId, uid)) return;
			const typingKey = `${roomId}::${channel}`;
			const currentState = typingStates.get(socket.id);
			if(currentState){
				currentState.delete(typingKey);
				if(currentState.size === 0) typingStates.delete(socket.id);
			}
			socket.to(roomId).emit('typing:stop', { uuid: uid, roomId, channel });
		});

		socket.on('disconnect', ()=>{
			const sockets = userSockets.get(uid);
			if(sockets){
				sockets.delete(socket.id);
				if(sockets.size === 0) userSockets.delete(uid);
			}
			socketClientKinds.delete(socket.id);
			releaseSocketFocus(socket.id, uid);
			const typingMap = typingStates.get(socket.id);
			if(typingMap){
				typingMap.forEach(({ roomId, channel })=>{
					try{ socket.to(roomId).emit('typing:stop', { uuid: uid, roomId, channel }); }catch(err){}
				});
				typingStates.delete(socket.id);
			}
			if(!isNotificationDaemonSocket) broadcastPresence();
		});
	}

	return {
		attachTelemetrySocketHandlers,
		broadcastPresence,
		getPresenceInterval: ()=> presenceInterval,
		getSocketClientKind,
		getUserSocketIds,
		registerAuthenticatedSocket,
		setPresenceInterval: value=> { presenceInterval = value; },
		socketClientKinds,
		userHasActiveFocus,
		userSockets
	};
}

module.exports = {
	createTelemetryService
};
