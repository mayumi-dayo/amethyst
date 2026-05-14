function sanitizeEmojiInput(raw){
	if(typeof raw !== 'string') return null;
	const trimmed = raw.trim();
	if(!trimmed) return null;
	if(trimmed.length > 10) return null;
	return trimmed;
}

function updateMessageReaction(messageId, emojiRaw, userId, deps, action='add'){
	const emoji = sanitizeEmojiInput(emojiRaw);
	if(!emoji || !messageId || !userId) return null;
	const db = deps.readDB();
	const msg = db.messages.find(entry=>entry.id === messageId);
	if(!msg || msg.deleted) return null;
	if(!msg.reactions || typeof msg.reactions !== 'object') msg.reactions = {};
	const current = Array.isArray(msg.reactions[emoji]) ? msg.reactions[emoji].slice() : [];
	const hasUser = current.includes(userId);
	let changed = false;
	if(action === 'remove'){
		if(hasUser){
			const updated = current.filter(entry=>entry !== userId);
			if(updated.length) msg.reactions[emoji] = updated;
			else delete msg.reactions[emoji];
			changed = true;
		}
	}else if(!hasUser){
		current.push(userId);
		msg.reactions[emoji] = current;
		changed = true;
	}
	if(changed) deps.writeDB(db);
	const usersList = (msg.reactions && Array.isArray(msg.reactions[emoji])) ? msg.reactions[emoji] : [];
	return { changed, payload: { messageId: msg.id, emoji, users: usersList, roomId: msg.roomId } };
}

function collectRecentMessages(db, roomIds, limitPerRoom){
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
		list.sort((a,b)=>Number(a.ts || 0) - Number(b.ts || 0));
		out.push(...list.slice(-limitPerRoom));
	});
	return out;
}

function resolveMessageRecipients(db, roomId, authorId){
	const recipients = new Set();
	const room = (db.rooms || []).find(entry=>entry.id === roomId);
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

function applyUnreadForMessage(db, msg, authorId, deps){
	if(!db || !msg || !msg.roomId) return [];
	const recipients = resolveMessageRecipients(db, msg.roomId, authorId);
	if(!recipients.length) return [];
	const changed = new Set();
	recipients.forEach(userId=>{
		const hasActiveFocus = typeof deps?.userHasActiveFocus === 'function'
			? deps.userHasActiveFocus(userId, msg.roomId, msg.channel)
			: false;
		if(hasActiveFocus) return;
		if(typeof deps?.incrementUnreadCount === 'function' && deps.incrementUnreadCount(db, userId, msg.roomId, msg.channel)) changed.add(userId);
	});
	return Array.from(changed);
}

function userCanAccessMessageRoom(room, roomId, userId, isDmRoomId){
	if(room && Array.isArray(room.members) && room.members.includes(userId)) return true;
	return typeof isDmRoomId === 'function' && isDmRoomId(roomId, userId);
}

function ensureMessageTargetRoom(db, roomId, userId){
	let room = db.rooms.find(entry=>entry.id === roomId);
	if(room) return room;
	if(typeof roomId === 'string' && roomId.includes(':')){
		const parts = roomId.split(':').map(part=>part.trim()).filter(Boolean);
		if(parts.length === 2 && parts.includes(userId)){
			const other = parts.find(part=>part !== userId);
			const newRoom = {
				id: roomId,
				name: null,
				channels: [{ channel: 'dm', name: 'dm', type: 'text' }],
				admins: Array.from(new Set([userId, other])),
				icon: null,
				members: [userId, other]
			};
			db.rooms.push(newRoom);
			room = newRoom;
		}
	}
	return room || null;
}

function resolveMessageChannel(room, roomId, requestedChannel, userId, isDmRoomId){
	const isDM = isDmRoomId(roomId, userId);
	const roomChannels = Array.isArray(room.channels) ? room.channels : [];
	let resolvedChannel = (typeof requestedChannel === 'string' && requestedChannel.trim()) ? requestedChannel.trim() : null;
	if(isDM){
		return { ok: true, channel: 'dm' };
	}
	if(resolvedChannel){
		const match = roomChannels.find(entry=>entry && entry.channel === resolvedChannel)
			|| roomChannels.find(entry=>entry && entry.name === resolvedChannel);
		resolvedChannel = match ? match.channel : null;
	}
	if(!resolvedChannel) resolvedChannel = roomChannels[0]?.channel || null;
	if(!resolvedChannel) return { ok: false, error: 'channel not found' };
	const targetChannelMeta = roomChannels.find(entry=>entry && entry.channel === resolvedChannel);
	if(targetChannelMeta && targetChannelMeta.type === 'voice') return { ok: false, error: 'voice_channel_no_text' };
	return { ok: true, channel: resolvedChannel };
}

function registerMessageRoutes(app, deps){
	const {
		authMiddleware,
		readDB,
		writeDB,
		io,
		isDmRoomId,
		createMessageRecord,
		updateMessageReaction,
		collectRecentMessages,
		defaultHistoryLimit,
		maxMessageLimit,
		emitUnreadSummaryToUsers,
		notifyUsersOfMessage,
		incrementUnreadCount,
		userHasActiveFocus
	} = deps;

	app.post('/api/messages', authMiddleware, (req,res)=>{
		const { roomId, channel } = req.body || {};
		const attachments = Array.isArray(req.body?.attachments) ? req.body.attachments : [];
		const text = typeof req.body?.text === 'string' ? req.body.text : '';
		if(!roomId || (!text && attachments.length === 0)) return res.status(400).json({ error: 'message_empty' });
		const db = readDB();
		const room = ensureMessageTargetRoom(db, roomId, req.userId);
		if(!room) return res.status(404).json({ error: 'room not found' });
		if(!userCanAccessMessageRoom(room, roomId, req.userId, isDmRoomId)) return res.status(403).json({ error: 'forbidden' });
		const resolved = resolveMessageChannel(room, roomId, channel, req.userId, isDmRoomId);
		if(!resolved.ok){
			return res.status(resolved.error === 'room not found' ? 404 : 400).json({ error: resolved.error });
		}
		const safeReplyTo = (typeof req.body?.replyTo === 'string' && req.body.replyTo.trim().length) ? req.body.replyTo.trim() : null;
		const msg = createMessageRecord({ roomId, channel: resolved.channel, text, attachments, replyTo: safeReplyTo, author: req.userId });
		db.messages.push(msg);
		const changedUsers = applyUnreadForMessage(db, msg, req.userId, { incrementUnreadCount, userHasActiveFocus });
		writeDB(db);
		try{ io && io.to(roomId).emit('message', msg); }catch(err){}
		emitUnreadSummaryToUsers(changedUsers, db);
		notifyUsersOfMessage(db, msg, req.userId);
		res.json({ msg, action: 'create' });
	});

	app.post('/api/messages/:id/reactions', authMiddleware, (req,res)=>{
		const { emoji, action } = req.body || {};
		const result = updateMessageReaction(req.params.id, emoji, req.userId, { readDB, writeDB }, action === 'remove' ? 'remove' : 'add');
		if(!result || !result.payload) return res.status(404).json({ error: 'message not found or invalid emoji' });
		if(result.changed && result.payload.roomId){
			try{ io && io.to(result.payload.roomId).emit('reaction:update', result.payload); }catch(err){}
		}
		res.json({ ok: true, reaction: result.payload });
	});

	app.post('/api/messages/:id/edit', authMiddleware, (req,res)=>{
		const newText = typeof req.body?.text === 'string' ? req.body.text : '';
		if(!newText || !newText.trim()) return res.status(400).json({ error: 'edit_message_empty' });
		const db = readDB();
		const msg = db.messages.find(entry=>entry.id === req.params.id);
		if(!msg) return res.status(404).json({ error: 'message not found' });
		if(msg.author !== req.userId) return res.status(403).json({ error: 'forbidden' });
		if(msg.deleted) return res.status(400).json({ error: 'message deleted' });
		msg.text = newText;
		msg.edited = true;
		msg.editedTs = Date.now();
		writeDB(db);
		try{ io && io.to(msg.roomId).emit('message:update', msg); }catch(err){}
		res.json({ msg });
	});

	app.delete('/api/messages/:id', authMiddleware, (req,res)=>{
		const db = readDB();
		const msg = db.messages.find(entry=>entry.id === req.params.id);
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
		try{ io && io.to(msg.roomId).emit('message:update', msg); }catch(err){}
		res.json({ msg });
	});

	app.get('/api/messages', authMiddleware, (req,res)=>{
		const { roomId } = req.query;
		const channelRaw = (typeof req.query.channel === 'string' && req.query.channel.trim()) ? req.query.channel.trim() : null;
		const limitRaw = parseInt(req.query.limit, 10);
		const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), maxMessageLimit) : defaultHistoryLimit;
		const beforeTsNum = Number(req.query.beforeTs);
		const beforeTs = Number.isFinite(beforeTsNum) ? beforeTsNum : null;
		const db = readDB();
		if(roomId){
			const room = db.rooms.find(entry=>entry.id === roomId);
			const isDM = typeof roomId === 'string' && roomId.includes(':') && roomId.split(':').map(part=>part.trim()).includes(req.userId);
			const isMember = room && (room.members || []).includes(req.userId);
			if(!isMember && !isDM) return res.json({ messages: [], hasMore: false, nextCursor: null });
			let resolvedChannel = channelRaw;
			if(resolvedChannel && resolvedChannel !== 'dm' && room){
				const roomChannels = Array.isArray(room.channels) ? room.channels : [];
				const match = roomChannels.find(entry=>entry && (entry.channel === resolvedChannel || entry.name === resolvedChannel));
				resolvedChannel = match ? match.channel : null;
			}
			const filtered = db.messages.filter(msg=>{
				if(!msg || msg.roomId !== roomId) return false;
				if(!resolvedChannel) return true;
				const msgChannel = msg.channel || '';
				if(msgChannel === resolvedChannel) return true;
				if(resolvedChannel === 'dm' && !msgChannel) return true;
				return false;
			}).sort((a,b)=>Number(a.ts || 0) - Number(b.ts || 0));
			const working = beforeTs !== null ? filtered.filter(msg=>Number(msg.ts || 0) < beforeTs) : filtered;
			const slice = working.slice(-limit);
			const hasMore = working.length > slice.length;
			const nextCursor = slice.length ? (slice[0].ts || null) : null;
			return res.json({ messages: slice, hasMore, nextCursor });
		}
		const roomsForUser = db.rooms.filter(entry=>(entry.members || []).includes(req.userId)).map(entry=>entry.id);
		const messages = collectRecentMessages(db, roomsForUser, limit);
		res.json({ messages, hasMore: false, nextCursor: null });
	});
}

function attachMessageSocketHandlers(socket, deps){
	const {
		uid,
		isNotificationDaemonSocket,
		readDB,
		writeDB,
		io,
		broadcastPresence,
		isDmRoomId,
		createMessageRecord,
		updateMessageReaction,
		emitUnreadSummaryToUsers,
		notifyUsersOfMessage,
		incrementUnreadCount,
		userHasActiveFocus
	} = deps;

	socket.on('message', (payload = {})=>{
		if(isNotificationDaemonSocket) return;
		try{
			const db = readDB();
			const user = db.users.find(entry=>entry.uuid === uid);
			if(user){ user.lastActivity = Date.now(); writeDB(db); }
		}catch(err){}
		broadcastPresence();
		const { roomId, channel } = payload || {};
		const attachments = Array.isArray(payload.attachments) ? payload.attachments : [];
		const text = typeof payload.text === 'string' ? payload.text : '';
		if(!roomId || (!text && attachments.length === 0)) return;
		const db = readDB();
		const room = ensureMessageTargetRoom(db, roomId, uid);
		if(!room) return;
		if(!userCanAccessMessageRoom(room, roomId, uid, isDmRoomId)) return;
		const resolved = resolveMessageChannel(room, roomId, channel, uid, isDmRoomId);
		if(!resolved.ok) return;
		const safeReplyTo = (typeof payload.replyTo === 'string' && payload.replyTo.trim().length) ? payload.replyTo.trim() : null;
		const msg = createMessageRecord({ roomId, channel: resolved.channel, text, attachments, replyTo: safeReplyTo, author: uid });
		db.messages.push(msg);
		const changedUsers = applyUnreadForMessage(db, msg, uid, { incrementUnreadCount, userHasActiveFocus });
		writeDB(db);
		io.to(roomId).emit('message', msg);
		emitUnreadSummaryToUsers(changedUsers, db);
		notifyUsersOfMessage(db, msg, uid);
	});

	socket.on('reaction', (payload = {})=>{
		if(isNotificationDaemonSocket) return;
		const { messageId, emoji, action } = payload;
		const result = updateMessageReaction(messageId, emoji, uid, { readDB, writeDB }, action === 'remove' ? 'remove' : 'add');
		if(!result || !result.payload) return;
		if(result.changed && result.payload.roomId){
			io.to(result.payload.roomId).emit('reaction:update', result.payload);
		}else if(!result.changed && result.payload.roomId){
			try{ socket.emit('reaction:update', result.payload); }catch(err){}
		}
	});
}

module.exports = {
	applyUnreadForMessage,
	attachMessageSocketHandlers,
	collectRecentMessages,
	registerMessageRoutes,
	resolveMessageRecipients,
	updateMessageReaction
};
