import { getDesktopShared } from '/desktop/shared.desktop.js';
import {
  getGroupChatDisplayName,
  hydrateGroupChatCard,
  isGroupChatRoom,
  openGroupChatCreateModal
} from '/desktop/groupchat.desktop.js';

const IMAGE_PREVIEW_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|svg)(?:[?#][^\s)]*)?$/i;
const IMAGE_PREVIEW_MARKDOWN_RE = /!\[[^\]]*\]\(([^)\s]+)\)/ig;
const IMAGE_PREVIEW_URL_RE = /(?:https?:\/\/[^\s<>")]+|\/(?:uploads|import)\/[^\s<>")]+)/ig;

function resolveComposerPreviewUrl(rawUrl){
  const value = String(rawUrl || '').trim();
  if(!value) return '';
  try{ return new URL(value, location.origin).toString(); }catch(e){ return value; }
}

function findComposerImagePreviewUrls(text){
  const value = String(text || '');
  const results = [];
  const seen = new Set();
  for(const match of value.matchAll(IMAGE_PREVIEW_MARKDOWN_RE)){
    const url = match && match[1] ? String(match[1]).trim() : '';
    if(url && IMAGE_PREVIEW_EXT_RE.test(url) && !seen.has(url)){
      seen.add(url);
      results.push(url);
    }
  }
  const urls = value.match(IMAGE_PREVIEW_URL_RE) || [];
  urls.forEach(url=>{
    const normalized = String(url || '').trim();
    if(normalized && IMAGE_PREVIEW_EXT_RE.test(normalized) && !seen.has(normalized)){
      seen.add(normalized);
      results.push(normalized);
    }
  });
  return results;
}

function renderComposerImagePreview(previewEl, text){
  if(!previewEl) return;
  const rawUrls = findComposerImagePreviewUrls(text);
  if(!rawUrls.length){
    previewEl.hidden = true;
    previewEl.innerHTML = '';
    return;
  }
  previewEl.innerHTML = '';
  const list = document.createElement('div');
  list.className = 'image-link-preview-list';
  rawUrls.forEach(rawUrl=>{
    const resolvedUrl = resolveComposerPreviewUrl(rawUrl);
    const item = document.createElement('div');
    item.className = 'image-link-preview-item';
    const image = document.createElement('img');
    image.src = resolvedUrl;
    image.alt = rawUrl;
    item.appendChild(image);
    list.appendChild(item);
  });
  previewEl.appendChild(list);
  previewEl.hidden = false;
}

let selectedConversationId = null;

function normalizeFriendId(entry){
  if(!entry) return null;
  if(typeof entry === 'string') return entry.trim();
  if(typeof entry === 'object'){
    if(entry.uuid) return String(entry.uuid).trim();
    if(entry.id) return String(entry.id).trim();
  }
  return null;
}

function isDirectDmRoomId(roomId, userUuid){
  if(!roomId || !userUuid) return false;
  const parts = String(roomId).split(':').map(part=> part.trim()).filter(Boolean);
  if(parts.length !== 2) return false;
  if(!parts.includes(userUuid)) return false;
  return parts.slice().sort().join(':') === roomId;
}

function getOtherParticipantFromDm(roomId, userUuid){
  if(!isDirectDmRoomId(roomId, userUuid)) return null;
  return String(roomId).split(':').find(part=> part !== userUuid) || null;
}

function updateDmLastActivityFromMessage(state, msg){
  if(!msg || !state?.user?.uuid) return;
  if((msg.channel || '') !== 'dm') return;
  const roomId = typeof msg.roomId === 'string' ? msg.roomId.trim() : '';
  if(!roomId) return;
  const ts = Number(msg.ts || msg.createdAt || msg.updatedAt || Date.now());
  if(!Number.isFinite(ts)) return;
  if(!state.dmLastActivity) state.dmLastActivity = {};
  const prev = state.dmLastActivity[roomId];
  if(!prev || ts > prev) state.dmLastActivity[roomId] = ts;
}

export function updateDmLastActivityFromMessages(list){
  const { state } = getDesktopShared();
  if(!Array.isArray(list) || !list.length) return;
  list.forEach(msg=> updateDmLastActivityFromMessage(state, msg));
}

function sortConversationRoomIdsByRecency(state, roomIds){
  const list = Array.isArray(roomIds) ? roomIds.slice() : [];
  const map = state.dmLastActivity || {};
  const collator = (typeof Intl !== 'undefined' && Intl.Collator) ? new Intl.Collator(undefined, { sensitivity: 'base' }) : null;
  list.sort((a, b)=>{
    const ta = map[a] || 0;
    const tb = map[b] || 0;
    if(tb !== ta) return tb - ta;
    if(collator) return collator.compare(a || '', b || '');
    return String(a || '').localeCompare(String(b || ''));
  });
  return list;
}

function buildConversationEntries(friendEntries, rooms){
  const { state } = getDesktopShared();
  const userUuid = state.user?.uuid || '';
  const roomMap = new Map((Array.isArray(rooms) ? rooms : []).map(room=> [room.id, room]));
  const entries = [];
  const seen = new Set();
  const addDirectConversation = (friendUuid)=>{
    if(!friendUuid || friendUuid === userUuid) return;
    const roomId = [userUuid, friendUuid].sort().join(':');
    if(!roomId || seen.has(roomId)) return;
    seen.add(roomId);
    entries.push({ id: roomId, roomId, kind: 'direct', uuid: friendUuid, room: roomMap.get(roomId) || null });
  };

  (Array.isArray(friendEntries) ? friendEntries : []).forEach(entry=> addDirectConversation(normalizeFriendId(entry)));
  Object.keys(state.dmLastActivity || {}).forEach(roomId=>{
    if(!isDirectDmRoomId(roomId, userUuid)) return;
    const otherUuid = getOtherParticipantFromDm(roomId, userUuid);
    if(otherUuid) addDirectConversation(otherUuid);
  });
  (Array.isArray(rooms) ? rooms : []).forEach(room=>{
    if(!isGroupChatRoom(room) || seen.has(room.id)) return;
    seen.add(room.id);
    entries.push({ id: room.id, roomId: room.id, kind: 'group', room, uuid: null });
  });
  const selected = getRenderMessagesSelected();
  if(selected && !seen.has(selected)){
    if(isDirectDmRoomId(selected, userUuid)){
      const otherUuid = getOtherParticipantFromDm(selected, userUuid);
      if(otherUuid) addDirectConversation(otherUuid);
    }else{
      const selectedRoom = roomMap.get(selected);
      if(selectedRoom && isGroupChatRoom(selectedRoom)){
        seen.add(selectedRoom.id);
        entries.push({ id: selectedRoom.id, roomId: selectedRoom.id, kind: 'group', room: selectedRoom, uuid: null });
      }
    }
  }
  const order = sortConversationRoomIdsByRecency(state, entries.map(entry=> entry.roomId));
  const entryMap = new Map(entries.map(entry=> [entry.roomId, entry]));
  return order.map(roomId=> entryMap.get(roomId)).filter(Boolean);
}

function splitUsersByPresence(users, presenceEntryIsOnline){
  const online = [];
  const offline = [];
  (Array.isArray(users) ? users : []).forEach(user=>{
    if(presenceEntryIsOnline(user)) online.push(user);
    else offline.push(user);
  });
  return { online, offline };
}

function renderGroupMemberEntry(user, roomId, escapeHtml){
  const uuid = user?.uuid || '';
  const photo = user?.profile?.photo || '/import/defaultProfile.jpg';
  const name = user?.name || uuid;
  const status = user?.status || '';
  return `<div class="friend" data-uuid="${escapeHtml(uuid)}" data-display-name="${escapeHtml(name)}" data-room-id="${escapeHtml(roomId || '')}"><img class="avatar" src="${escapeHtml(photo)}"/><div class="friend-meta"><span class="friend-name">${escapeHtml(name)}</span><span class="friend-status">${escapeHtml(status)}</span></div></div>`;
}

export function getRenderMessagesSelected(){
  return selectedConversationId;
}

export function setRenderMessagesSelected(value){
  selectedConversationId = value || null;
  return selectedConversationId;
}

export function getCurrentDmRoomId(){
  return getRenderMessagesSelected();
}

export function rebuildDmLastActivity(){
  const { state } = getDesktopShared();
  state.dmLastActivity = {};
  if(!Array.isArray(state.messages) || !state.messages.length) return;
  updateDmLastActivityFromMessages(state.messages);
}

export function getDmConversationUuids(friendEntries, rooms=[]){
  return buildConversationEntries(friendEntries, rooms).map(entry=> entry.roomId);
}

export function updateDmFriendUnreadBadges(){
  const { state } = getDesktopShared();
  document.querySelectorAll('.messages-side .friend[data-room-id]').forEach(friendEl => {
    const roomId = friendEl.dataset.roomId || '';
    if(!roomId) return;
    const count = state.unread[roomId] || 0;
    let badge = friendEl.querySelector('.friend-unread');
    if(count > 0){
      if(!badge){
        badge = document.createElement('span');
        badge.className = 'room-unread friend-unread';
        friendEl.appendChild(badge);
      }
      badge.textContent = String(count);
      badge.hidden = false;
    }else if(badge){
      badge.hidden = true;
    }
  });
}

export function updateDmFriendOrdering(){
  const { state } = getDesktopShared();
  const listEl = document.querySelector('.messages-side .rooms-list');
  if(!listEl) return;
  const items = Array.from(listEl.querySelectorAll('.friend[data-room-id]'));
  if(!items.length) return;
  const roomIds = items.map(item=> item.dataset.roomId || '').filter(Boolean);
  const sorted = sortConversationRoomIdsByRecency(state, roomIds);
  const order = new Map(sorted.map((roomId, idx)=> [roomId, idx]));
  items.sort((a, b)=> (order.get(a.dataset.roomId) || 0) - (order.get(b.dataset.roomId) || 0));
  items.forEach(item=> listEl.appendChild(item));
  updateDmFriendUnreadBadges();
}

export function handleDmRecencyAfterMessage(msg){
  const { state } = getDesktopShared();
  updateDmLastActivityFromMessage(state, msg);
  if((msg?.channel || '') !== 'dm') return;
  updateDmFriendOrdering();
}

function dmFriendProfilePrefKey(){
  const { state } = getDesktopShared();
  const uid = (state.user && state.user.uuid) ? state.user.uuid : 'anon';
  return `ui:showFriendProfileInDirectMessages:${uid}`;
}

export function getDmFriendProfilePref(){
  try{
    const value = localStorage.getItem(dmFriendProfilePrefKey());
    if(value === null || value === undefined) return false;
    return value === 'true';
  }catch(e){ return false; }
}

export function setDmFriendProfilePref(v){
  const { state, api } = getDesktopShared();
  try{ localStorage.setItem(dmFriendProfilePrefKey(), v ? 'true' : 'false'); }catch(e){}
  try{ if(state.user) state.user.showFriendProfileInDirectMessages = !!v; }catch(e){}
  try{ api('/settings', 'POST', { showFriendProfileInDirectMessages: !!v }); }catch(e){}
}

export async function handleDmFileUpload(file, { roomIdOverride, chatEl, textareaEl } = {}){
  const shared = getDesktopShared();
  const {
    state,
    uploadFile,
    socket,
    api,
    normalizeMessage,
    insertMessagesToState,
    appendMessageToActiveChat,
    clearPendingReply,
    emitActivity,
    isNearBottom
  } = shared;
  if(!file || !state.user) return;
  const dmRoomId = roomIdOverride || getCurrentDmRoomId();
  if(!dmRoomId) return;
  const chatElement = chatEl || document.getElementById('dm-chat');
  try{
    const uploaded = await uploadFile(file);
    if(!uploaded || !uploaded.url) throw new Error('upload failed');
    if(textareaEl){
      const url = uploaded.url || '';
      const name = uploaded.name || file.name || 'file';
      const type = uploaded.type || file.type || '';
      const isVid = /^(video\/)/.test(type) || /\.(mp4|webm|ogg)(\?.*)?$/i.test(name);
      const isImg = /^(image\/)/.test(type) || /\.(png|jpe?g|gif|webp|bmp|svg)(\?.*)?$/i.test(name);
      const start = textareaEl.selectionStart || 0;
      const end = textareaEl.selectionEnd || 0;
      const value = textareaEl.value || '';
      const inserted = isImg || isVid ? `\n![${name}](${url})\n` : `\n[${name}](${url})\n`;
      textareaEl.value = value.slice(0, start) + inserted + value.slice(end);
      const nextPos = start + inserted.length;
      textareaEl.selectionStart = nextPos;
      textareaEl.selectionEnd = nextPos;
      try{ textareaEl.dispatchEvent(new Event('input', { bubbles: true })); }catch(e){}
      textareaEl.focus();
      return;
    }
    const attachmentName = uploaded.name || file.name || 'file';
    const attachmentType = uploaded.type || file.type || '';
    const payload = { roomId: dmRoomId, channel: 'dm', text: '', attachments: [{ name: attachmentName, url: uploaded.url, type: attachmentType }] };
    const replyMeta = state.pendingReply;
    if(replyMeta && replyMeta.roomId === dmRoomId && (!replyMeta.channel || replyMeta.channel === 'dm')) payload.replyTo = replyMeta.messageId;
    if(socket && socket.connected){
      socket.emit('message', payload);
    }else{
      try{
        const resp = await api('/messages', 'POST', payload);
        const created = resp && resp.msg ? normalizeMessage(resp.msg) : null;
        if(created){
          insertMessagesToState([created]);
          const wasNear = chatElement ? isNearBottom(chatElement) : true;
          await appendMessageToActiveChat(created, { wasNearBottom: wasNear });
          handleDmRecencyAfterMessage(created);
        }
      }catch(err){
        alert('attach failed');
      }
    }
    clearPendingReply({ roomId: dmRoomId, channel: 'dm' });
    try{ emitActivity(); }catch(e){}
  }catch(err){
    alert('upload failed');
  }
}

export async function renderMessagesPage(el){
  const shared = getDesktopShared();
  const {
    state,
    t,
    api,
    hideMiniProfile,
    updateFriendInviteIndicatorFromData,
    updateRoomChannelCacheFromRooms,
    getUser,
    renderDirectMessageFriendProfilePanel,
    wireMobileProfileFriendsPanel,
    populateFriendPreviewList,
    attachMiniProfileHover,
    qsa,
    qs,
    setFriendStatusText,
    applyFriendNameplate,
    updateDmFriendUnreadBadges,
    updateDmFriendOrdering,
    renderRoute,
    emitActivity,
    fetchRoomSettingsFromServer,
    applyRoomBackground,
    socket,
    clearPendingScroll,
    renderUnreadIndicator,
    setActiveConversationFocus,
    renderTypingIndicator,
    ensureConversationHistory,
    getConversationMessages,
    renderMessageGroups,
    applyUnreadMessageHighlight,
    updateChannelWelcomeHeader,
    attachInfiniteScroll,
    maybeScroll,
    clearDraft,
    normalizeMessage,
    insertMessagesToState,
    appendMessageToActiveChat,
    getDraft,
    setDraft,
    emitTyping,
    updatePresenceIndicators,
    updateReplyPreviewUI,
    escapeHtml,
    clearPendingReply,
    isNearBottom,
    presenceEntryIsOnline,
    openUserProfilePopup
  } = shared;

  if(!state.user) return el.innerHTML = '<p>Please login</p>';
  hideMiniProfile(true);
  const fr = await api('/friends','GET');
  try{ updateFriendInviteIndicatorFromData(fr); }catch(e){}
  const showFriendProfilePanel = (()=>{
    try{
      if(state.user && typeof state.user.showFriendProfileInDirectMessages !== 'undefined') return !!state.user.showFriendProfileInDirectMessages;
      return getDmFriendProfilePref();
    }catch(e){ return false; }
  })();
  const roomsRes = await api('/rooms','GET');
  const allRooms = roomsRes.rooms || [];
  updateRoomChannelCacheFromRooms(allRooms);
  if(state.activeRoomId && allRooms.some(rm=>rm.id===state.activeRoomId)){
    state.lastRoomBeforeMessages = state.activeRoomId;
  }

  const conversations = buildConversationEntries(fr.friends || [], allRooms);
  const currentSelected = getRenderMessagesSelected();
  const selectedConversation = conversations.find(entry=> entry.roomId === currentSelected) || conversations[0] || null;
  const selectedRoomId = selectedConversation?.roomId || null;
  setRenderMessagesSelected(selectedRoomId);
  let selectedFriend = null;
  if(selectedConversation?.kind === 'direct' && selectedConversation.uuid){
    try{ selectedFriend = await getUser(selectedConversation.uuid); }catch(e){ selectedFriend = null; }
  }
  let selectedGroupUsers = [];
  let selectedGroupName = '';
  if(selectedConversation?.kind === 'group' && selectedConversation.room){
    selectedGroupName = await getGroupChatDisplayName(selectedConversation.room, { includeCurrentUser: true });
    selectedGroupUsers = await Promise.all((selectedConversation.room.members || []).map(async memberId=>{
      try{ return await getUser(memberId); }catch(e){ return { uuid: memberId, name: memberId, profile: {}, status: '' }; }
    }));
  }
  const memberGroups = splitUsersByPresence(selectedGroupUsers, presenceEntryIsOnline || (()=> false));
  const customizeLabel = t('customize_chat') || 'Customise chat';
  const membersEmptyLabel = t('room_members_empty') || 'No members yet';
  const dmProfilePanelHtml = (showFriendProfilePanel && selectedConversation?.kind === 'direct' && selectedFriend)
    ? `
      <div class="side-panel members-side dm-profile-side" id="dm-profile-side">
        <div class="dm-profile-panel-host">
          ${renderDirectMessageFriendProfilePanel(selectedFriend)}
        </div>
      </div>`
    : (selectedConversation?.kind === 'group'
      ? `
      <div class="side-panel members-side" id="dm-members-side">
        <div class="rooms-list">
          <div class="members-group" data-group="online">
            <div class="members-group-body">${memberGroups.online.map(user=> renderGroupMemberEntry(user, selectedRoomId, escapeHtml)).join('')}</div>
          </div>
          <div class="members-group" data-group="offline">
            <div class="members-group-body">${memberGroups.offline.length ? memberGroups.offline.map(user=> renderGroupMemberEntry(user, selectedRoomId, escapeHtml)).join('') : `<div class="members-group-empty">${escapeHtml(membersEmptyLabel)}</div>`}</div>
          </div>
        </div>
      </div>`
      : '')
    ;
  let dmHeaderHtml = `<h3>${t('messages')}</h3>`;
  if(selectedConversation?.kind === 'direct'){
    dmHeaderHtml = `
      <div class="dm-header-row">
        <div id="dm-header" class="friend dm-header" data-room-id="${escapeHtml(selectedRoomId || '')}" data-uuid="${escapeHtml(selectedConversation.uuid || '')}" data-presence-uuid="${escapeHtml(selectedConversation.uuid || '')}" data-mini-profile-click-disabled="1">
          <img class="avatar" src="${escapeHtml(selectedFriend?.profile?.photo || '/import/defaultProfile.jpg')}"/>
          <div class="friend-meta">
            <span class="friend-name">${escapeHtml(selectedFriend?.name || selectedConversation.uuid || '')}</span>
            <span class="friend-status muted">${escapeHtml(selectedFriend?.status || '')}</span>
          </div>
        </div>
        <button id="dm-customize-btn" class="btn dm-customize-btn">${customizeLabel}</button>
      </div>`;
  }else if(selectedConversation?.kind === 'group'){
    const preferredUser = selectedGroupUsers.find(user=> user?.uuid !== state.user?.uuid) || selectedGroupUsers[0] || null;
    dmHeaderHtml = `
      <div class="dm-header-row">
        <div id="dm-header" class="friend dm-header group-chat-header" data-room-id="${escapeHtml(selectedRoomId || '')}" data-mini-profile-click-disabled="1">
          <img class="avatar" src="${escapeHtml(selectedConversation.room?.icon || preferredUser?.profile?.photo || '/import/defaultProfile.jpg')}"/>
          <div class="friend-meta">
            <span class="friend-name">${escapeHtml(selectedGroupName || selectedConversation.room?.name || 'Group chat')}</span>
            <span class="friend-status muted">${escapeHtml(`${selectedGroupUsers.length} members`)}</span>
          </div>
        </div>
        <button id="dm-customize-btn" class="btn dm-customize-btn">${customizeLabel}</button>
      </div>`;
  }

  const conversationListHtml = conversations.map(entry=>{
    const initialName = entry.kind === 'group'
      ? (entry.room?.name || (entry.room?.members || []).join(', ') || entry.roomId)
      : (entry.uuid || entry.roomId);
    return `<div class="friend${selectedRoomId === entry.roomId ? ' active' : ''}${entry.kind === 'group' ? ' group-chat-entry' : ''}" data-room-id="${escapeHtml(entry.roomId)}"${entry.uuid ? ` data-uuid="${escapeHtml(entry.uuid)}"` : ''} data-kind="${entry.kind}" data-mini-profile-click-disabled="1"><img class="avatar" src="/import/defaultProfile.jpg"/><div class="friend-meta"><span class="friend-name">${escapeHtml(initialName)}</span><span class="friend-status"></span></div></div>`;
  }).join('');

  el.innerHTML = `
    <div class="layout">
      <div class="side-panel messages-side">
  <div class="messages-side-header"><span>${t('direct_messages')}</span><button id="group-chat-create-btn" class="btn message-add-btn" type="button" aria-label="${escapeHtml(t('new_group_chat') || 'New group chat')}">+</button></div>
    <div class="rooms-list">
  ${conversationListHtml}
        </div>
      </div>
      <div class="right-panel">
        <div class="panel room-view">
          ${dmHeaderHtml}
          <div id="dm-chat" class="chat-history"></div>
        </div>
        <div class="panel input-panel">
          <div id="dm-image-preview" class="reply-preview" hidden></div>
          <div id="dm-reply-preview" class="reply-preview" hidden></div>
          <div id="typing-indicator-dm-${escapeHtml(selectedRoomId || 'none')}" class="typing-indicator" style="display:none"></div>
          <div class="chat-input-row">
            <button id="dm-attach-btn" class="btn">🖼️</button>
            <input id="dm-file-input" type="file" accept="*/*" style="display:none" />
            <textarea id="dm-input" rows="1" style="flex:1" placeholder="${t('send')}"></textarea>
            <button id="dm-send" class="btn">${t('send')}</button>
          </div>
        </div>
      </div>
      ${dmProfilePanelHtml}
    </div>
  `;
  if(showFriendProfilePanel && selectedConversation?.kind === 'direct' && selectedFriend){
    wireMobileProfileFriendsPanel(el);
    populateFriendPreviewList('#dm-friend-profile-friends-list', selectedFriend.friends || [], Math.max((selectedFriend.friends || []).length, 6));
  }
  const conversationMap = new Map(conversations.map(entry=> [entry.roomId, entry]));
  el.querySelectorAll('.messages-side .friend[data-room-id]').forEach(async cardEl=>{
    const roomId = cardEl.dataset.roomId || '';
    const entry = conversationMap.get(roomId);
    if(!entry) return;
    if(entry.kind === 'group'){
      await hydrateGroupChatCard(cardEl, entry.room || { id: roomId, members: [] });
      return;
    }
    const uuid = entry.uuid || '';
    if(uuid) attachMiniProfileHover(cardEl, uuid);
    try{
      const user = await getUser(uuid);
      const img = cardEl.querySelector('.avatar'); if(img) img.src = user.profile?.photo || '/import/defaultProfile.jpg';
      const nameEl = cardEl.querySelector('.friend-name'); if(nameEl) nameEl.textContent = user.name || user.uuid;
      const statusEl = cardEl.querySelector('.friend-status'); if(statusEl) setFriendStatusText(statusEl, user.status || '');
      applyFriendNameplate(cardEl, user);
    }catch(e){}
  });
  el.querySelectorAll('#dm-members-side .friend[data-uuid]').forEach(fe=>{
    const uuid = fe.dataset.uuid || '';
    if(uuid) attachMiniProfileHover(fe, uuid);
    const memberUser = selectedGroupUsers.find(user=> user?.uuid === uuid) || null;
    if(memberUser) applyFriendNameplate(fe, memberUser);
  });
  const dmHeaderEl = el.querySelector('#dm-header');
  if(selectedConversation?.kind === 'direct' && dmHeaderEl && selectedConversation.uuid){
    attachMiniProfileHover(dmHeaderEl, selectedConversation.uuid);
  }

  qsa('.messages-side .friend[data-room-id]').forEach(f=>f.addEventListener('click', async (ev)=>{
    const roomId = ev.currentTarget.dataset.roomId || '';
    if(!roomId || roomId === selectedRoomId) return;
    setRenderMessagesSelected(roomId);
    await renderMessagesPage(el);
    try{ emitActivity(); }catch(e){}
  }));
  qs('#group-chat-create-btn')?.addEventListener('click', ()=>{
    openGroupChatCreateModal({
      friendEntries: fr.friends || [],
      onCreated: async (room)=>{
        if(room?.id) setRenderMessagesSelected(room.id);
        await renderMessagesPage(el);
      }
    });
  });
  updateDmFriendUnreadBadges();
  updateDmFriendOrdering();

  if(selectedConversation?.kind === 'direct' && selectedFriend){
    const header = qs('#dm-header');
    if(header){
      applyFriendNameplate(header, selectedFriend);
    }
  }
  const customizeBtn = qs('#dm-customize-btn');
  if(customizeBtn){
    customizeBtn.addEventListener('click', (ev)=>{
      ev.stopPropagation();
      if(!selectedRoomId) return;
      state.dmSettingsTarget = selectedRoomId;
      try{ sessionStorage.setItem('dmSettingsTarget', selectedRoomId); }catch(e){}
      location.hash = '#dm-settings';
      renderRoute();
    });
  }
  qsa('#dm-members-side .friend').forEach(f=>f.addEventListener('click', (ev)=>{
    const uid = ev.currentTarget.dataset.uuid || '';
    if(uid) openUserProfilePopup(uid);
  }));

  if(!selectedConversation || !selectedRoomId){
    setActiveConversationFocus(null, null);
    qs('#dm-chat').innerHTML = `<div class="msg">${t('select_friend')}</div>`;
    return;
  }

  state.activeRoomId = selectedRoomId;
  try{ await fetchRoomSettingsFromServer(selectedRoomId); }catch(e){}
  const dmBgSource = selectedConversation.kind === 'group'
    ? (selectedConversation.room || { id: selectedRoomId, background: null })
    : { id: selectedRoomId, background: selectedFriend?.profile?.banner || '/import/defaultRoomBanner.jpg' };
  const mainContainer = document.getElementById('main');
  if(mainContainer){
    applyRoomBackground(mainContainer, dmBgSource);
  }
  if(socket && socket.connected && state.activeRoomId){ try{ socket.emit('join', state.activeRoomId); }catch(e){} }
  clearPendingScroll(state.activeRoomId);
  renderUnreadIndicator(state.activeRoomId);
  setActiveConversationFocus(selectedRoomId, 'dm');
  renderTypingIndicator(selectedRoomId, 'dm');
  const chat = qs('#dm-chat');
  if(chat){ chat.innerHTML = `<div class="chat-loading">${t('loading') || 'Loading...'}</div>`; }
  await ensureConversationHistory(selectedRoomId, 'dm');
  const msgs = getConversationMessages(selectedRoomId, 'dm');
  await renderMessageGroups(chat, msgs);
  applyUnreadMessageHighlight(selectedRoomId, 'dm', chat);
  updateChannelWelcomeHeader(chat, selectedRoomId, 'dm', 'dm');
  attachInfiniteScroll(chat, selectedRoomId, 'dm', {
    onAfterRender: ()=> updateChannelWelcomeHeader(chat, selectedRoomId, 'dm', 'dm')
  });
  maybeScroll(chat);

  const dmAttachBtn = el.querySelector('#dm-attach-btn');
  const dmFileInput = el.querySelector('#dm-file-input');
  const dmInput = el.querySelector('#dm-input');
  dmAttachBtn?.addEventListener('click', ()=> dmFileInput?.click());
  dmFileInput?.addEventListener('change', async (ev)=>{
    const f = ev.target.files && ev.target.files[0]; if(!f) return;
    try{
      await handleDmFileUpload(f, { roomIdOverride: selectedRoomId, chatEl: chat, textareaEl: dmInput });
    }finally{
      dmFileInput.value = '';
    }
  });

  const dmSendBtn = el.querySelector('#dm-send');
  const dmImagePreviewEl = el.querySelector('#dm-image-preview');
  const syncDmImagePreview = ()=> renderComposerImagePreview(dmImagePreviewEl, dmInput?.value || '');
  dmSendBtn?.addEventListener('click', async ()=>{
    const text = dmInput?.value; if(!text) return;
    const replyMeta = state.pendingReply;
    if(socket && socket.connected){
      const payload = { roomId: selectedRoomId, channel: 'dm', text };
      if(replyMeta && replyMeta.roomId === selectedRoomId && (!replyMeta.channel || replyMeta.channel === 'dm')){
        payload.replyTo = replyMeta.messageId;
      }
      socket.emit('message', payload);
      socket.emit('typing:stop', { roomId: selectedRoomId, channel: 'dm' });
      if(dmInput){
        dmInput.value = '';
        try{ dmInput.dispatchEvent(new Event('input', { bubbles: true })); }catch(e){}
      }
      syncDmImagePreview();
      try{ clearDraft(selectedRoomId, 'dm'); }catch(e){}
      try{ localStorage.removeItem(`caret:${(state.user?.uuid)||'anon'}:${selectedRoomId}:dm`); }catch(e){}
      clearPendingReply({ roomId: selectedRoomId, channel: 'dm' });
      maybeScroll(chat);
      try{ emitActivity(); }catch(e){}
      return;
    }
    try{
      const payload = { roomId: selectedRoomId, channel: 'dm', text };
      if(replyMeta && replyMeta.roomId === selectedRoomId && (!replyMeta.channel || replyMeta.channel === 'dm')){
        payload.replyTo = replyMeta.messageId;
      }
      const resp = await api('/messages','POST', payload);
      const created = resp && resp.msg ? normalizeMessage(resp.msg) : null;
      try{ clearDraft(selectedRoomId, 'dm'); }catch(e){}
      try{ localStorage.removeItem(`caret:${(state.user?.uuid)||'anon'}:${selectedRoomId}:dm`); }catch(e){}
      if(dmInput){
        dmInput.value = '';
        try{ dmInput.dispatchEvent(new Event('input', { bubbles: true })); }catch(e){}
      }
      syncDmImagePreview();
      clearPendingReply({ roomId: selectedRoomId, channel: 'dm' });
      if(created){
        insertMessagesToState([created]);
        const wasNear = chat ? isNearBottom(chat) : true;
        await appendMessageToActiveChat(created, { wasNearBottom: wasNear });
        handleDmRecencyAfterMessage(created);
      }
      try{ emitActivity(); }catch(e){}
    }catch(e){
      alert('send failed');
    }
  });
  const dmTa = dmInput;
  if(dmTa){
    try{
      const d = getDraft(selectedRoomId, 'dm'); if(typeof d === 'string') dmTa.value = d;
      try{ dmTa.dispatchEvent(new Event('input', { bubbles: true })); }catch(e){}
      try{
        const posRaw = localStorage.getItem(`caret:${(state.user?.uuid)||'anon'}:${selectedRoomId}:dm`);
        if(posRaw){ const pos = JSON.parse(posRaw); if(pos && typeof pos.s==='number' && typeof pos.e==='number'){ dmTa.selectionStart = pos.s; dmTa.selectionEnd = pos.e; } }
      }catch(e){}
      dmTa.addEventListener('input', ()=> setDraft(selectedRoomId, 'dm', dmTa.value));
      const saveCaret = ()=>{
        try{ const s = dmTa.selectionStart||0, e = dmTa.selectionEnd||0; localStorage.setItem(`caret:${(state.user?.uuid)||'anon'}:${selectedRoomId}:dm`, JSON.stringify({s,e})); }catch(e){}
      };
      dmTa.addEventListener('input', saveCaret);
      dmTa.addEventListener('keyup', saveCaret);
      dmTa.addEventListener('mouseup', saveCaret);
      dmTa.addEventListener('click', saveCaret);
      dmTa.addEventListener('select', saveCaret);
    }catch(e){}
    dmTa.addEventListener('input', ()=>{
      emitTyping(selectedRoomId, 'dm');
      syncDmImagePreview();
    });
    dmTa.addEventListener('paste', async (ev)=>{
      const files = Array.from(ev.clipboardData?.files || []).filter(file=> /^image\//.test(file.type || ''));
      if(!files.length) return;
      ev.preventDefault();
      for(const file of files){
        await handleDmFileUpload(file, { roomIdOverride: selectedRoomId, chatEl: chat, textareaEl: dmTa });
      }
    });
    dmTa.addEventListener('keydown', async (ev)=>{
      if(ev.key === 'Enter' && !ev.shiftKey){ ev.preventDefault(); dmSendBtn?.click(); }
    });
    syncDmImagePreview();
  }
  try{ updatePresenceIndicators(); }catch(e){}
  updateReplyPreviewUI();
}