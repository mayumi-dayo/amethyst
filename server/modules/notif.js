const { v4: uuidv4 } = require('uuid');
const webpush = require('web-push');

const DEFAULT_PUSH_SUBJECT = 'mailto:amethyst.noreply@proton.me';

function isPrivateIpv4Hostname(hostname=''){
	const match = String(hostname || '').trim().match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
	if(!match) return false;
	const parts = match.slice(1).map(Number);
	if(parts.some(part=> !Number.isInteger(part) || part < 0 || part > 255)) return false;
	return parts[0] === 10
		|| parts[0] === 127
		|| (parts[0] === 169 && parts[1] === 254)
		|| (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
		|| (parts[0] === 192 && parts[1] === 168);
}

function isLocalHostname(hostname=''){
	const normalized = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
	if(!normalized) return true;
	if(normalized === 'localhost' || normalized.endsWith('.local')) return true;
	if(normalized === '::1' || normalized === '0:0:0:0:0:0:0:1') return true;
	return isPrivateIpv4Hostname(normalized);
}

function normalizePushSubject(pushSubject, logger=console){
	const raw = String(pushSubject || '').trim();
	if(!raw) return DEFAULT_PUSH_SUBJECT;
	if(raw.startsWith('mailto:')){
		const address = raw.slice('mailto:'.length).trim();
		const atIndex = address.lastIndexOf('@');
		const domain = atIndex >= 0 ? address.slice(atIndex + 1).trim() : '';
		if(domain && !isLocalHostname(domain)) return raw;
	}else{
		try{
			const parsed = new URL(raw);
			if(parsed.protocol === 'https:' && !isLocalHostname(parsed.hostname)) return parsed.toString();
		}catch(err){}
	}
	if(logger && typeof logger.warn === 'function'){
		logger.warn(`push_subject ${JSON.stringify(raw)} is not a public mailto: or https: identity; falling back to ${DEFAULT_PUSH_SUBJECT} for web push compatibility`);
	}
	return DEFAULT_PUSH_SUBJECT;
}

function buildUserNotificationSummary(user, defaultAvatar){
	if(!user) return null;
	return {
		uuid: user.uuid,
		name: user.name || user.uuid,
		avatar: (user.profile && user.profile.photo) ? user.profile.photo : defaultAvatar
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

function createNotificationService(deps){
	const {
		readDB,
		writeDB,
		io,
		userSockets,
		socketClientKinds,
		defaultAvatar,
		pushSubject,
		pushPublicKey,
		pushPrivateKey,
		getUserById,
		logger = console
	} = deps;
	const normalizedPushSubject = normalizePushSubject(pushSubject, logger);

	function ensurePushSubscriptionsCollection(db){
		if(!Array.isArray(db.pushSubscriptions)) db.pushSubscriptions = [];
		return db.pushSubscriptions;
	}

	function ensurePushVapidKeys(db){
		const configuredKeys = (pushPublicKey && pushPrivateKey)
			? { publicKey: pushPublicKey, privateKey: pushPrivateKey }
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
		webpush.setVapidDetails(normalizedPushSubject, keys.publicKey, keys.privateKey);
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
		const existing = subscriptions.find(entry=>entry && entry.endpoint === subscription.endpoint);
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
		return ensurePushSubscriptionsCollection(db).filter(entry=>entry && entry.userId === userId && entry.subscription && entry.endpoint);
	}

	function isNotificationDaemonSocketId(socketId){
		return socketClientKinds.get(socketId) === 'notificationdaemon';
	}

	function getUserSocketIds(userId, { includeNotificationDaemons = true } = {}){
		const sockets = userSockets.get(userId);
		if(!sockets || !sockets.size) return [];
		return Array.from(sockets).filter(socketId=>includeNotificationDaemons || !isNotificationDaemonSocketId(socketId));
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

	function emitNotificationToUser(userId, payload){
		if(!userId || !payload) return;
		const sockets = userSockets.get(userId);
		if(!sockets || !sockets.size) return;
		sockets.forEach(socketId=>{
			try{ io.to(socketId).emit('notification', payload); }catch(err){}
		});
	}

	function userAllowsNotification(user){
		return !!user;
	}

	function sendNotificationToUser(user, type, data){
		if(!user || !type) return;
		if(!userAllowsNotification(user, type)) return;
		const payload = { id: uuidv4(), type, ts: Date.now(), data };
		emitNotificationToUser(user.uuid, payload);
		emitPushNotificationToUser(user.uuid, payload).catch(err=>console.warn('push delivery failed', err));
	}

	function notifyUsersOfMessage(db, msg, authorId){
		if(!db || !msg || !msg.roomId) return;
		if(msg.systemType) return;
		const recipients = typeof deps.resolveMessageRecipients === 'function'
			? deps.resolveMessageRecipients(db, msg.roomId, authorId)
			: [];
		if(!Array.isArray(recipients) || !recipients.length) return;
		const senderUser = getUserById(db, authorId);
		const senderSummary = buildUserNotificationSummary(senderUser, defaultAvatar) || { uuid: authorId, name: authorId, avatar: defaultAvatar };
		const room = (db.rooms || []).find(entry=>entry.id === msg.roomId) || null;
		recipients.forEach(userId=>{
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
			if(room) data.roomName = room.name || null;
			sendNotificationToUser(user, type, data);
		});
	}

	function emitFriendRequestNotification(db, fromUuid, toUuid){
		if(!db || !fromUuid || !toUuid) return;
		const target = getUserById(db, toUuid);
		if(!target) return;
		const senderSummary = buildUserNotificationSummary(getUserById(db, fromUuid), defaultAvatar) || { uuid: fromUuid, name: fromUuid, avatar: defaultAvatar };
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
		const senderSummary = buildUserNotificationSummary(getUserById(db, fromUuid), defaultAvatar) || { uuid: fromUuid, name: fromUuid, avatar: defaultAvatar };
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
		const authorSummary = buildUserNotificationSummary(author, defaultAvatar) || { uuid: blog.author, name: blog.author, avatar: defaultAvatar };
		const friends = Array.isArray(author.friends) ? author.friends : [];
		friends.forEach(friendId=>{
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
		const authorSummary = buildUserNotificationSummary(getUserById(db, comment.author), defaultAvatar) || { uuid: comment.author, name: comment.author, avatar: defaultAvatar };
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

	function registerNotificationRoutes(app, routeDeps){
		const { authMiddleware } = routeDeps;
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
	}

	return {
		emitBlogCommentNotification,
		emitBlogPostNotifications,
		emitFriendRequestNotification,
		emitRoomInviteNotification,
		notifyUsersOfMessage,
		registerNotificationRoutes
	};
}

module.exports = {
	buildPushNotificationPayload,
	buildUserNotificationSummary,
	createNotificationService
};
