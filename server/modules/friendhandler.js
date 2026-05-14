const { v4: uuidv4 } = require('uuid');

function registerFriendRoutes(app, deps){
	const {
		authMiddleware,
		readDB,
		writeDB,
		io,
		createMembershipSystemMessage,
		applyUnreadForMessage,
		emitUnreadSummaryToUsers,
		emitFriendRequestNotification,
		emitRoomInviteNotification
	} = deps;

	app.post('/api/room-invites/respond', authMiddleware, (req,res)=>{
		const { inviteId, accept } = req.body || {};
		const db = readDB();
		const inv = db.roomInvites.find(entry=>entry.id === inviteId);
		if(!inv) return res.status(404).json({ error: 'invite not found' });
		if(inv.to !== req.userId) return res.status(403).json({ error: 'not your invite' });
		if(accept){
			const room = db.rooms.find(entry=>entry.id === inv.roomId);
			if(room){
				room.members = room.members || [];
				if(!room.members.includes(req.userId)){
					room.members.push(req.userId);
					const systemMessage = createMembershipSystemMessage(db, room, req.userId, 'member-joined');
					db.roomInvites = db.roomInvites.filter(entry=>entry.id !== inviteId);
					writeDB(db);
					if(systemMessage){
						const changedUsers = applyUnreadForMessage(db, systemMessage, req.userId);
						try{ io && io.to(room.id).emit('message', systemMessage); }catch(err){}
						emitUnreadSummaryToUsers(changedUsers, db);
					}
					return res.json({ ok: true });
				}
			}
		}
		db.roomInvites = db.roomInvites.filter(entry=>entry.id !== inviteId);
		writeDB(db);
		res.json({ ok: true });
	});

	app.post('/api/rooms/:id/invite', authMiddleware, (req,res)=>{
		const { uuid } = req.body || {};
		const db = readDB();
		const room = db.rooms.find(entry=>entry.id === req.params.id);
		if(!room) return res.status(404).json({ error: 'room not found' });
		room.admins = Array.isArray(room.admins) ? room.admins : [];
		if(!room.admins.includes(req.userId)) return res.status(403).json({ error: 'not admin' });
		db.roomInvites.push({ id: uuidv4(), roomId: room.id, from: req.userId, to: uuid });
		writeDB(db);
		if(uuid) emitRoomInviteNotification(db, req.userId, uuid, room);
		res.json({ ok: true });
	});

	app.post('/api/friends/request', authMiddleware, (req,res)=>{
		const to = typeof req.body?.to === 'string' ? req.body.to.trim() : '';
		if(!to) return res.status(400).json({ error: 'missing uuid' });
		if(to === req.userId) return res.status(400).json({ error: 'cannot friend yourself' });
		const db = readDB();
		const fromUser = db.users.find(entry=>entry.uuid === req.userId);
		if(!fromUser) return res.status(404).json({ error: 'user not found' });
		const toUser = db.users.find(entry=>entry.uuid === to);
		if(!toUser) return res.status(404).json({ error: 'not found' });
		fromUser.friends = Array.isArray(fromUser.friends) ? fromUser.friends : [];
		if(fromUser.friends.includes(to)) return res.status(409).json({ error: 'already friends' });
		const existingRequest = (db.friendRequests || []).find(entry=>entry.from === req.userId && entry.to === to);
		if(existingRequest) return res.status(409).json({ error: 'request already sent' });
		db.friendRequests.push({ id: uuidv4(), from: req.userId, to, ts: Date.now() });
		writeDB(db);
		if(to) emitFriendRequestNotification(db, req.userId, to);
		res.json({ ok: true });
	});

	app.get('/api/friends', authMiddleware, (req,res)=>{
		const db = readDB();
		const user = db.users.find(entry=>entry.uuid === req.userId);
		user.friends = user.friends || [];
		const incoming = db.friendRequests.filter(entry=>entry.to === req.userId);
		const outgoing = db.friendRequests.filter(entry=>entry.from === req.userId);
		const invites = db.roomInvites.filter(entry=>entry.to === req.userId);
		res.json({ uuid: user.uuid, friends: user.friends, incoming, outgoing, invites });
	});

	app.post('/api/friends.respond', authMiddleware, (req,res)=>{
		const { requestId, accept } = req.body || {};
		const db = readDB();
		const fr = db.friendRequests.find(entry=>entry.id === requestId);
		if(!fr) return res.status(404).json({ error: 'not found' });
		if(fr.to !== req.userId) return res.status(403).json({ error: 'not yours' });
		if(accept){
			const a = db.users.find(entry=>entry.uuid === fr.from);
			const b = db.users.find(entry=>entry.uuid === fr.to);
			a.friends = a.friends || [];
			b.friends = b.friends || [];
			if(!a.friends.includes(b.uuid)) a.friends.push(b.uuid);
			if(!b.friends.includes(a.uuid)) b.friends.push(a.uuid);
		}
		db.friendRequests = db.friendRequests.filter(entry=>entry.id !== requestId);
		writeDB(db);
		res.json({ ok: true });
	});

	app.post('/api/friends/unfriend', authMiddleware, (req,res)=>{
		const otherUuid = typeof req.body?.uuid === 'string' ? req.body.uuid.trim() : '';
		if(!otherUuid) return res.status(400).json({ error: 'missing uuid' });
		const db = readDB();
		const user = db.users.find(entry=>entry.uuid === req.userId);
		if(!user) return res.status(404).json({ error: 'user not found' });
		user.friends = Array.isArray(user.friends) ? user.friends.filter(uuid=>uuid !== otherUuid) : [];
		const otherUser = db.users.find(entry=>entry.uuid === otherUuid);
		if(otherUser){
			otherUser.friends = Array.isArray(otherUser.friends) ? otherUser.friends.filter(uuid=>uuid !== req.userId) : [];
		}
		writeDB(db);
		res.json({ ok: true });
	});
}

module.exports = {
	registerFriendRoutes
};
