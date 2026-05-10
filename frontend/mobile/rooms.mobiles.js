import { getMobileShared } from '/mobile/shared.mobile.js';
import { isGroupChatRoom } from '/mobile/groupchat.mobile.js';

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

function renderComposerImagePreview(previewEl, text, t){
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

function normalizeChannelEntry(entry){
  if(!entry) return null;
  let type = 'text';
  if(typeof entry === 'object' && entry.type){
    type = String(entry.type).toLowerCase() === 'voice' ? 'voice' : 'text';
  }
  if(typeof entry === 'object'){
    const id = (typeof entry.channel === 'string' && entry.channel.trim()) ? entry.channel.trim()
      : (typeof entry.id === 'string' && entry.id.trim()) ? entry.id.trim()
      : (typeof entry.channelId === 'string' && entry.channelId.trim()) ? entry.channelId.trim()
      : null;
    const nameSource = (typeof entry.name === 'string' && entry.name.trim()) ? entry.name.trim()
      : (typeof entry.channelName === 'string' && entry.channelName.trim()) ? entry.channelName.trim()
      : (typeof entry.label === 'string' && entry.label.trim()) ? entry.label.trim()
      : null;
    if(id && nameSource) return { id, name: nameSource, type };
    if(id) return { id, name: id, type };
  }else if(typeof entry === 'string'){
    const trimmed = entry.trim();
    if(trimmed) return { id: trimmed, name: trimmed, type: 'text' };
  }
  return null;
}

function normalizeChannelList(rawList){
  const result = [];
  const seenIds = new Set();
  (Array.isArray(rawList) ? rawList : []).forEach(entry=>{
    const normalized = normalizeChannelEntry(entry);
    if(!normalized) return;
    if(seenIds.has(normalized.id)) return;
    seenIds.add(normalized.id);
    result.push(normalized);
  });
  return result;
}

let activeCreateRoomModal = null;

export function closeCreateRoomModal(){
  if(!activeCreateRoomModal) return;
  const backdrop = activeCreateRoomModal;
  if(backdrop._escHandler) document.removeEventListener('keydown', backdrop._escHandler);
  backdrop.remove();
  activeCreateRoomModal = null;
}

async function openCreateRoomModal(options={}){
  const { t, api, state, setLastChannel } = getMobileShared();
  const onCreated = typeof options.onCreated === 'function' ? options.onCreated : null;
  closeCreateRoomModal();
  const backdrop = document.createElement('div');
  backdrop.className = 'message-edit-backdrop';
  const modal = document.createElement('div');
  modal.className = 'message-edit-modal window create-room-modal';
  modal.innerHTML = `
    <h3>${String(t('create_room') || 'Create Room')}</h3>
    <div class="create-room-form">
      <label class="create-room-field">
        <span>${String(t('room_name') || 'Room name')}</span>
        <input id="create-room-name" class="amethyst-input" placeholder="${String(t('room_name') || 'Room name')}" />
      </label>
      <label class="create-room-field">
        <span>${String(t('channels_label') || 'Channels')}</span>
        <input id="create-room-channels" class="amethyst-input" placeholder="general,memes" />
        <span class="input-hint">${String(t('hint_channels') || '')}</span>
      </label>
    </div>
    <div class="create-room-error" aria-live="polite"></div>
    <div class="create-room-actions">
      <button type="button" class="btn btn-muted create-room-cancel">${String(t('back') || 'Back')}</button>
      <button type="button" class="btn create-room-submit">${String(t('create') || 'Create')}</button>
    </div>
  `;
  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);
  activeCreateRoomModal = backdrop;

  const nameInput = modal.querySelector('#create-room-name');
  const channelsInput = modal.querySelector('#create-room-channels');
  const errorEl = modal.querySelector('.create-room-error');
  const cancelBtn = modal.querySelector('.create-room-cancel');
  const createBtn = modal.querySelector('.create-room-submit');
  const close = ()=>{ if(activeCreateRoomModal === backdrop) closeCreateRoomModal(); };
  const escHandler = (ev)=>{
    if(ev.key === 'Escape'){
      ev.preventDefault();
      close();
    }
  };
  backdrop._escHandler = escHandler;
  document.addEventListener('keydown', escHandler);
  backdrop.addEventListener('click', (ev)=>{ if(ev.target === backdrop) close(); });
  cancelBtn?.addEventListener('click', close);
  [nameInput, channelsInput].forEach(input=>{
    input?.addEventListener('keydown', (ev)=>{
      if(ev.key === 'Enter'){
        ev.preventDefault();
        createBtn?.click();
      }
    });
  });
  createBtn?.addEventListener('click', async ()=>{
    const name = String(nameInput?.value || '').trim();
    const chStr = String(channelsInput?.value || '').trim();
    if(errorEl) errorEl.textContent = '';
    if(!name){
      if(errorEl) errorEl.textContent = String(t('room_name') || 'Room name');
      nameInput?.focus();
      return;
    }
    const channels = chStr ? chStr.split(',').map(value=> value.trim()).filter(Boolean) : [];
    if(channels.some(channel=> /\s/.test(channel))){
      if(errorEl) errorEl.textContent = String(t('hint_channels') || 'Channel names cannot contain spaces.');
      channelsInput?.focus();
      return;
    }
    if(createBtn) createBtn.disabled = true;
    if(cancelBtn) cancelBtn.disabled = true;
    const originalLabel = createBtn?.textContent || String(t('create') || 'Create');
    if(createBtn) createBtn.textContent = `${String(t('create') || 'Create')}...`;
    try{
      const response = await api('/rooms', 'POST', { name, channels });
      const room = response?.room || null;
      if(room?.id){
        state.activeRoomId = room.id;
        const firstTextChannel = normalizeChannelList(room.channels).find(channel=> channel.type !== 'voice');
        state.activeChannel = firstTextChannel ? firstTextChannel.id : null;
        if(state.activeChannel) try{ setLastChannel(room.id, state.activeChannel); }catch(e){}
      }
      close();
      if(onCreated) await onCreated(room);
    }catch(e){
      if(errorEl) errorEl.textContent = String(e?.error || e?.message || 'err');
      if(createBtn){
        createBtn.disabled = false;
        createBtn.textContent = originalLabel;
      }
      if(cancelBtn) cancelBtn.disabled = false;
    }
  });
  nameInput?.focus();
}

function updateSingleRoomChannelCache(room){
  const { state } = getMobileShared();
  if(!room || !room.id) return [];
  const normalized = normalizeChannelList(room.channels);
  if(!state._roomChannelCache) state._roomChannelCache = {};
  if(!state._groupChatRoomIds) state._groupChatRoomIds = {};
  state._roomChannelCache[room.id] = normalized;
  state._groupChatRoomIds[room.id] = !!isGroupChatRoom(room);
  return normalized;
}

export function updateRoomChannelCacheFromRooms(rooms){
  const { state } = getMobileShared();
  if(!state._roomChannelCache) state._roomChannelCache = {};
  if(!state._groupChatRoomIds) state._groupChatRoomIds = {};
  if(!Array.isArray(rooms)) return {};
  const nextMap = {};
  const nextGroupChatMap = {};
  rooms.forEach(room => {
    if(!room || !room.id) return;
    nextMap[room.id] = normalizeChannelList(room.channels);
    nextGroupChatMap[room.id] = !!isGroupChatRoom(room);
  });
  state._roomChannelCache = Object.assign({}, state._roomChannelCache, nextMap);
  state._groupChatRoomIds = Object.assign({}, state._groupChatRoomIds, nextGroupChatMap);
  return nextMap;
}

export function getRoomChannels(roomId){
  const { state } = getMobileShared();
  if(!roomId) return [];
  if(!state._roomChannelCache) state._roomChannelCache = {};
  const list = state._roomChannelCache[roomId];
  return Array.isArray(list) ? list.slice() : [];
}

function findRoomChannel(roomId, predicate){
  const list = getRoomChannels(roomId);
  return list.find(predicate) || null;
}

export function findChannelById(roomId, channelId){
  if(!channelId) return null;
  return findRoomChannel(roomId, ch => ch.id === channelId);
}

function findChannelByName(roomId, name){
  if(!name) return null;
  const lowered = name.toLowerCase();
  return findRoomChannel(roomId, ch => (ch.name || '').toLowerCase() === lowered);
}

export function resolveChannelId(roomId, value){
  if(!value) return null;
  if(value === 'dm') return 'dm';
  const direct = findChannelById(roomId, value);
  if(direct) return direct.id;
  const byName = findChannelByName(roomId, value);
  return byName ? byName.id : null;
}

function normalizeRoleColor(value){
  if(typeof value !== 'string') return '';
  const trimmed = value.trim();
  if(!trimmed) return '';
  const hex = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  if(!/^[0-9a-f]{6}$/i.test(hex)) return '';
  return '#' + hex.toLowerCase();
}

function cloneRoleAssignmentsMap(assignments, validRoles){
  const result = {};
  const roleSet = Array.isArray(validRoles) ? new Set(validRoles) : null;
  if(assignments && typeof assignments === 'object'){
    Object.entries(assignments).forEach(([memberId, list])=>{
      if(!Array.isArray(list) || !list.length) return;
      const filtered = roleSet ? list.filter(roleName=> roleSet.has(roleName)) : list;
      if(filtered.length) result[memberId] = filtered.slice();
    });
  }
  return result;
}

function updateSingleRoomRoleCache(room){
  const { state } = getMobileShared();
  if(!room || !room.id) return;
  if(!state._roomRoleMeta) state._roomRoleMeta = {};
  const roles = Array.isArray(room.roles) ? room.roles.slice() : [];
  const colorsRaw = (room.roleColors && typeof room.roleColors === 'object') ? room.roleColors : {};
  const colors = {};
  Object.entries(colorsRaw).forEach(([roleName, color])=>{
    const normalized = normalizeRoleColor(color);
    if(normalized && roles.includes(roleName)) colors[roleName] = normalized;
  });
  const assignments = cloneRoleAssignmentsMap(room.roleAssignments, roles);
  state._roomRoleMeta[room.id] = { roles, assignments, colors };
}

export function updateRoomRoleCacheFromRooms(rooms){
  const { state } = getMobileShared();
  if(!Array.isArray(rooms)) return;
  if(!state._roomRoleMeta) state._roomRoleMeta = {};
  rooms.forEach(room=> updateSingleRoomRoleCache(room));
}

function lastChannelKey(roomId){
  const { state } = getMobileShared();
  const uid = (state.user && state.user.uuid) ? state.user.uuid : 'anon';
  return `lastChannel:${uid}:${roomId}`;
}

export function getLastChannel(roomId){
  try{ if(!roomId) return null; return localStorage.getItem(lastChannelKey(roomId)) || null; }catch(e){ return null; }
}

export function setLastChannel(roomId, channel){
  try{ if(!roomId || !channel) return; localStorage.setItem(lastChannelKey(roomId), channel); }catch(e){}
}

export function splitMembersByPresence(uuids){
  const { state, presenceEntryIsOnline } = getMobileShared();
  const result = { online: [], offline: [] };
  (Array.isArray(uuids) ? uuids : []).forEach(uuid=>{
    const entry = state._presence ? state._presence[uuid] : null;
    if(presenceEntryIsOnline(entry)) result.online.push(uuid);
    else result.offline.push(uuid);
  });
  return result;
}

function roomSettingsKey(roomId){
  return `roomSettings:${roomId}`;
}

export function getRoomSettings(roomId){
  const { isDMRoomId } = getMobileShared();
  const disableDefault = isDMRoomId(roomId);
  if(!roomId) return { notifySound: true, notifyBrowser: true, notificationChannel: '', customBackground: '', disableBackgrounds: disableDefault };
  try{
    const v = localStorage.getItem(roomSettingsKey(roomId));
    if(!v) return { notifySound: true, notifyBrowser: true, notificationChannel: '', customBackground: '', disableBackgrounds: disableDefault };
    const parsed = JSON.parse(v);
    if(typeof parsed.notifySound === 'undefined') parsed.notifySound = true;
    if(typeof parsed.notifyBrowser === 'undefined') parsed.notifyBrowser = true;
    if(typeof parsed.notificationChannel === 'undefined') parsed.notificationChannel = '';
    if(typeof parsed.customBackground === 'undefined') parsed.customBackground = '';
    if(typeof parsed.disableBackgrounds === 'undefined') parsed.disableBackgrounds = disableDefault;
    return parsed;
  }catch(e){ return { notifySound: true, notifyBrowser: true, notificationChannel: '', customBackground: '', disableBackgrounds: disableDefault }; }
}

export async function fetchRoomSettingsFromServer(roomId){
  const { api, state } = getMobileShared();
  if(!roomId) return;
  try{
    const res = await api('/room-settings/' + encodeURIComponent(roomId), 'GET');
    const settings = (res && res.settings) ? res.settings : {};
    const local = getRoomSettings(roomId);
    const merged = Object.assign({}, local, settings);
    try{ localStorage.setItem(roomSettingsKey(roomId), JSON.stringify(merged)); }catch(e){}
    state._roomSettingsSynced[roomId] = true;
    return merged;
  }catch(e){ }
}

export function setRoomSettings(roomId, settings){
  const { api } = getMobileShared();
  if(!roomId) return;
  try{ const merged = Object.assign({}, getRoomSettings(roomId), settings || {}); localStorage.setItem(roomSettingsKey(roomId), JSON.stringify(merged)); }catch(e){}
  try{ api('/room-settings/' + encodeURIComponent(roomId), 'POST', settings || {}).catch(()=>{}); }catch(e){}
}

export function scheduleVoiceChannelJoin(roomId, channelRecord){
  const { voiceState, openVoiceChannel, leaveVoiceChannel } = getMobileShared();
  if(!roomId || !channelRecord) return;
  const targetChannelId = channelRecord.id;
  const isSwitching = voiceState.joined && voiceState.currentChannelId && voiceState.currentChannelId !== targetChannelId;
  const doJoin = () => openVoiceChannel(roomId, channelRecord);
  if(isSwitching){
    leaveVoiceChannel('switch');
    if(voiceState.pendingVoiceJoinTimer) clearTimeout(voiceState.pendingVoiceJoinTimer);
    voiceState.pendingVoiceJoinTimer = setTimeout(()=>{
      voiceState.pendingVoiceJoinTimer = null;
      doJoin();
    }, 100);
    return;
  }
  if(voiceState.pendingVoiceJoinTimer){
    clearTimeout(voiceState.pendingVoiceJoinTimer);
    voiceState.pendingVoiceJoinTimer = null;
  }
  doJoin();
}

export function enableRoomDragSorting(listEl){
  const { api } = getMobileShared();
  if(!listEl) return;
  const rooms = Array.from(listEl.querySelectorAll('.room[data-id]'));
  if(!rooms.length) return;
  const dragState = { draggingEl: null };
  const handleDragStart = ev=>{
    const target = ev.currentTarget;
    if(!target) return;
    dragState.draggingEl = target;
    dragState.draggingEl.classList.add('dragging');
    if(ev.dataTransfer){
      ev.dataTransfer.effectAllowed = 'move';
      try{ ev.dataTransfer.setData('text/plain', dragState.draggingEl.dataset.id || ''); }catch(e){}
    }
  };
  const handleDragEnd = ()=>{
    if(!dragState.draggingEl) return;
    dragState.draggingEl.classList.remove('dragging');
    dragState.draggingEl = null;
  };
  const handleDragOver = ev=>{
    ev.preventDefault();
    if(!dragState.draggingEl) return;
    const target = ev.target.closest('.room');
    if(!target || target === dragState.draggingEl) return;
    const rect = target.getBoundingClientRect();
    const insertAfter = ev.clientY > rect.top + rect.height / 2;
    const referenceNode = insertAfter ? target.nextElementSibling : target;
    if(referenceNode === dragState.draggingEl) return;
    listEl.insertBefore(dragState.draggingEl, referenceNode);
  };
  const handleDrop = async ev=>{
    ev.preventDefault();
    if(!dragState.draggingEl) return;
    dragState.draggingEl.classList.remove('dragging');
    const newOrder = Array.from(listEl.querySelectorAll('.room[data-id]')).map(el=>el.dataset.id).filter(Boolean);
    if(newOrder.length){
      try{ await api('/rooms/order', 'POST', { order: newOrder }); }catch(err){ console.warn('Failed to persist room order', err); }
    }
    dragState.draggingEl = null;
  };
  listEl.addEventListener('dragover', handleDragOver);
  listEl.addEventListener('drop', handleDrop);
  rooms.forEach(roomEl=>{
    roomEl.draggable = true;
    roomEl.addEventListener('dragstart', handleDragStart);
    roomEl.addEventListener('dragend', handleDragEnd);
  });
}

export function applyRoomBackground(panelEl, roomObj){
  if(!panelEl) return;
  try{
    const roomId = roomObj?.id || roomObj?.roomId || null;
    const settings = roomId ? getRoomSettings(roomId) : null;
    const disable = !!(settings && settings.disableBackgrounds);
    const customUrl = settings && settings.customBackground ? settings.customBackground : '';
    const adminUrl = roomObj?.background || '';
    const url = disable ? '' : (customUrl || adminUrl || '');
    if(url){
      const safeUrl = String(url).replace(/"/g,'\\"');
      panelEl.style.backgroundImage = `linear-gradient(rgba(0,0,0,0.25), rgba(0,0,0,0.25)), url("${safeUrl}")`;
      if(panelEl.classList) panelEl.classList.add('room-bg-active');
    }else{
      panelEl.style.backgroundImage = '';
      if(panelEl.classList) panelEl.classList.remove('room-bg-active');
    }
  }catch(e){}
}

export async function renderRoomsPage(el){
  const shared = getMobileShared();
  const {
    state,
    t,
    escapeHtml,
    escapeHtmlAttr,
    api,
    hideMiniProfile,
    getMembersPanelPref,
    updateRoomChannelCacheFromRooms,
    updateRoomRoleCacheFromRooms,
    isDMRoomId,
    fetchRoomSettingsFromServer,
    getRoomChannels,
    resolveChannelId,
    getLastChannel,
    findChannelById,
    splitMembersByPresence,
    applyRoomBackground,
    getRoomSettings,
    socket,
    clearPendingScroll,
    renderUnreadIndicator,
    setActiveConversationFocus,
    getUser,
    attachMiniProfileHover,
    voiceChannelParticipants,
    splitVoiceChannelMapKey,
    refreshVoiceChannelParticipants,
    qsa,
    scheduleVoiceChannelJoin,
    setLastChannel,
    transitionMobileRoomsToChat,
    renderRoute,
    enableRoomDragSorting,
    ensureConversationHistory,
    getConversationMessages,
    renderMessageGroups,
    applyUnreadMessageHighlight,
    updateChannelWelcomeHeader,
    attachInfiniteScroll,
    maybeScroll,
    handleRoomFileUpload,
    clearDraft,
    normalizeMessage,
    insertMessagesToState,
    appendMessageToActiveChat,
    isNearBottom,
    emitActivity,
    emitTyping,
    setFriendStatusText,
    applyFriendNameplate,
    updateMembersPanelGrouping,
    updatePresenceIndicators,
    updateReplyPreviewUI,
    getDraft,
    mobileUiState,
    setMobileRoomsView,
    clearMobileRoomsTransitionTimer,
    openUserProfilePopup
  } = shared;

  if(!state.user) return el.innerHTML = `<p>${escapeHtml(t('please_login') || 'Please login')}</p>`;
  hideMiniProfile(true);
  if(typeof state.showMembersPanel === 'undefined' || state.showMembersPanel === null){
    try{ state.showMembersPanel = getMembersPanelPref(); }catch(e){}
  }
  const r = await api('/rooms','GET');
  const allRooms = r.rooms || [];
  updateRoomChannelCacheFromRooms(allRooms);
  updateRoomRoleCacheFromRooms(allRooms);
  let rooms = allRooms.filter(room=> !isDMRoomId(room.id) && !isGroupChatRoom(room));
  if(state.activeRoomId && (isDMRoomId(state.activeRoomId) || !rooms.some(room=> room.id === state.activeRoomId))){
    state.activeRoomId = null;
  }
  if(!state.activeRoomId && rooms.length){
    state.activeRoomId = rooms[0].id;
  }
  if(!rooms.length){
    state.activeRoomId = null;
    state.activeChannel = null;
  }
  const activeRoomObj = allRooms.find(rm=>rm.id === state.activeRoomId) || null;
  if(state.activeRoomId){
    try{ await fetchRoomSettingsFromServer(state.activeRoomId); }catch(e){}
  }
  const channelRecords = state.activeRoomId ? getRoomChannels(state.activeRoomId) : [];
  const textChannels = channelRecords.filter(record=> record.type !== 'voice');
  const roomBannerSrc = activeRoomObj?.banner || activeRoomObj?.icon || '/import/defaultRoomBanner.jpg';
  if(state.activeChannel){
    const resolvedActive = resolveChannelId(state.activeRoomId, state.activeChannel);
    state.activeChannel = resolvedActive || null;
    if(state.activeChannel){
      const activeRecord = channelRecords.find(ch=> ch.id === state.activeChannel);
      if((activeRecord && activeRecord.type === 'voice') || (state.activeChannel !== 'dm' && !channelRecords.some(ch=> ch.id === state.activeChannel))){
        state.activeChannel = null;
      }
    }
  }
  if(!state.activeChannel && textChannels.length){
    try{
      const last = getLastChannel(state.activeRoomId);
      const resolved = resolveChannelId(state.activeRoomId, last);
      const lastRecord = resolved ? channelRecords.find(ch=> ch.id === resolved) : null;
      const usable = (lastRecord && lastRecord.type !== 'voice') ? resolved : null;
      state.activeChannel = usable || (textChannels[0]?.id || null);
    }catch(e){ state.activeChannel = textChannels[0]?.id || null; }
  }
  const activeChannelRecord = state.activeChannel ? findChannelById(state.activeRoomId, state.activeChannel) : null;
  const activeChannelLabel = activeChannelRecord ? activeChannelRecord.name : (state.activeChannel === 'dm' ? 'dm' : '');
  const messagePlaceholderTemplate = t('message_channel_placeholder') || 'Message #{channel}';
  const messageInputPlaceholder = activeChannelLabel
    ? messagePlaceholderTemplate.replace('{channel}', activeChannelLabel)
    : t('select_channel');
  const escapedMessagePlaceholder = escapeHtml(messageInputPlaceholder);
  const members = activeRoomObj?.members || [];
  const memberGroups = splitMembersByPresence(members);
  const renderMemberEntry = (uuid)=>`<div class="friend" data-uuid="${escapeHtmlAttr(uuid)}" data-display-name="${escapeHtmlAttr(uuid)}" data-room-id="${escapeHtmlAttr(state.activeRoomId || '')}"><img class="avatar" src="/import/defaultProfile.jpg"/><div class="friend-meta"><span class="friend-name">${escapeHtml(uuid)}</span><span class="friend-status"></span></div></div>`;
  const onlineMembersHtml = (memberGroups.online || []).map(renderMemberEntry).join('');
  const offlineMembersHtml = (memberGroups.offline || []).map(renderMemberEntry).join('');
  const hasMembers = members.length > 0;
  const membersEmptyLabel = escapeHtml(t('room_members_empty') || 'No members yet');
  const placeholderHtml = `<div class="members-group-empty"${hasMembers ? ' style="display:none"' : ''}>${membersEmptyLabel}</div>`;
  const currentRoomIdForParticipants = activeRoomObj?.id || state.activeRoomId || '';
  el.innerHTML = `
    <div class="layout mobile-rooms-layout" data-mobile-panel="rooms" data-mobile-view="${mobileUiState.roomsView}">
      <div class="mobile-panel-track">
        <div class="mobile-panel-pane mobile-rooms-overview-pane">
          <div class="side-panel rooms-side">
            <div class="rooms-list">
              ${rooms.length ? rooms.map(room=>{
                const cnt = state.unread[room.id] || 0;
                const title = escapeHtml(room.name||'Room');
                return `<div class="room${state.activeRoomId===room.id ? ' active' : ''}" data-id="${room.id}" title="${title}" aria-label="${title}"><img class="avatar" src="/import/defaultProfile.jpg"/>${cnt>0?`<span class="room-unread">${cnt}</span>`:''}</div>`;
              }).join('') : `<div class="rooms-empty">${escapeHtml(t('rooms_empty') || 'No rooms yet')}</div>`}
            </div>
            <div class="create-room-wrap"><button id="create-room" class="btn" aria-label="Create room"><span class="create-room-label muted">+</span></button></div>
          </div>
          <div class="side-panel channels-side">
            <div class="panel banner-panel" style="margin-bottom:8px;padding:0;overflow:hidden">
              <img id="room-banner" src="${roomBannerSrc}" alt="banner" style="width:100%;height:120px;object-fit:cover;display:block;border:0;margin:0;padding:0"/>
              <div class="room-banner-name-row">
                <div class="room-banner-name">${escapeHtml(activeRoomObj?.name||'')}</div>
                <button id="room-settings-btn" class="btn"${state.activeRoomId ? '' : ' disabled'}>${t('room_settings')}</button>
              </div>
            </div>
            <div style="font-weight:bold;margin-bottom:4px">${t('channels_header')}</div>
            <div class="channels-list">
              ${channelRecords.map(record=>{
                const channelId = record.id;
                const channelName = record.name;
                const recordType = record.type === 'voice' ? 'voice' : 'text';
                const key = (activeRoomObj && activeRoomObj.id ? activeRoomObj.id : '') + '::' + channelId;
                const chUnread = (state.unreadChannels[key]||0) > 0;
                const label = escapeHtml(channelName);
                const prefix = recordType === 'voice' ? '🔊' : '#';
                const baseLabel = `${prefix} ${label}`;
                const displayLabel = chUnread ? `- ${baseLabel} -` : baseLabel;
                const typeClass = recordType === 'voice' ? ' voice' : '';
                const participantsContainer = recordType === 'voice'
                  ? `<div class="channel-participants" data-room="${escapeHtmlAttr(currentRoomIdForParticipants)}" data-channel="${escapeHtmlAttr(channelId)}" style="display:none"></div>`
                  : '';
                return `<div class="channel${state.activeChannel===channelId?' active':''}${chUnread ? ' unread' : ''}${typeClass}" data-type="${recordType}" data-channel="${escapeHtmlAttr(channelId)}">${displayLabel}</div>${participantsContainer}`;
              }).join('') || `<div style="font-size:12px;color:#666">${t('no_channels')}</div>`}
            </div>
          </div>
        </div>
        <div class="mobile-panel-pane mobile-rooms-chat-pane">
          <div class="right-panel">
            <div class="panel room-view">
              <div class="room-header" style="display:flex;align-items:center;justify-content:space-between">
                <div class="mobile-room-title">
                  <button id="mobile-room-list-back" class="btn mobile-nav-btn" type="button" aria-label="Back">&lt;</button>
                  <h3 style="margin:0">${ activeChannelLabel ? ('# ' + escapeHtml(activeChannelLabel)) : escapeHtml(activeRoomObj?.name||'Room') }</h3>
                </div>
                <div class="mobile-room-actions">
                  <button id="room-members-btn" class="btn"${state.activeRoomId ? '' : ' disabled'}>${t('members_label') || 'Members'}</button>
                </div>
              </div>
              <div id="chat" class="chat-history"></div>
            </div>
            <div class="panel input-panel">
              <div id="room-image-preview" class="reply-preview" hidden></div>
              <div id="room-reply-preview" class="reply-preview" hidden></div>
              <div id="typing-indicator-room-${escapeHtml(state.activeRoomId || 'none')}-${escapeHtml(state.activeChannel || 'none')}" class="typing-indicator" style="display:none"></div>
              <div class="chat-input-row">
                <button id="attach-btn" class="btn">🖼️</button>
                <input id="file-input" type="file" accept="*/*" style="display:none" />
                <textarea id="msg-input" rows="1" style="flex:1" placeholder="${escapedMessagePlaceholder}" ${state.activeChannel? '':'disabled'}></textarea>
                <button id="send-msg" class="btn" ${state.activeChannel? '':'disabled'}>${t('send')}</button>
              </div>
            </div>
          </div>
        </div>
        <div class="mobile-panel-pane mobile-members-pane">
          <div class="side-panel members-side" id="members-side">
            <div class="rooms-list">
              <button id="mobile-members-back" class="btn mobile-nav-btn mobile-members-back" type="button" aria-label="Back">&lt;</button>
              <div class="members-group" data-group="online">
                <div class="members-group-label" id="members-online-label">Online : ${memberGroups.online?.length || 0}</div>
                <div class="members-group-body" id="members-online-list">${onlineMembersHtml}</div>
              </div>
              <div class="members-group" data-group="offline">
                <div class="members-group-label" id="members-offline-label">Offline : ${memberGroups.offline?.length || 0}</div>
                <div class="members-group-body" id="members-offline-list">${placeholderHtml}${offlineMembersHtml}</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
  voiceChannelParticipants.forEach((_, key)=>{
    const [roomId, channelId] = splitVoiceChannelMapKey(key);
    refreshVoiceChannelParticipants(roomId, channelId);
  });
  el.querySelectorAll('#members-side .friend[data-uuid]').forEach(fe=>{
    const uuid = fe.dataset.uuid;
    if(uuid) attachMiniProfileHover(fe, uuid);
  });

  const bgSource = state.activeRoomId ? (activeRoomObj || { id: state.activeRoomId, background: null }) : null;
  const mainContainer = document.getElementById('main');
  if(mainContainer) applyRoomBackground(mainContainer, bgSource);
  if(socket && socket.connected && state.activeRoomId){ try{ socket.emit('join', state.activeRoomId); }catch(e){} }
  if(socket && socket.connected && state.activeRoomId){ try{ socket.emit('voice:participants:request', { roomId: state.activeRoomId }); }catch(e){} }
  clearPendingScroll(state.activeRoomId);
  renderUnreadIndicator(state.activeRoomId);
  if(state.activeRoomId && state.activeChannel){
    setActiveConversationFocus(state.activeRoomId, state.activeChannel);
  }else{
    setActiveConversationFocus(null, null);
  }
  qsa('.room').forEach(async rEl => {
    const rid = rEl.dataset.id;
    const roomObj = allRooms.find(rr=>rr.id===rid);
    const rep = (roomObj && ((roomObj.admins && roomObj.admins[0]) || (roomObj.members && roomObj.members[0]))) || null;
    if(!rep) return;
    try{
      const u = await getUser(rep);
      const img = rEl.querySelector('.avatar');
      if(img) img.src = roomObj && roomObj.icon ? roomObj.icon : (u.profile?.photo || '/import/defaultProfile.jpg');
    }catch(e){}
  });
  qsa('.room').forEach(rEl=> rEl.addEventListener('click', async (ev)=>{
    const rid = ev.currentTarget.dataset.id;
    if(!rid) return;
    state.activeRoomId = rid;
    try{
      const channelsForRoom = getRoomChannels(rid);
      const last = getLastChannel(rid);
      const resolved = resolveChannelId(rid, last);
      if(resolved && (resolved === 'dm' || channelsForRoom.some(ch=>ch.id === resolved))){
        state.activeChannel = resolved;
      }else{
        state.activeChannel = channelsForRoom[0]?.id || null;
      }
    }catch(e){ state.activeChannel = state.activeChannel || null; }
    try{ if(socket && socket.connected) socket.emit('join', rid); }catch(e){}
    try{ if(socket && socket.connected) socket.emit('voice:participants:request', { roomId: rid }); }catch(e){}
    renderRoomsPage(el);
    try{ emitActivity(); }catch(e){}
  }));
  const roomsListEl = el.querySelector('.rooms-side .rooms-list');
  if(roomsListEl){
    enableRoomDragSorting(roomsListEl);
  }
  let membersFilterRefreshTimer = null;
  const scheduleMembersFilterRefresh = ()=>{
    if(membersFilterRefreshTimer !== null) return;
    membersFilterRefreshTimer = setTimeout(()=>{
      membersFilterRefreshTimer = null;
      updateMembersPanelGrouping();
    }, 0);
  };
  state.membersSearchQuery = '';
  qsa('.channel').forEach(chEl=> chEl.addEventListener('click', async (ev)=>{
    const ch = ev.currentTarget.dataset.channel;
    const channelType = ev.currentTarget.dataset.type || 'text';
    if(channelType === 'voice'){
      const voiceRecord = channelRecords.find(record=> record.id === ch);
      scheduleVoiceChannelJoin(state.activeRoomId, voiceRecord || { id: ch, name: ch, type: 'voice' });
      return;
    }
    if(ch && state.activeRoomId && state.activeChannel === ch){
      if(mobileUiState.roomsView !== 'chat'){
        clearMobileRoomsTransitionTimer();
        setMobileRoomsView('chat');
      }
      return;
    }
    state.activeChannel = ch;
    try{ setLastChannel(state.activeRoomId, ch); }catch(e){}
    setActiveConversationFocus(state.activeRoomId, ch);
    clearPendingScroll(state.activeRoomId);
    renderUnreadIndicator(state.activeRoomId);
    transitionMobileRoomsToChat(()=> renderRoomsPage(el));
    try{ emitActivity(); }catch(e){}
  }));
  const roomSettingsBtn = document.getElementById('room-settings-btn');
  if(roomSettingsBtn){ roomSettingsBtn.addEventListener('click', ()=>{ location.hash = '#room-settings'; renderRoute(); }); }
  shared.qs('#room-members-btn')?.addEventListener('click', ()=>{ setMobileRoomsView('members'); });
  shared.qs('#mobile-members-back')?.addEventListener('click', ()=>{ setMobileRoomsView('chat'); });
  shared.qs('#mobile-room-list-back')?.addEventListener('click', ()=>{ clearMobileRoomsTransitionTimer(); setMobileRoomsView('list'); });
  document.getElementById('create-room').addEventListener('click', ()=>{
    openCreateRoomModal({ onCreated: async ()=>{ await renderRoomsPage(el); } });
  });
  const chat = document.getElementById('chat');
  if(chat){
    chat.innerHTML = '';
    if(!state.activeChannel){
      chat.innerHTML = '<div style="padding:12px;color:#666;font-size:14px">Select a channel to view messages.</div>';
    }else{
      chat.innerHTML = `<div class="chat-loading">${t('loading') || 'Loading...'}</div>`;
    }
  }
  let msgs = [];
  if(state.activeRoomId && state.activeChannel){
    await ensureConversationHistory(state.activeRoomId, state.activeChannel);
    msgs = getConversationMessages(state.activeRoomId, state.activeChannel);
  }
  const roomInput = document.getElementById('msg-input');
  if(roomInput && state.activeChannel){
    try{
      const d = getDraft(state.activeRoomId, state.activeChannel);
      if(typeof d === 'string') roomInput.value = d;
      try{ roomInput.dispatchEvent(new Event('input', { bubbles: true })); }catch(e){}
      try{
        const posRaw = localStorage.getItem(`caret:${(state.user?.uuid)||'anon'}:${state.activeRoomId}:${state.activeChannel}`);
        if(posRaw){ const pos = JSON.parse(posRaw); if(pos && typeof pos.s==='number' && typeof pos.e==='number'){ roomInput.selectionStart = pos.s; roomInput.selectionEnd = pos.e; } }
      }catch(e){}
      const saveCaret = ()=>{
        try{
          const s = roomInput.selectionStart||0, e = roomInput.selectionEnd||0;
          localStorage.setItem(`caret:${(state.user?.uuid)||'anon'}:${state.activeRoomId}:${state.activeChannel}`, JSON.stringify({s,e}));
        }catch(e){}
      };
      roomInput.addEventListener('input', ()=>{ shared.setDraft(state.activeRoomId, state.activeChannel, roomInput.value); saveCaret(); });
      roomInput.addEventListener('keyup', saveCaret);
      roomInput.addEventListener('mouseup', saveCaret);
      roomInput.addEventListener('click', saveCaret);
      roomInput.addEventListener('select', saveCaret);
    }catch(e){}
  }
  await renderMessageGroups(chat, msgs);
  if(state.activeRoomId && typeof state.activeChannel !== 'undefined'){
    applyUnreadMessageHighlight(state.activeRoomId, state.activeChannel || '', chat);
  }
  if(state.activeChannel){
    const activeChannelId = state.activeChannel;
    const activeChannelDisplay = activeChannelLabel || activeChannelId;
    updateChannelWelcomeHeader(chat, state.activeRoomId, activeChannelId, activeChannelDisplay);
    attachInfiniteScroll(chat, state.activeRoomId, activeChannelId, {
      onAfterRender: ()=> updateChannelWelcomeHeader(chat, state.activeRoomId, activeChannelId, activeChannelDisplay)
    });
  }
  maybeScroll(chat);
  clearPendingScroll(state.activeRoomId);
  renderUnreadIndicator(state.activeRoomId);
  const attachBtnEl = document.getElementById('attach-btn');
  const fileInputEl = document.getElementById('file-input');
  attachBtnEl.addEventListener('click', ()=> fileInputEl.click());
  fileInputEl.addEventListener('change', async (ev)=>{
    const f = ev.target.files && ev.target.files[0]; if(!f) return;
    try{
      await handleRoomFileUpload(f, roomInput);
    }finally{
      if(fileInputEl) fileInputEl.value = '';
    }
  });

  const sendBtn = document.getElementById('send-msg');
  sendBtn.removeEventListener?.('click', ()=>{});
  const roomTa = document.getElementById('msg-input');
  const roomImagePreviewEl = document.getElementById('room-image-preview');
  const syncRoomImagePreview = ()=> renderComposerImagePreview(roomImagePreviewEl, roomTa?.value || '', t);
  sendBtn.addEventListener('click', async ()=>{
    const text = document.getElementById('msg-input').value;
    if(!text) return;
    if(!state.activeChannel){ return; }
    const targetRoomId = state.activeRoomId || rooms[0]?.id || null;
    if(!targetRoomId){ return; }
    const payload = { roomId: targetRoomId, channel: state.activeChannel, text };
    const replyMeta = state.pendingReply;
    if(replyMeta && replyMeta.roomId === payload.roomId && (!replyMeta.channel || replyMeta.channel === payload.channel)){
      payload.replyTo = replyMeta.messageId;
    }
    if(socket && socket.connected){
      socket.emit('message', payload);
      socket.emit('typing:stop', { roomId: payload.roomId, channel: payload.channel });
      try{
        const input = document.getElementById('msg-input');
        if(input){
          input.value = '';
          try{ input.dispatchEvent(new Event('input', { bubbles: true })); }catch(e){}
        }
        clearDraft(state.activeRoomId, state.activeChannel);
        maybeScroll(chat);
      }catch(e){}
      syncRoomImagePreview();
      shared.clearPendingReply({ roomId: payload.roomId, channel: payload.channel });
      try{ emitActivity(); }catch(e){}
    }else{
      try{
        const resp = await api('/messages','POST', payload);
        const created = resp && resp.msg ? normalizeMessage(resp.msg) : null;
        try{ clearDraft(state.activeRoomId, state.activeChannel); }catch(e){}
        try{
          const input = document.getElementById('msg-input');
          if(input){
            input.value = '';
            try{ input.dispatchEvent(new Event('input', { bubbles: true })); }catch(e){}
          }
        }catch(e){}
        syncRoomImagePreview();
        shared.clearPendingReply({ roomId: payload.roomId, channel: payload.channel });
        if(created){
          insertMessagesToState([created]);
          const wasNear = chat ? isNearBottom(chat) : true;
          await appendMessageToActiveChat(created, { wasNearBottom: wasNear });
        }
      }catch(e){
        alert(t('send')+' failed');
      }
      try{ emitActivity(); }catch(e){}
    }
  });
  if(roomTa){
    roomTa.addEventListener('input', ()=>{
      if(state.activeRoomId && state.activeChannel){
        emitTyping(state.activeRoomId, state.activeChannel);
      }
      syncRoomImagePreview();
    });
    roomTa.addEventListener('paste', async (ev)=>{
      const files = Array.from(ev.clipboardData?.files || []).filter(file=> /^image\//.test(file.type || ''));
      if(!files.length) return;
      ev.preventDefault();
      for(const file of files){
        await handleRoomFileUpload(file, roomTa);
      }
    });
    roomTa.addEventListener('keydown', (ev)=>{
      if(ev.key === 'Enter' && ev.shiftKey){ ev.preventDefault(); sendBtn.click(); }
    });
    syncRoomImagePreview();
  }

  shared.qsa('#members-side .friend').forEach(async fe => {
    const uuid = fe.dataset.uuid;
    try{
      const u = await getUser(uuid);
      const img = fe.querySelector('.avatar'); if(img) img.src = u.profile?.photo || '/import/defaultProfile.jpg';
      const nm = fe.querySelector('.friend-name'); if(nm) nm.textContent = u.name || u.uuid;
      const st = fe.querySelector('.friend-status'); if(st) setFriendStatusText(st, u.status || '');
      fe.dataset.displayName = u.name || u.uuid || uuid || '';
      applyFriendNameplate(fe, u);
      scheduleMembersFilterRefresh();
    }catch(e){
      fe.dataset.displayName = uuid || '';
      scheduleMembersFilterRefresh();
    }
  });
  updateMembersPanelGrouping();
  shared.qsa('#members-side .friend').forEach(f=>f.addEventListener('click', (ev)=>{
    const uid = ev.currentTarget.dataset.uuid; if(!uid) return;
    openUserProfilePopup(uid, { roomContext: state.activeRoomId || '' });
  }));
  try{ updatePresenceIndicators(); }catch(e){}
  updateReplyPreviewUI();
}
