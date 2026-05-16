const { v4: uuidv4 } = require('uuid');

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
		if(!id || byId.has(id)){
			id = uuidv4();
			updated = true;
		}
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

function ensureRoomHasAdminRole(room, adminRoleName){
	if(!room) return;
	if(!Array.isArray(room.roles)) room.roles = [];
	if(!room.roles.includes(adminRoleName)) room.roles.unshift(adminRoleName);
}

function ensureRoomAdminAssignments(room, adminRoleName){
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
			if(nextList.includes(adminRoleName)) derived.add(memberId);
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
		if(!current.includes(adminRoleName)) current.push(adminRoleName);
		assignments[normalized] = current;
	});
	room.admins = Array.from(derived);
}

function syncRoomAdminState(room, adminRoleName){
	if(!room) return;
	ensureRoomHasAdminRole(room, adminRoleName);
	ensureRoomAdminAssignments(room, adminRoleName);
}

function removeRoomArtifacts(db, roomId){
	if(!db || !roomId) return;
	db.messages = Array.isArray(db.messages) ? db.messages.filter(m=>m.roomId !== roomId) : [];
	db.roomInvites = Array.isArray(db.roomInvites) ? db.roomInvites.filter(i=>i.roomId !== roomId) : [];
	db.roomPrefs = Array.isArray(db.roomPrefs) ? db.roomPrefs.filter(pref=>pref.roomId !== roomId) : [];
	db.rooms = Array.isArray(db.rooms) ? db.rooms.filter(r=>r.id !== roomId) : [];
	pruneUnreadState(db, { roomIds: [roomId] });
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

function serverDmKey(a, b){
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

function getRoomSystemNotificationChannel(roomOrRoomId, userId=null){
	if(roomOrRoomId && typeof roomOrRoomId === 'object'){
		const configured = normalizeRoomNotificationChannel(roomOrRoomId, roomOrRoomId.notificationChannel, userId);
		if(configured) return configured;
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

function normalizeChannelKey(channel){
	if(typeof channel === 'string' && channel.trim()) return channel.trim();
	return '__default__';
}

function ensureUnreadStore(db){
	if(!db.unreadState || typeof db.unreadState !== 'object') db.unreadState = {};
	return db.unreadState;
}

function ensureUserUnreadEntry(db, userId){
	const store = ensureUnreadStore(db);
	if(!store[userId]) store[userId] = { rooms: {}, topbar: {} };
	if(!store[userId].rooms || typeof store[userId].rooms !== 'object') store[userId].rooms = {};
	if(!store[userId].topbar || typeof store[userId].topbar !== 'object') store[userId].topbar = {};
	return store[userId];
}

function incrementTopbarUnread(db, userId, key){
	if(!userId || !key) return false;
	const normalizedKey = String(key).trim();
	if(!normalizedKey) return false;
	const userEntry = ensureUserUnreadEntry(db, userId);
	userEntry.topbar[normalizedKey] = (Number(userEntry.topbar[normalizedKey]) || 0) + 1;
	return true;
}

function clearTopbarUnread(db, userId, key){
	if(!userId || !key) return false;
	const normalizedKey = String(key).trim();
	if(!normalizedKey) return false;
	const store = ensureUnreadStore(db);
	const userEntry = store[userId];
	if(!userEntry || !userEntry.topbar || typeof userEntry.topbar !== 'object') return false;
	if(!userEntry.topbar[normalizedKey]) return false;
	delete userEntry.topbar[normalizedKey];
	return true;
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

function getAllowedUnreadChannelKeysForRoom(room){
	const allowed = new Set();
	if(!room || typeof room !== 'object') return allowed;
	const roomId = typeof room.id === 'string' ? room.id.trim() : '';
	if(roomId.includes(':')){
		allowed.add('dm');
		allowed.add('__default__');
		return allowed;
	}
	const channels = Array.isArray(room.channels) ? room.channels : [];
	channels.forEach(channel=>{
		if(!channel || typeof channel !== 'object') return;
		const channelId = typeof channel.channel === 'string' && channel.channel.trim()
			? channel.channel.trim()
			: (typeof channel.id === 'string' && channel.id.trim() ? channel.id.trim() : '');
		if(channelId) allowed.add(channelId);
	});
	return allowed;
}

function pruneUnreadState(db, options={}){
	if(!db || typeof db !== 'object') return false;
	const store = ensureUnreadStore(db);
	const rooms = Array.isArray(db.rooms) ? db.rooms : [];
	const roomsById = new Map(rooms.map(room=> [typeof room?.id === 'string' ? room.id : '', room]));
	const targetUserIds = Array.isArray(options.userIds) && options.userIds.length
		? new Set(options.userIds.map(userId=> String(userId || '').trim()).filter(Boolean))
		: null;
	const targetRoomIds = Array.isArray(options.roomIds) && options.roomIds.length
		? new Set(options.roomIds.map(roomId=> String(roomId || '').trim()).filter(Boolean))
		: null;
	let changed = false;
	Object.entries(store).forEach(([userId, userEntry])=>{
		if(targetUserIds && !targetUserIds.has(userId)) return;
		if(!userEntry || typeof userEntry !== 'object') return;
		if(!userEntry.topbar || typeof userEntry.topbar !== 'object') userEntry.topbar = {};
		Object.keys(userEntry.topbar).forEach(topbarKey=>{
			const count = Number(userEntry.topbar[topbarKey]) || 0;
			if(count > 0){
				userEntry.topbar[topbarKey] = count;
				return;
			}
			delete userEntry.topbar[topbarKey];
			changed = true;
		});
		if(!userEntry || !userEntry.rooms || typeof userEntry.rooms !== 'object') return;
		Object.keys(userEntry.rooms).forEach(roomId=>{
			if(targetRoomIds && !targetRoomIds.has(roomId)) return;
			const room = roomsById.get(roomId);
			if(!room || !Array.isArray(room.members) || !room.members.includes(userId)){
				delete userEntry.rooms[roomId];
				changed = true;
				return;
			}
			const roomEntry = userEntry.rooms[roomId];
			if(!roomEntry || typeof roomEntry !== 'object'){
				delete userEntry.rooms[roomId];
				changed = true;
				return;
			}
			if(!roomEntry.channels || typeof roomEntry.channels !== 'object') roomEntry.channels = {};
			const allowedChannelKeys = getAllowedUnreadChannelKeysForRoom(room);
			Object.keys(roomEntry.channels).forEach(channelKey=>{
				const normalizedChannelKey = typeof channelKey === 'string' ? channelKey.trim() : '';
				if(!normalizedChannelKey || !allowedChannelKeys.has(normalizedChannelKey)){
					delete roomEntry.channels[channelKey];
					changed = true;
				}
			});
			let total = 0;
			Object.entries(roomEntry.channels).forEach(([channelKey, value])=>{
				const count = Number(value) || 0;
				if(count > 0){
					roomEntry.channels[channelKey] = count;
					total += count;
					return;
				}
				delete roomEntry.channels[channelKey];
				changed = true;
			});
			if(Number(roomEntry.total) !== total){
				roomEntry.total = total;
				changed = true;
			}
			if(total <= 0){
				delete userEntry.rooms[roomId];
				changed = true;
			}
		});
		if(userEntry.rooms && typeof userEntry.rooms === 'object' && Object.keys(userEntry.rooms).length === 0 && Object.keys(userEntry.topbar || {}).length === 0){
			delete store[userId];
			changed = true;
		}
	});
	return changed;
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
	pruneUnreadState(db, { userIds: [userId] });
	const store = ensureUnreadStore(db);
	const userEntry = store[userId];
	if(!userEntry || !userEntry.rooms) return { rooms: {}, topbar: {} };
	const out = {};
	const topbar = {};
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
	Object.entries(userEntry.topbar || {}).forEach(([key, value])=>{
		const count = Number(value) || 0;
		if(count > 0) topbar[key] = count;
	});
	return { rooms: out, topbar };
}

function registerRoomRoutes(app, deps){
	const {
		authMiddleware,
		readDB,
		writeDB,
		adminRoleName,
		io,
		applyUnreadForMessage,
		emitUnreadSummaryToUsers
	} = deps;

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
			icon: icon || null,
			background: background || null,
			members: normalizedAdmins.slice(),
			roles: [],
			roleAssignments: {},
			roleColors: {}
		};
		normalizedAdmins.forEach(adminId=>{
			room.roleAssignments[adminId] = [adminRoleName];
		});
		syncRoomAdminState(room, adminRoleName);
		db.rooms.push(room);
		writeDB(db);
		res.json({ room });
	});

	app.get('/api/rooms', authMiddleware, (req,res)=>{
		const db = readDB();
		const rooms = db.rooms.filter(room=>(room.members || []).includes(req.userId));
		const user = db.users.find(entry=>entry.uuid === req.userId);
		const ordered = sortRoomsByOrder(rooms, user?.roomOrder);
		res.json({ rooms: ordered });
	});

	app.get('/api/rooms/:id', authMiddleware, (req,res)=>{
		const db = readDB();
		const room = db.rooms.find(entry=>entry.id === req.params.id);
		if(!room) return res.status(404).json({ error: 'not found' });
		const isMember = (room.members || []).includes(req.userId);
		const hasInvite = db.roomInvites.some(invite=>invite.roomId === room.id && invite.to === req.userId);
		if(!isMember && !hasInvite) return res.status(403).json({ error: 'not allowed' });
		res.json({ room: { id: room.id, name: room.name || null, icon: room.icon || null } });
	});

	app.post('/api/rooms/:id/leave', authMiddleware, (req,res)=>{
		const db = readDB();
		const room = db.rooms.find(entry=>entry.id === req.params.id);
		if(!room) return res.status(404).json({ error: 'room not found' });
		room.members = Array.isArray(room.members) ? room.members : [];
		room.admins = Array.isArray(room.admins) ? room.admins : [];
		if(!room.members.includes(req.userId)) return res.status(403).json({ error: 'not a member' });
		const isGroupChat = isGroupChatRoomForUser(room, req.userId);
		if(!isGroupChat && room.admins.includes(req.userId) && room.admins.length === 1){
			return res.status(400).json({ error: 'A room cannot be wtihout an owner. Please set another user as admin before leaving.' });
		}
		room.members = room.members.filter(memberId=>memberId !== req.userId);
		room.admins = room.admins.filter(memberId=>memberId !== req.userId);
		if(room.roleAssignments && typeof room.roleAssignments === 'object') delete room.roleAssignments[req.userId];
		db.roomPrefs = Array.isArray(db.roomPrefs) ? db.roomPrefs.filter(pref=>!(pref.roomId === room.id && pref.userId === req.userId)) : [];
		pruneUnreadState(db, { userIds: [req.userId], roomIds: [room.id] });
		if(isGroupChat && room.members.length === 0){
			removeRoomArtifacts(db, room.id);
			writeDB(db);
			return res.json({ ok: true, deleted: true, roomId: room.id });
		}
		const systemMessage = createMembershipSystemMessage(db, room, req.userId, 'member-left');
		syncRoomAdminState(room, adminRoleName);
		writeDB(db);
		if(systemMessage){
			const changedUsers = applyUnreadForMessage(db, systemMessage, req.userId);
			try{ io && io.to(room.id).emit('message', systemMessage); }catch(err){}
			emitUnreadSummaryToUsers(Array.from(new Set([req.userId, ...(Array.isArray(changedUsers) ? changedUsers : [])])), db);
		}
		return res.json({ ok: true, deleted: false, room });
	});

	app.delete('/api/rooms/:id', authMiddleware, (req,res)=>{
		const db = readDB();
		const room = db.rooms.find(entry=>entry.id === req.params.id);
		if(!room) return res.status(404).json({ error: 'room not found' });
		if(!room.admins.includes(req.userId)) return res.status(403).json({ error: 'not admin' });
		removeRoomArtifacts(db, room.id);
		writeDB(db);
		res.json({ ok: true });
	});
}

module.exports = {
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
};
