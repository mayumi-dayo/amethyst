import {
	DEFAULT_NOTIFICATION_SOUND,
	NOTIFICATION_SOUND_RECENT_MS,
	ALLOWED_NOTIFICATION_SOUND_TYPES
} from '/lib.js';
import { getUniversalShared } from '/universal/shared.js';

const notificationSoundRecentKeys = new Map();
const PUSH_PUBLIC_KEY_PATH = '/api/push/public-key';
const PUSH_SUBSCRIBE_PATH = '/api/push/subscribe';
const PUSH_UNSUBSCRIBE_PATH = '/api/push/unsubscribe';
let notificationDaemonSyncPromise = null;
let blogUnreadClearPromise = null;

function clonePushSubscription(value){
	if(!value) return null;
	if(typeof value.toJSON === 'function') return value.toJSON();
	return JSON.parse(JSON.stringify(value));
}

function pushNotificationsSupported(){
	return typeof window !== 'undefined'
		&& typeof navigator !== 'undefined'
		&& 'serviceWorker' in navigator
		&& 'PushManager' in window;
}

function urlBase64ToUint8Array(base64String=''){
	const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
	const normalized = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
	const rawData = atob(normalized);
	return Uint8Array.from(rawData, ch=> ch.charCodeAt(0));
}

async function postNotificationDaemonJson(url, payload={}){
	const response = await fetch(url, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		credentials: 'same-origin',
		body: JSON.stringify(payload)
	});
	if(!response.ok){
		let errorBody = '';
		try{ errorBody = await response.text(); }catch(e){}
		throw new Error(errorBody || `notification daemon request failed: ${response.status}`);
	}
}

async function getServiceWorkerRegistration(){
	if(!pushNotificationsSupported()) return null;
	try{
		const existing = await navigator.serviceWorker.getRegistration();
		if(existing) return existing;
		const readyRegistration = await navigator.serviceWorker.ready.catch(()=> null);
		return readyRegistration || null;
	}catch(e){
		return null;
	}
}

async function unsubscribeNotificationDaemonSubscription(registration, subscription){
	if(!registration || !registration.pushManager) return;
	let activeSubscription = subscription || null;
	if(!activeSubscription){
		try{ activeSubscription = await registration.pushManager.getSubscription(); }catch(e){ activeSubscription = null; }
	}
	if(!activeSubscription) return;
	const endpoint = activeSubscription.endpoint;
	if(endpoint){
		try{ await postNotificationDaemonJson(PUSH_UNSUBSCRIBE_PATH, { endpoint }); }catch(e){}
	}
	try{ await activeSubscription.unsubscribe(); }catch(e){}
}

async function syncNotificationDaemonSubscriptionInternal(){
	const { state } = getUniversalShared();
	const registration = await getServiceWorkerRegistration();
	if(!registration || !registration.pushManager) return;
	const currentUser = state.user && state.user.uuid ? state.user.uuid : '';
	let subscription = null;
	try{ subscription = await registration.pushManager.getSubscription(); }catch(e){ subscription = null; }
	if(!currentUser || !browserNotifyEnabled() || typeof Notification === 'undefined' || Notification.permission === 'denied'){
		await unsubscribeNotificationDaemonSubscription(registration, subscription);
		return;
	}
	if(Notification.permission !== 'granted') return;
	const keyResponse = await fetch(PUSH_PUBLIC_KEY_PATH, { credentials: 'same-origin', cache: 'no-store' }).catch(()=> null);
	if(!keyResponse || !keyResponse.ok){
		await unsubscribeNotificationDaemonSubscription(registration, subscription);
		return;
	}
	const keyPayload = await keyResponse.json().catch(()=> ({}));
	const publicKey = typeof keyPayload.publicKey === 'string' ? keyPayload.publicKey.trim() : '';
	if(!publicKey){
		await unsubscribeNotificationDaemonSubscription(registration, subscription);
		return;
	}
	if(!subscription){
		subscription = await registration.pushManager.subscribe({
			userVisibleOnly: true,
			applicationServerKey: urlBase64ToUint8Array(publicKey)
		});
	}
	await postNotificationDaemonJson(PUSH_SUBSCRIBE_PATH, {
		subscription: clonePushSubscription(subscription),
		userAgent: typeof navigator !== 'undefined' ? (navigator.userAgent || '') : ''
	});
}

export function syncNotificationDaemonSubscription(){
	if(notificationDaemonSyncPromise) return notificationDaemonSyncPromise;
	notificationDaemonSyncPromise = Promise.resolve()
		.then(()=> syncNotificationDaemonSubscriptionInternal())
		.catch(err=>{ console.warn('notification daemon sync failed', err); })
		.finally(()=>{ notificationDaemonSyncPromise = null; });
	return notificationDaemonSyncPromise;
}

export function disableNotificationDaemonSubscription(){
	return Promise.resolve()
		.then(async ()=>{
			const registration = await getServiceWorkerRegistration();
			if(!registration) return;
			await unsubscribeNotificationDaemonSubscription(registration, null);
		})
		.catch(err=>{ console.warn('notification daemon unsubscribe failed', err); });
}

function browserNotifyKey(){
	const { state } = getUniversalShared();
	const uid = (state.user && state.user.uuid) ? state.user.uuid : 'anon';
	return `pref:browserNotify:${uid}`;
}

function soundNotifyKey(){
	const { state } = getUniversalShared();
	const uid = (state.user && state.user.uuid) ? state.user.uuid : 'anon';
	return `pref:soundNotify:${uid}`;
}

function notificationVolumeKey(){
	const { state } = getUniversalShared();
	const uid = (state.user && state.user.uuid) ? state.user.uuid : 'anon';
	return `pref:notifyVolume:${uid}`;
}

function notificationSoundUrlKey(){
	const { state } = getUniversalShared();
	const uid = (state.user && state.user.uuid) ? state.user.uuid : 'anon';
	return `pref:notifySoundUrl:${uid}`;
}

function notificationSoundNameKey(){
	const { state } = getUniversalShared();
	const uid = (state.user && state.user.uuid) ? state.user.uuid : 'anon';
	return `pref:notifySoundName:${uid}`;
}

export function browserNotifyEnabled(){
	const { state } = getUniversalShared();
	try{
		if(state.user && state.user.dnd) return false;
		if(state.user && typeof state.user.notifyBrowserGlobal !== 'undefined') return !!state.user.notifyBrowserGlobal;
		const stored = localStorage.getItem(browserNotifyKey());
		if(stored !== null) return stored === 'true';
	}catch(e){ return false; }
	return false;
}

export function setBrowserNotifyEnabled(v){
	const { state } = getUniversalShared();
	try{ localStorage.setItem(browserNotifyKey(), v ? 'true' : 'false'); }catch(e){}
	try{ if(state.user) state.user.notifyBrowserGlobal = !!v; }catch(e){}
	if(v && typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default'){
		try{
			Notification.requestPermission().then(()=>{
				syncNotificationDaemonSubscription();
			}).catch(()=>{});
		}catch(e){}
		return;
	}
	if(v) syncNotificationDaemonSubscription();
	else disableNotificationDaemonSubscription();
}

export async function requestBrowserNotificationPermissionOnLogin(){
	if(typeof window === 'undefined' || !('Notification' in window)) return;
	if(Notification.permission !== 'default'){
		if(Notification.permission === 'granted') syncNotificationDaemonSubscription();
		return;
	}
	try{
		const result = await Notification.requestPermission();
		if(result === 'granted') syncNotificationDaemonSubscription();
	}catch(e){}
}

function soundNotifyEnabledGlobal(){
	const { state } = getUniversalShared();
	try{
		if(state.user && state.user.dnd) return false;
		if(state.user && typeof state.user.notifySoundGlobal !== 'undefined') return !!state.user.notifySoundGlobal;
		const stored = localStorage.getItem(soundNotifyKey());
		if(stored !== null) return stored === 'true';
	}catch(e){}
	return true;
}

export function setSoundNotifyEnabledGlobal(v){
	const { state } = getUniversalShared();
	try{ localStorage.setItem(soundNotifyKey(), v ? 'true' : 'false'); }catch(e){}
	try{ if(state.user) state.user.notifySoundGlobal = !!v; }catch(e){}
}

export function getNotificationSoundVolume(){
	const { state } = getUniversalShared();
	try{
		if(state.user && typeof state.user.notifySoundVolume === 'number'){
			const num = Number(state.user.notifySoundVolume);
			if(Number.isFinite(num)) return Math.min(1, Math.max(0, num));
		}
	}catch(e){}
	try{
		const raw = localStorage.getItem(notificationVolumeKey());
		if(raw !== null){
			const num = Number(raw);
			if(Number.isFinite(num)) return Math.min(1, Math.max(0, num));
		}
	}catch(e){}
	return 1;
}

export function setNotificationSoundVolume(v){
	const { state } = getUniversalShared();
	let num = Number(v);
	if(!Number.isFinite(num)) num = 1;
	num = Math.min(1, Math.max(0, num));
	try{ localStorage.setItem(notificationVolumeKey(), String(num)); }catch(e){}
	try{ if(state.user) state.user.notifySoundVolume = num; }catch(e){}
	return num;
}

function getNotificationSoundUrl(){
	const { state } = getUniversalShared();
	try{
		const custom = state.user && state.user.notifySoundCustomUrl;
		if(custom) return custom;
	}catch(e){}
	try{
		const raw = localStorage.getItem(notificationSoundUrlKey());
		if(raw) return raw;
	}catch(e){}
	return DEFAULT_NOTIFICATION_SOUND;
}

export function setNotificationSoundUrl(url){
	const { state } = getUniversalShared();
	try{
		const key = notificationSoundUrlKey();
		if(url) localStorage.setItem(key, url);
		else localStorage.removeItem(key);
	}catch(e){}
	try{ if(state.user) state.user.notifySoundCustomUrl = url || ''; }catch(e){}
}

function getNotificationSoundName(){
	const { state } = getUniversalShared();
	try{
		const custom = state.user && state.user.notifySoundCustomName;
		if(custom) return custom;
	}catch(e){}
	try{
		const raw = localStorage.getItem(notificationSoundNameKey());
		if(raw) return raw;
	}catch(e){}
	return '';
}

export function setNotificationSoundName(name){
	const { state } = getUniversalShared();
	try{
		const key = notificationSoundNameKey();
		if(name) localStorage.setItem(key, name);
		else localStorage.removeItem(key);
	}catch(e){}
	try{ if(state.user) state.user.notifySoundCustomName = name || ''; }catch(e){}
}

export function playNotificationSound(opts={}){
	try{
		const url = opts.urlOverride || getNotificationSoundUrl() || DEFAULT_NOTIFICATION_SOUND;
		if(!url) return Promise.resolve();
		const volSource = (typeof opts.volumeOverride === 'number') ? opts.volumeOverride : getNotificationSoundVolume();
		let vol = Number(volSource);
		if(!Number.isFinite(vol)) vol = 1;
		vol = Math.min(1, Math.max(0, vol));
		const audio = new Audio(url);
		audio.volume = vol;
		return audio.play();
	}catch(e){
		return Promise.reject(e);
	}
}

function stripMarkdown(md=''){
	try{
		let s = String(md);
		s = s.replace(/```[\s\S]*?```/g, '');
		s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
		s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
		s = s.replace(/[>*_`#~]/g, '');
		s = s.replace(/\s+/g, ' ').trim();
		return s.slice(0, 200);
	}catch(e){ return md; }
}

function getNotificationChannelDisplayName(data, findChannelById, fallbackLabel){
	const channelRecord = data.roomId && data.channel ? findChannelById?.(data.roomId, data.channel) : null;
	const channelLabel = String(data.channelName || channelRecord?.name || data.channel || fallbackLabel || 'chat').trim();
	if(!channelLabel) return fallbackLabel || 'chat';
	const channelType = String(data.channelType || channelRecord?.type || '').trim().toLowerCase();
	if(channelType === 'voice') return channelLabel;
	return channelLabel.startsWith('#') ? channelLabel : `# ${channelLabel}`;
}

function buildNotificationDisplay(notification){
	const { t, findChannelById } = getUniversalShared();
	const type = notification?.type;
	const data = notification?.data || {};
	const fallbackSender = data.senderName || data.authorName || data.senderUuid || data.authorUuid || t('someone') || 'Someone';
	const fallbackRoom = data.roomName || data.roomId || data.channel || t('room') || 'Room';
	const defaultTitle = t('notification_generic_title') || 'New notification';
	const defaultBody = t('notification_generic_body') || 'You have a new notification.';
	const defaultIcon = data.senderAvatar || data.authorAvatar || data.roomIcon || '/import/defaultProfile.jpg';
	const result = { title: defaultTitle, body: defaultBody, icon: defaultIcon, tag: `notif:${notification?.id || Date.now()}` };
	if(type === 'dm-message'){
		const preview = stripMarkdown(data.messageText || '') || (t('notification_dm_no_text') || 'Open to view the message.');
		result.title = `${fallbackSender}`;
		result.body = preview;
		result.icon = data.senderAvatar || result.icon;
	}else if(type === 'room-message'){
		const preview = stripMarkdown(data.messageText || '') || (t('notification_room_no_text') || 'Open the room to view.');
		const channelLabel = getNotificationChannelDisplayName(data, findChannelById, t('notification_room_channel_label') || 'chat');
		result.title = `${fallbackRoom} : ${channelLabel}`;
		result.body = `${fallbackSender}: ${preview}`;
		result.icon = data.senderAvatar || result.icon;
	}else if(type === 'friend-request'){
		result.title = t('notification_friend_request_title') || 'New friend request';
		const uuidLabel = data.senderUuid || fallbackSender;
		result.body = `${uuidLabel} ${t('notification_friend_request_body') || 'wants to be your friend'}`;
		result.icon = data.senderAvatar || result.icon;
	}else if(type === 'room-invite'){
		result.title = t('notification_room_invite_title') || 'You have been invited to join a room';
		const roomLabel = data.roomName || data.roomId || t('room') || 'Room';
		const inviter = fallbackSender;
		result.body = `${inviter} ${t('notification_room_invite_body') || 'has invited you to join'} ${roomLabel}`;
		result.icon = data.senderAvatar || result.icon;
	}else if(type === 'blog-post'){
		const blogTitle = (data.blogTitle || '').trim();
		result.title = `${fallbackSender} posted a new blog!`;
		result.body = blogTitle || (t('notification_blog_post_no_title') || 'New blog entry');
		result.icon = data.authorAvatar || result.icon;
	}else if(type === 'blog-comment'){
		const blogTitle = (data.blogTitle || '').trim() || (t('notification_blog_post_no_title') || 'blog');
		const preview = stripMarkdown(data.commentText || '') || (t('notification_room_no_text') || 'Open to view.');
		result.title = `${fallbackSender} commented on ${blogTitle}`;
		result.body = preview;
		result.icon = data.authorAvatar || result.icon;
	}
	return result;
}

function cleanupNotificationSoundKeys(){
	const now = Date.now();
	notificationSoundRecentKeys.forEach((expires, key)=>{
		if(expires <= now) notificationSoundRecentKeys.delete(key);
	});
}

function registerNotificationSoundKey(key){
	if(!key) return true;
	cleanupNotificationSoundKeys();
	if(notificationSoundRecentKeys.has(key)) return false;
	notificationSoundRecentKeys.set(key, Date.now() + NOTIFICATION_SOUND_RECENT_MS);
	return true;
}

function buildNotificationSoundKey(notification){
	if(!notification) return '';
	const data = notification.data || {};
	return notification.id || data.messageId || data.id || `${notification.type || 'notification'}::${data.roomId || data.dmRoomId || data.blogId || data.requestId || data.channel || ''}::${data.senderUuid || data.authorUuid || ''}`;
}

function getNotificationRoomId(notification){
	if(!notification) return null;
	const data = notification.data || {};
	return data.roomId || data.dmRoomId || data.room || null;
}

function normalizeNotificationChannelValue(value){
	if(typeof value !== 'string') return '';
	return value.trim();
}

function getNotificationChannel(notification){
	if(!notification) return '';
	const data = notification.data || {};
	const channel = normalizeNotificationChannelValue(data.channel);
	if(channel) return channel;
	if(notification.type === 'dm-message') return 'dm';
	return '';
}

function isSelfIdle(){
	const { state } = getUniversalShared();
	const me = state.user;
	if(!me || !me.uuid) return false;
	const presenceEntry = state._presence && state._presence[me.uuid];
	if(presenceEntry && typeof presenceEntry.color === 'string') return presenceEntry.color.toLowerCase() === 'yellow';
	if(typeof me.lastActivity === 'number') return (Date.now() - me.lastActivity) >= (7 * 60 * 1000);
	return false;
}

function isRoomNotificationSoundEnabled(notification){
	const { getRoomSettings } = getUniversalShared();
	const roomId = getNotificationRoomId(notification);
	if(!roomId) return true;
	try{
		const settings = getRoomSettings(roomId);
		if(settings && settings.notifySound === false) return false;
		const desiredChannel = settings && typeof settings.notificationChannel === 'string' ? settings.notificationChannel.trim() : '';
		if(desiredChannel && desiredChannel !== getNotificationChannel(notification)) return false;
	}catch(e){}
	return true;
}

function isRoomBrowserNotificationEnabled(notification){
	const { getRoomSettings } = getUniversalShared();
	const roomId = getNotificationRoomId(notification);
	if(!roomId) return true;
	try{
		const settings = getRoomSettings(roomId);
		if(settings && settings.notifyBrowser === false) return false;
		const desiredChannel = settings && typeof settings.notificationChannel === 'string' ? settings.notificationChannel.trim() : '';
		if(desiredChannel && desiredChannel !== getNotificationChannel(notification)) return false;
	}catch(e){}
	return true;
}

function isNotificationFromActiveConversation(notification){
	const { state } = getUniversalShared();
	if(!notification) return false;
	const roomId = getNotificationRoomId(notification);
	if(!roomId) return false;
	const active = state._activeConversation;
	if(!active || !active.roomId || active.roomId !== roomId) return false;
	return normalizeNotificationChannelValue(active.channel || '') === getNotificationChannel(notification);
}

function shouldSuppressNotification(notification){
	if(!notification || !notification.type) return true;
	if(isSelfIdle()) return false;
	if(notification.type === 'room-message' || notification.type === 'dm-message') return isNotificationFromActiveConversation(notification);
	return false;
}

function isNotificationSoundAllowed(notification){
	if(!notification || !notification.type) return false;
	if(!ALLOWED_NOTIFICATION_SOUND_TYPES.has(notification.type)) return false;
	if((notification.type === 'room-message' || notification.type === 'dm-message') && !isRoomNotificationSoundEnabled(notification)) return false;
	return true;
}

function maybePlaySoundForNotification(notification){
	if(!notification || !notification.type) return;
	if(!soundNotifyEnabledGlobal()) return;
	if(!isNotificationSoundAllowed(notification)) return;
	const key = buildNotificationSoundKey(notification);
	if(!registerNotificationSoundKey(key)) return;
	try{ playNotificationSound().catch(()=>{}); }catch(e){}
}

function maybeShowBrowserNotification(notification){
	if(!notification || !notification.type) return;
	if(!browserNotifyEnabled()) return;
	if((notification.type === 'room-message' || notification.type === 'dm-message') && !isRoomBrowserNotificationEnabled(notification)) return;
	if(typeof window === 'undefined' || !('Notification' in window)) return;
	if(Notification.permission === 'denied') return;
	const details = buildNotificationDisplay(notification);
	if(Notification.permission === 'default'){
		try{
			Notification.requestPermission().then(result=>{
				if(result === 'granted'){
					try{ maybeShowBrowserNotification(notification); }catch(e){}
				}
			}).catch(()=>{});
		}catch(e){}
		return;
	}
	if(Notification.permission !== 'granted') return;
	try{
		const note = new Notification(details.title, { body: details.body, icon: details.icon, tag: details.tag });
		setTimeout(()=>{ try{ note.close(); }catch(e){} }, 8000);
	}catch(e){ console.warn('browser notification failed', e); }
}

function handleServerNotification(notification){
	const { refreshFriendInviteIndicator } = getUniversalShared();
	if(!notification || !notification.type) return;
	if(shouldSuppressNotification(notification)) return;
	if(notification.type === 'blog-post' || notification.type === 'blog-comment'){
		const currentRoute = (typeof location !== 'undefined' ? (location.hash || '').replace(/^#/, '') : '') || 'rooms';
		if(currentRoute !== 'blogs'){
			try{ markTopbarRouteUnread('blogs', true); }catch(e){}
		}
	}
	try{ maybePlaySoundForNotification(notification); }catch(e){ console.warn('sound notification failed', e); }
	try{ maybeShowBrowserNotification(notification); }catch(e){ console.warn('browser notification error', e); }
	if(notification.type === 'friend-request' || notification.type === 'room-invite'){
		try{ refreshFriendInviteIndicator(); }catch(e){ console.warn('refresh invites failed', e); }
	}
}

export function bindNotificationHandlers(){
	const { socket } = getUniversalShared();
	if(!socket || socket.__universalNotificationHandlersBound) return;
	socket.__universalNotificationHandlersBound = true;
	socket.on('notification', payload=>{
		try{ handleServerNotification(payload); }catch(err){ console.warn('notification handler failed', err); }
	});
	syncNotificationDaemonSubscription();
}

function getTopbarButton(route){
	const normalized = (route || '').replace(/^#/, '');
	return document.querySelector(`.topbtn[data-route="#${normalized}"]`);
}

function setTopbarButtonHighlight(routeOrButton, highlight){
	const btn = typeof routeOrButton === 'string' ? getTopbarButton(routeOrButton) : routeOrButton;
	if(!btn) return;
	let base = btn.dataset.baseLabel;
	if(!base){
		base = btn.textContent || '';
		btn.dataset.baseLabel = base;
	}
	if(!base) return;
	if(highlight){
		const openBracket = document.createElement('span');
		openBracket.className = 'topbtn-unread-bracket';
		openBracket.setAttribute('aria-hidden', 'true');
		openBracket.textContent = '[';
		const label = document.createElement('span');
		label.className = 'topbtn-unread-label';
		label.textContent = base;
		const closeBracket = document.createElement('span');
		closeBracket.className = 'topbtn-unread-bracket';
		closeBracket.setAttribute('aria-hidden', 'true');
		closeBracket.textContent = ']';
		btn.replaceChildren(openBracket, document.createTextNode(' '), label, document.createTextNode(' '), closeBracket);
		btn.setAttribute('aria-label', `[ ${base} ]`);
	}else{
		btn.textContent = base;
		btn.setAttribute('aria-label', base);
	}
	btn.classList.toggle('topbtn-highlight', !!highlight);
}

function isLikelyDmRoom(roomId){
	if(!roomId || typeof roomId !== 'string') return false;
	const parts = roomId.split(':');
	return parts.length === 2 && Boolean(parts[0]) && Boolean(parts[1]);
}

function isMessagesUnreadRoom(roomId){
	const { state } = getUniversalShared();
	if(isLikelyDmRoom(roomId)) return true;
	const groupChatMap = state && state._groupChatRoomIds && typeof state._groupChatRoomIds === 'object'
		? state._groupChatRoomIds
		: null;
	return !!(groupChatMap && groupChatMap[roomId]);
}

export function updateRoomsAndMessagesTopbarIndicators(){
	const { state } = getUniversalShared();
	let hasRoomUnread = false;
	let hasDmUnread = false;
	const topbarUnread = state.topbarUnread && typeof state.topbarUnread === 'object' ? state.topbarUnread : {};
	Object.entries(state.unread || {}).forEach(([roomId, count])=>{
		if(!count || count <= 0) return;
		if(isMessagesUnreadRoom(roomId)) hasDmUnread = true;
		else hasRoomUnread = true;
	});
	setTopbarButtonHighlight('rooms', hasRoomUnread);
	setTopbarButtonHighlight('messages', hasDmUnread);
	setTopbarButtonHighlight('blogs', !!topbarUnread.blogs);
}

export function markTopbarRouteUnread(route, unread=true){
	const { state } = getUniversalShared();
	if(!route) return;
	if(!state.topbarUnread || typeof state.topbarUnread !== 'object') state.topbarUnread = {};
	state.topbarUnread[route] = !!unread;
	updateRoomsAndMessagesTopbarIndicators();
}

export function clearTopbarRouteUnread(route){
	const { state } = getUniversalShared();
	if(!route || !state.topbarUnread || typeof state.topbarUnread !== 'object') return;
	if(!state.topbarUnread[route]) return;
	delete state.topbarUnread[route];
	updateRoomsAndMessagesTopbarIndicators();
}

export function clearBlogUnreadState(){
	const { api } = getUniversalShared();
	clearTopbarRouteUnread('blogs');
	if(typeof api !== 'function') return Promise.resolve();
	if(blogUnreadClearPromise) return blogUnreadClearPromise;
	blogUnreadClearPromise = Promise.resolve()
		.then(()=> api('/blogs/unread/clear', 'POST', {}))
		.catch(err=>{ console.warn('failed to clear blog unread', err); })
		.finally(()=>{ blogUnreadClearPromise = null; });
	return blogUnreadClearPromise;
}

export function clearPendingScroll(roomId){
	const { state } = getUniversalShared();
	if(!roomId) return;
	if(state.pendingScroll[roomId]) state.pendingScroll[roomId] = 0;
	const btn = document.getElementById('unread-indicator');
	if(btn) btn.remove();
}

export function renderUnreadIndicator(roomId){
	const existing = document.getElementById('unread-indicator');
	if(existing) existing.remove();
}
