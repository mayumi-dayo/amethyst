import { getDesktopShared } from '/desktop/shared.desktop.js';

let activeGroupChatModal = null;

function shared(){
	return getDesktopShared();
}

function normalizeFriendId(entry){
	if(!entry) return '';
	if(typeof entry === 'string') return entry.trim();
	if(typeof entry === 'object'){
		if(typeof entry.uuid === 'string') return entry.uuid.trim();
		if(typeof entry.id === 'string') return entry.id.trim();
	}
	return '';
}

function getRoomChannelMeta(entry){
	if(!entry || typeof entry !== 'object') return { id: '', name: '', type: 'text' };
	const id = typeof entry.channel === 'string' && entry.channel.trim()
		? entry.channel.trim()
		: (typeof entry.id === 'string' ? entry.id.trim() : '');
	const name = typeof entry.name === 'string' && entry.name.trim()
		? entry.name.trim()
		: (typeof entry.label === 'string' ? entry.label.trim() : id);
	const type = String(entry.type || 'text').toLowerCase() === 'voice' ? 'voice' : 'text';
	return { id, name, type };
}

function isDirectMessageRoomId(roomId, userUuid){
	if(!roomId || !userUuid) return false;
	const parts = String(roomId).split(':').map(part=> part.trim()).filter(Boolean);
	if(parts.length !== 2) return false;
	if(!parts.includes(userUuid)) return false;
	return parts.slice().sort().join(':') === roomId;
}

export function isGroupChatRoom(room){
	const { state } = shared();
	const userUuid = state.user?.uuid || '';
	if(!room || !userUuid || typeof room.id !== 'string' || !room.id.trim()) return false;
	if(isDirectMessageRoomId(room.id, userUuid)) return false;
	const channels = Array.isArray(room.channels) ? room.channels : [];
	if(channels.length !== 1) return false;
	const meta = getRoomChannelMeta(channels[0]);
	if(meta.id !== 'dm' || meta.name.toLowerCase() !== 'dm' || meta.type !== 'text') return false;
	const members = Array.isArray(room.members) ? room.members.filter(Boolean) : [];
	return members.includes(userUuid);
}

export function getGroupChatMemberUuids(room, options={}){
	const { state } = shared();
	const includeCurrentUser = !!options.includeCurrentUser;
	const userUuid = state.user?.uuid || '';
	const members = Array.isArray(room?.members) ? room.members.filter(Boolean) : [];
	if(includeCurrentUser) return members.slice();
	return members.filter(memberId=> memberId !== userUuid);
}

async function getGroupChatDisplayParts(room, options={}){
	const { getUser, state } = shared();
	const includeCurrentUser = !!options.includeCurrentUser;
	const memberIds = getGroupChatMemberUuids(room, { includeCurrentUser });
	const users = await Promise.all(memberIds.map(async memberId=>{
		try{ return await getUser(memberId); }catch(e){ return { uuid: memberId, name: memberId, profile: {} }; }
	}));
	const names = users.map(user=> user?.name || user?.uuid || '').filter(Boolean);
	const fallbackName = names.join(', ') || room?.name || room?.id || (state.user?.name || state.user?.uuid || 'Group chat');
	return { memberIds, users, names, fallbackName };
}

export async function getGroupChatDisplayName(room, options={}){
	const details = await getGroupChatDisplayParts(room, options);
	return room?.name || details.fallbackName;
}

export async function hydrateGroupChatCard(cardEl, room, options={}){
	if(!cardEl || !room) return;
	const { state } = shared();
	const titleEl = cardEl.querySelector('.friend-name');
	const statusEl = cardEl.querySelector('.friend-status');
	const avatarEl = cardEl.querySelector('.avatar');
	const details = await getGroupChatDisplayParts(room, { includeCurrentUser: true });
	const roomName = room.name || details.fallbackName;
	const memberCount = details.memberIds.length;
	const preferredUser = details.users.find(user=> user?.uuid && user.uuid !== state.user?.uuid) || details.users[0] || null;
	if(titleEl) titleEl.textContent = roomName;
	if(statusEl) statusEl.textContent = `${memberCount} members`;
	cardEl.dataset.displayName = roomName;
	cardEl.style.removeProperty('--friend-nameplate-url');
	cardEl.style.setProperty('--friend-nameplate-active', '0');
	cardEl.removeAttribute('data-mini-profile-uuid');
	cardEl.removeAttribute('data-uuid');
	if(avatarEl){
		avatarEl.src = room.icon || preferredUser?.profile?.photo || '/import/defaultProfile.jpg';
	}
}

export function closeGroupChatCreateModal(){
	if(!activeGroupChatModal) return;
	if(typeof activeGroupChatModal._escHandler === 'function'){
		document.removeEventListener('keydown', activeGroupChatModal._escHandler);
	}
	activeGroupChatModal.remove();
	activeGroupChatModal = null;
}

async function buildNewGroupChatName(memberIds){
	const { getUser, state } = shared();
	const names = [];
	for(const memberId of memberIds){
		if(memberId === state.user?.uuid){
			names.push(state.user?.name || state.user?.uuid || memberId);
			continue;
		}
		try{
			const user = await getUser(memberId);
			names.push(user?.name || user?.uuid || memberId);
		}catch(e){
			names.push(memberId);
		}
	}
	return names.filter(Boolean).join(', ');
}

function buildFriendNameCard(friendId){
	return `
		<button type="button" class="group-chat-friend-card" data-uuid="${friendId}" data-mini-profile-click-disabled="1" aria-pressed="false">
			<img class="avatar" src="/import/defaultProfile.jpg" alt="" />
			<div class="friend-meta">
				<span class="friend-name">${friendId}</span>
				<span class="group-chat-friend-uuid muted">${friendId}</span>
			</div>
		</button>
	`;
}

export async function openGroupChatCreateModal(options={}){
	const { t, api, state, getUser, applyFriendNameplate } = shared();
	const onCreated = typeof options.onCreated === 'function' ? options.onCreated : null;
	const onSubmit = typeof options.onSubmit === 'function' ? options.onSubmit : null;
	const mode = options.mode === 'add-members' ? 'add-members' : 'create';
	const friendEntries = Array.isArray(options.friendEntries) ? options.friendEntries : [];
	const friendIds = Array.from(new Set(friendEntries.map(entry=> normalizeFriendId(entry)).filter(Boolean)));
	const minSelection = Number.isInteger(options.minSelection) ? Math.max(1, options.minSelection) : (mode === 'add-members' ? 1 : 2);
	const titleText = String(options.titleText || (mode === 'add-members' ? (t('add_member') || 'Add member') : (t('new_group_chat') || 'New group chat')));
	const submitLabel = String(options.submitLabel || (mode === 'add-members' ? (t('add_member') || 'Add member') : (t('create') || 'Create')));
	const emptyText = String(options.emptyText || (t('friends_empty') || 'No friends available.'));
	const minSelectionErrorText = String(options.minSelectionErrorText || (mode === 'add-members'
		? (t('select_friend_to_add_group_chat') || 'Select at least one friend to add.')
		: (t('select_more_friends_for_group_chat') || 'Select at least two friends.')));
	closeGroupChatCreateModal();
	const backdrop = document.createElement('div');
	backdrop.className = 'message-edit-backdrop';
	const modal = document.createElement('div');
	modal.className = 'message-edit-modal message-action-modal window group-chat-create-modal';
	const header = document.createElement('div');
	header.className = 'group-chat-create-header';
	const title = document.createElement('h3');
	title.textContent = titleText;
	const createBtn = document.createElement('button');
	createBtn.type = 'button';
	createBtn.className = 'btn group-chat-create-submit';
	createBtn.textContent = submitLabel;
	createBtn.disabled = true;
	header.appendChild(title);
	header.appendChild(createBtn);
	const list = document.createElement('div');
	list.className = 'group-chat-create-list';
	if(friendIds.length){
		list.innerHTML = friendIds.map(friendId=> buildFriendNameCard(friendId)).join('');
	}else{
		const empty = document.createElement('div');
		empty.className = 'group-chat-create-empty';
		empty.textContent = emptyText;
		list.appendChild(empty);
	}
	modal.appendChild(header);
	modal.appendChild(list);
	backdrop.appendChild(modal);
	document.body.appendChild(backdrop);
	activeGroupChatModal = backdrop;

	const selectedIds = new Set();
	const syncCreateState = ()=>{
		list.querySelectorAll('.group-chat-friend-card[data-uuid]').forEach(cardEl=>{
			const friendId = cardEl.dataset.uuid || '';
			const isSelected = selectedIds.has(friendId);
			cardEl.classList.toggle('is-selected', isSelected);
			cardEl.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
		});
		createBtn.disabled = selectedIds.size < minSelection;
	};
	const close = ()=>{ if(activeGroupChatModal === backdrop) closeGroupChatCreateModal(); };
	const escHandler = (ev)=>{
		if(ev.key === 'Escape'){
			ev.preventDefault();
			close();
		}
	};
	backdrop._escHandler = escHandler;
	document.addEventListener('keydown', escHandler);
	backdrop.addEventListener('click', (ev)=>{ if(ev.target === backdrop) close(); });
	list.addEventListener('click', (ev)=>{
		const cardEl = ev.target.closest('.group-chat-friend-card[data-uuid]');
		if(!cardEl) return;
		const friendId = cardEl.dataset.uuid || '';
		if(!friendId) return;
		if(selectedIds.has(friendId)) selectedIds.delete(friendId);
		else selectedIds.add(friendId);
		syncCreateState();
	});
	list.querySelectorAll('.group-chat-friend-card[data-uuid]').forEach(async cardEl=>{
		const friendId = cardEl.dataset.uuid || '';
		if(!friendId) return;
		try{
			const user = await getUser(friendId);
			const avatarEl = cardEl.querySelector('.avatar');
			const nameEl = cardEl.querySelector('.friend-name');
			const uuidEl = cardEl.querySelector('.group-chat-friend-uuid');
			if(avatarEl) avatarEl.src = user?.profile?.photo || '/import/defaultProfile.jpg';
			if(nameEl) nameEl.textContent = user?.name || user?.uuid || friendId;
			if(uuidEl) uuidEl.textContent = user?.uuid || friendId;
			applyFriendNameplate(cardEl, user);
		}catch(e){}
	});
	createBtn.addEventListener('click', async ()=>{
		if(selectedIds.size < minSelection){
			alert(minSelectionErrorText);
			return;
		}
		createBtn.disabled = true;
		const originalLabel = createBtn.textContent;
		createBtn.textContent = `${submitLabel}...`;
		try{
			const chosenFriendIds = Array.from(selectedIds);
			if(onSubmit){
				const result = await onSubmit(chosenFriendIds);
				close();
				if(onCreated) await onCreated(result || null);
				return;
			}
			const memberIds = [state.user?.uuid || '', ...Array.from(selectedIds)].filter(Boolean);
			const name = await buildNewGroupChatName(memberIds);
			const createdResp = await api('/rooms', 'POST', {
				name,
				admins: memberIds,
				channels: [{ channel: 'dm', name: 'dm', type: 'text' }]
			});
			const createdRoomId = createdResp?.room?.id;
			if(!createdRoomId) throw new Error('room creation failed');
			const updateResp = await api(`/rooms/${encodeURIComponent(createdRoomId)}/update`, 'POST', {
				members: memberIds
			});
			close();
			if(onCreated) await onCreated(updateResp?.room || createdResp?.room || null);
		}catch(e){
			createBtn.disabled = false;
			createBtn.textContent = originalLabel;
			alert(e?.error || e?.message || 'failed');
		}
	});
	syncCreateState();
	setTimeout(()=>{ try{ list.querySelector('.group-chat-friend-card[data-uuid]')?.focus(); }catch(e){} }, 0);
}
