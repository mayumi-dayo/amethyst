import { getUniversalShared } from '/universal/shared.js';

let lastActivityEmit = 0;
let typingTimer = null;

function ensureFriendStatusTextEl(container){
	if(!container) return null;
	let textEl = container.querySelector('.friend-status-text');
	if(textEl) return textEl;
	let existingText = '';
	try{
		Array.from(container.childNodes || []).forEach(node=>{
			if(node && node.nodeType === 3){
				existingText += node.textContent || '';
				container.removeChild(node);
			}
		});
	}catch(e){}
	textEl = document.createElement('span');
	textEl.className = 'friend-status-text';
	if(existingText && existingText.trim()) textEl.textContent = existingText.trim();
	container.appendChild(textEl);
	return textEl;
}

export function emitActivity(){
	const { socket } = getUniversalShared();
	if(!socket || !socket.connected) return;
	const now = Date.now();
	if(now - lastActivityEmit < 5000) return;
	lastActivityEmit = now;
	try{ socket.emit('activity'); }catch(e){}
}

export function bindTypingTelemetry(){
	const { socket } = getUniversalShared();
	if(!socket || socket.__typingTelemetryBound) return;
	socket.__typingTelemetryBound = true;
	socket.on('typing:start', (data)=>{
		try{
			console.log('typing:start received', data);
			if(data) updateTypingIndicator({ ...data, isTyping: true });
		}catch(e){ console.warn('typing:start failed', e); }
	});
	socket.on('typing:stop', (data)=>{
		try{
			console.log('typing:stop received', data);
			if(data) updateTypingIndicator({ ...data, isTyping: false });
		}catch(e){ console.warn('typing:stop failed', e); }
	});
}

export function emitTyping(roomId, channel){
	const { socket } = getUniversalShared();
	if(!socket || !socket.connected || !roomId || !channel) return;
	try{
		socket.emit('typing:start', { roomId, channel });
		clearTimeout(typingTimer);
		typingTimer = setTimeout(()=>{
			try{ socket.emit('typing:stop', { roomId, channel }); }catch(e){}
		}, 3000);
	}catch(e){}
}

function updateTypingIndicator(data){
	const { state } = getUniversalShared();
	if(!data || !data.roomId || !data.channel) return;
	const { roomId, channel, uuid, isTyping } = data;
	console.log('updateTypingIndicator', { roomId, channel, uuid, isTyping });
	if(!state._typing[roomId]) state._typing[roomId] = {};
	if(!state._typing[roomId][channel]) state._typing[roomId][channel] = {};

	if(isTyping){
		state._typing[roomId][channel][uuid] = Date.now();
	}else{
		delete state._typing[roomId][channel][uuid];
	}

	const now = Date.now();
	Object.keys(state._typing[roomId][channel] || {}).forEach(u=>{
		if(now - state._typing[roomId][channel][u] > 5000){
			delete state._typing[roomId][channel][u];
		}
	});

	console.log('typing state for', roomId, channel, state._typing[roomId][channel]);
	renderTypingIndicator(roomId, channel);
}

export async function renderTypingIndicator(roomId, channel){
	const {
		state,
		t,
		getUser,
		escapeHtml,
		escapeHtmlAttr,
		getRenderMessagesSelected,
		getCurrentDmRoomId
	} = getUniversalShared();
	let indicatorId;
	if(channel === 'dm'){
		const routeName = (location.hash || '').replace('#','') || 'rooms';
		const selectedFriend = getRenderMessagesSelected();
		if(routeName === 'messages' && selectedFriend){
			const currentDmRoomId = getCurrentDmRoomId();
			if(roomId !== currentDmRoomId){
				console.log('Typing indicator event ignored for unfocused DM', roomId, currentDmRoomId);
				return;
			}
			indicatorId = `typing-indicator-dm-${selectedFriend}`;
		}else{
			console.log('Cannot determine DM context for typing indicator');
			return;
		}
	}else{
		indicatorId = `typing-indicator-room-${roomId}-${channel}`;
	}

	console.log('renderTypingIndicator looking for', indicatorId);
	const indicator = document.getElementById(indicatorId);
	if(!indicator){
		console.warn('Typing indicator element not found:', indicatorId);
		return;
	}

	const typingUsers = state._typing[roomId]?.[channel] || {};
	const uuids = Object.keys(typingUsers).filter(u => u !== state.user?.uuid);
	console.log('Typing users (excluding self):', uuids);
	if(uuids.length === 0){
		indicator.style.display = 'none';
		indicator.innerHTML = '';
		return;
	}

	indicator.style.display = 'block';
	const defaultAvatar = '/import/defaultProfile.jpg';
	const typingEntries = await Promise.all(uuids.map(async uuid => {
		try{
			const user = await getUser(uuid);
			return {
				uuid,
				name: user.name || uuid,
				photo: user.profile?.photo ? user.profile.photo : defaultAvatar
			};
		}catch(e){
			return { uuid, name: uuid, photo: defaultAvatar };
		}
	}));

	const personSpan = (entry, suffix='')=>{
		const photoUrl = escapeHtmlAttr(entry.photo || defaultAvatar);
		const displayName = escapeHtml(entry.name || entry.uuid);
		const statusHtml = suffix ? `<span class="typing-indicator-status"> ${escapeHtml(suffix)}</span>` : '';
		return `<span class="typing-indicator-person"><img src="${photoUrl}" alt="" loading="lazy"/><strong>${displayName}</strong>${statusHtml}</span>`;
	};

	const labelIsTyping = t('is_typing') || 'is typing';
	const labelAreTyping = t('are_typing') || 'are typing';
	const labelAnd = t('and') || 'and';
	const labelOthers = t('others') || 'others';

	let html = '';
	if(typingEntries.length === 1){
		html = personSpan(typingEntries[0], `${labelIsTyping}...`);
	}else if(typingEntries.length === 2){
		html = `${personSpan(typingEntries[0], `${labelAnd}`)} ${personSpan(typingEntries[1], `${labelAreTyping}...`)}`;
	}else{
		html = `${personSpan(typingEntries[0], `${labelAnd}`)} ${typingEntries.length - 1} ${labelOthers} ${labelAreTyping}...`;
	}

	console.log('Setting typing indicator text:', html);
	indicator.innerHTML = html;
}

export function setFriendStatusText(container, text){
	const textEl = ensureFriendStatusTextEl(container);
	if(!textEl) return;
	textEl.textContent = text || '';
}

export function presenceEntryIsOnline(entry){
	if(!entry) return false;
	const color = entry.color;
	return color === 'green' || color === 'yellow' || color === 'red';
}

export function updatePresenceIndicators(){
	const { state, updateMembersPanelGrouping } = getUniversalShared();
	try{
		const map = state._presence || {};
		document.querySelectorAll('.friend').forEach(el=>{
			const uuid = el.dataset.uuid;
			const meta = el.querySelector('.friend-meta');
			if(!meta) return;
			const statusEl = meta.querySelector('.friend-status');
			if(statusEl) ensureFriendStatusTextEl(statusEl);
			let dot = el.querySelector('.presence-dot');
			if(!dot){
				dot = document.createElement('span');
				dot.className = 'presence-dot';
				if(statusEl) statusEl.insertBefore(dot, statusEl.firstChild);
				else meta.insertBefore(dot, meta.firstChild);
			}
			const entry = map[uuid];
			let color = '#777';
			if(entry){
				if(entry.color === 'green') color = '#2ecc40';
				else if(entry.color === 'yellow') color = '#f1c40f';
				else if(entry.color === 'red') color = '#e74c3c';
			}
			dot.style.background = color;
			dot.title = entry ? entry.color : 'offline';
		});
		updateMembersPanelGrouping();
		updateProfilePresenceDisplays();
	}catch(e){}
}

export function computePresenceDisplay(user){
	const { state, t } = getUniversalShared();
	const labels = {
		active: t('status_active_label') || 'active',
		idle: t('status_idle_label') || 'idle',
		dnd: t('status_dnd_label') || 'do not disturb',
		offline: t('status_offline_label') || 'offline'
	};
	const result = { color: '#777', label: labels.offline };
	try{
		if(!user || !user.uuid) return result;
		const entry = (state._presence && state._presence[user.uuid]) ? state._presence[user.uuid] : null;
		if(entry && entry.color){
			if(entry.color === 'green'){ result.color = '#2ecc40'; result.label = labels.active; }
			else if(entry.color === 'yellow'){ result.color = '#f1c40f'; result.label = labels.idle; }
			else if(entry.color === 'red'){ result.color = '#e74c3c'; result.label = labels.dnd; }
			else { result.color = '#777'; result.label = labels.offline; }
			return result;
		}
		if(user.dnd){ result.color = '#e74c3c'; result.label = labels.dnd; return result; }
		if(user.lastActivity){
			const idleThreshold = 7 * 60 * 1000;
			if(Date.now() - user.lastActivity < idleThreshold){ result.color = '#2ecc40'; result.label = labels.active; }
			else { result.color = '#f1c40f'; result.label = labels.idle; }
			return result;
		}
	}catch(e){}
	return result;
}

export function updateProfilePresenceDisplays(){
	const { state } = getUniversalShared();
	try{
		const cache = state._users || {};
		document.querySelectorAll('[data-presence-uuid]').forEach(container=>{
			const uuid = container.dataset.presenceUuid;
			if(!uuid) return;
			const userObj = (state.user && state.user.uuid === uuid) ? state.user : (cache[uuid] || { uuid });
			const info = computePresenceDisplay(userObj);
			const dot = container.querySelector('.myspace-presence-dot');
			if(dot) dot.style.background = info.color;
			const textEl = container.querySelector('.myspace-presence-text');
			if(textEl) textEl.textContent = `-- ${info.label} --`;
		});
	}catch(e){}
}

export function getClientTimezonePayload(){
	try{
		const now = new Date();
		const payload = { clientTimeString: now.toString() };
		const offset = -now.getTimezoneOffset();
		if(Number.isFinite(offset)) payload.clientOffsetMinutes = offset;
		try{
			const tzName = Intl.DateTimeFormat().resolvedOptions().timeZone;
			if(tzName) payload.clientTimezone = tzName;
		}catch(e){}
		return payload;
	}catch(e){ return {}; }
}

export function getClientTimezoneQueryParams(){
	const payload = getClientTimezonePayload();
	const query = {};
	Object.keys(payload).forEach(key=>{
		const val = payload[key];
		if(val !== undefined && val !== null) query[key] = String(val);
	});
	return query;
}

export function countryEmoji(code){
	if(!code) return '';
	const upper = code.toUpperCase();
	if(upper.length !== 2) return '';
	const a = 0x1F1E6 + (upper.charCodeAt(0) - 65);
	const b = 0x1F1E6 + (upper.charCodeAt(1) - 65);
	return String.fromCodePoint(a, b);
}

export function formatTimezoneDisplay(tz){
	if(!tz) return '';
	try{
		const now = new Date();
		const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz }).format(now);
		const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, timeZoneName: 'short' }).formatToParts(now);
		const tzName = (parts.find(p=>p.type === 'timeZoneName') || {}).value || '';
		let utcLabel = tzName.replace(/^GMT/, 'UTC');
		if(!utcLabel || utcLabel.trim() === '') utcLabel = tz;
		return `${utcLabel} : ${time}`;
	}catch(e){ return ''; }
}

function updateAllTzDisplays(){
	try{
		const els = document.querySelectorAll('.myspace-avatar-tz[data-tz]');
		els.forEach(el=>{
			const tz = el.dataset.tz || '';
			if(!tz){ el.textContent = ''; return; }
			const txt = formatTimezoneDisplay(tz) || '';
			el.textContent = txt;
		});
	}catch(e){}
}

function clearLiveTzUpdater(){
	try{
		if(window._myspaceTzTimeout){
			clearTimeout(window._myspaceTzTimeout);
			window._myspaceTzTimeout = null;
		}
		if(window._myspaceTzInterval){
			clearInterval(window._myspaceTzInterval);
			window._myspaceTzInterval = null;
		}
	}catch(e){}
}

function scheduleLiveTzUpdater(){
	clearLiveTzUpdater();
	if(document.hidden) return;
	updateAllTzDisplays();
	const now = Date.now();
	const msToNextMin = 60000 - (now % 60000);
	window._myspaceTzTimeout = setTimeout(function tick(){
		window._myspaceTzTimeout = null;
		if(document.hidden) return;
		updateAllTzDisplays();
		window._myspaceTzInterval = setInterval(()=>{
			if(document.hidden) return;
			updateAllTzDisplays();
		}, 60000);
	}, msToNextMin);
}

export function initLiveTzUpdater(){
	try{
		if(window._myspaceTzVisibilityBound !== true){
			document.addEventListener('visibilitychange', ()=>{
				if(document.hidden){
					clearLiveTzUpdater();
					return;
				}
				scheduleLiveTzUpdater();
			});
			window._myspaceTzVisibilityBound = true;
		}
		if(window._myspaceTzTimeout || window._myspaceTzInterval) return;
		scheduleLiveTzUpdater();
	}catch(e){}
}