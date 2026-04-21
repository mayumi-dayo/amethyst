import { getDesktopShared } from '/desktop/shared.desktop.js';

let selectedDmUuid = null;

function normalizeFriendId(entry){
  if(!entry) return null;
  if(typeof entry === 'string') return entry;
  if(typeof entry === 'object'){
    if(entry.uuid) return entry.uuid;
    if(entry.id) return entry.id;
  }
  return null;
}

function getOtherParticipantFromDm(roomId, userUuid){
  if(!roomId || !userUuid) return null;
  const parts = String(roomId).split(':');
  if(parts.length !== 2) return null;
  const [a, b] = parts;
  if(a === userUuid) return b;
  if(b === userUuid) return a;
  return null;
}

function updateDmLastActivityFromMessage(state, msg){
  if(!msg || !state?.user?.uuid) return;
  const channel = msg.channel || '';
  if(channel !== 'dm') return;
  const other = getOtherParticipantFromDm(msg.roomId || '', state.user.uuid);
  if(!other) return;
  const ts = Number(msg.ts || msg.createdAt || msg.updatedAt || Date.now());
  if(!Number.isFinite(ts)) return;
  if(!state.dmLastActivity) state.dmLastActivity = {};
  const prev = state.dmLastActivity[other];
  if(!prev || ts > prev) state.dmLastActivity[other] = ts;
}

export function updateDmLastActivityFromMessages(list){
  const { state } = getDesktopShared();
  if(!Array.isArray(list) || !list.length) return;
  list.forEach(msg=> updateDmLastActivityFromMessage(state, msg));
}

function sortFriendsByDmRecency(state, uuids){
  const list = Array.isArray(uuids) ? uuids.slice() : [];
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

export function getRenderMessagesSelected(){
  return selectedDmUuid;
}

export function setRenderMessagesSelected(value){
  selectedDmUuid = value || null;
  return selectedDmUuid;
}

export function getCurrentDmRoomId(){
  const { state, dmKey } = getDesktopShared();
  const selectedFriend = getRenderMessagesSelected();
  if(!state.user || !selectedFriend) return null;
  return dmKey(state.user.uuid, selectedFriend);
}

export function rebuildDmLastActivity(){
  const { state } = getDesktopShared();
  state.dmLastActivity = {};
  if(!Array.isArray(state.messages) || !state.messages.length) return;
  updateDmLastActivityFromMessages(state.messages);
}

export function getDmConversationUuids(friendEntries){
  const { state } = getDesktopShared();
  const known = new Set();
  (Array.isArray(friendEntries) ? friendEntries : []).forEach(entry=>{
    const uuid = normalizeFriendId(entry);
    if(uuid) known.add(uuid);
  });
  Object.keys(state.dmLastActivity || {}).forEach(uuid=>{
    if(uuid && uuid !== state.user?.uuid) known.add(uuid);
  });
  const selected = getRenderMessagesSelected();
  if(selected) known.add(selected);
  return sortFriendsByDmRecency(state, Array.from(known));
}

export function updateDmFriendUnreadBadges(){
  const { state, dmKey } = getDesktopShared();
  if(!state.user) return;
  document.querySelectorAll('.messages-side .friend[data-uuid]').forEach(friendEl => {
    const otherUuid = friendEl.dataset.uuid;
    if(!otherUuid) return;
    const roomId = dmKey(state.user.uuid, otherUuid);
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
  const items = Array.from(listEl.querySelectorAll('.friend[data-uuid]'));
  if(!items.length) return;
  const uuids = items.map(item=> item.dataset.uuid);
  const sorted = sortFriendsByDmRecency(state, uuids);
  const order = new Map(sorted.map((uuid, idx)=> [uuid, idx]));
  items.sort((a, b)=> (order.get(a.dataset.uuid) || 0) - (order.get(b.dataset.uuid) || 0));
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

export async function handleDmFileUpload(file, { roomIdOverride, chatEl } = {}){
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
    isNearBottom,
    dmKey
  } = shared;
  if(!file || !state.user) return;
  const selectedUuid = getRenderMessagesSelected();
  const dmRoomId = roomIdOverride || (selectedUuid ? dmKey(state.user.uuid, selectedUuid) : null);
  if(!dmRoomId) return;
  const chatElement = chatEl || document.getElementById('dm-chat');
  try{
    const uploaded = await uploadFile(file);
    if(!uploaded || !uploaded.url) throw new Error('upload failed');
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
    dmKey,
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
    isNearBottom
  } = shared;

  if(!state.user) return el.innerHTML = '<p>Please login</p>';
  hideMiniProfile(true);
  const fr = await api('/friends','GET');
  try{ updateFriendInviteIndicatorFromData(fr); }catch(e){}
  const sortedFriends = getDmConversationUuids(fr.friends || []);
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

  const currentSelected = getRenderMessagesSelected();
  const selected = (currentSelected && sortedFriends.includes(currentSelected))
    ? currentSelected
    : (sortedFriends[0] || null);
  setRenderMessagesSelected(selected);
  let selectedFriend = null;
  if(selected){
    try{ selectedFriend = await getUser(selected); }catch(e){ selectedFriend = null; }
  }
  const customizeLabel = t('customize_chat') || 'Customise chat';
  const dmProfilePanelHtml = (showFriendProfilePanel && selectedFriend)
    ? `
      <div class="side-panel members-side dm-profile-side" id="dm-profile-side">
        <div class="dm-profile-panel-host">
          ${renderDirectMessageFriendProfilePanel(selectedFriend)}
        </div>
      </div>`
    : '';
  const dmHeaderHtml = selected ? `
        <div class="dm-header-row">
          <div id="dm-header" class="friend dm-header" data-uuid="${escapeHtml(selected)}" data-presence-uuid="${escapeHtml(selected)}" role="button" tabindex="0" style="cursor:pointer">
            <img class="avatar" src="${escapeHtml(selectedFriend?.profile?.photo || '/import/defaultProfile.jpg')}"/>
            <div class="friend-meta">
              <span class="friend-name">${escapeHtml(selectedFriend?.name || selected)}</span>
              <span class="friend-status muted">${escapeHtml(selectedFriend?.status || '')}</span>
            </div>
          </div>
          <button id="dm-customize-btn" class="btn dm-customize-btn">${customizeLabel}</button>
        </div>
        ` : `<h3>${t('messages')}</h3>`;

  el.innerHTML = `
    <div class="layout">
      <div class="side-panel messages-side">
  <div style="font-weight:bold">${t('direct_messages')}</div>
    <div class="rooms-list">
  ${(sortedFriends.map(f=>`<div class="friend" data-uuid="${escapeHtml(f)}"><img class="avatar" src="/import/defaultProfile.jpg"/><div class="friend-meta"><span class="friend-name">${escapeHtml(f)}</span><span class="friend-status"></span></div></div>`).join(''))}
        </div>
      </div>
      <div class="right-panel">
        <div class="panel room-view">
          ${dmHeaderHtml}
          <div id="dm-chat" class="chat-history"></div>
        </div>
        <div class="panel input-panel">
          <div id="dm-reply-preview" class="reply-preview" hidden></div>
          <div id="typing-indicator-dm-${escapeHtml(selected || 'none')}" class="typing-indicator" style="display:none"></div>
          <div class="chat-input-row">
            <button id="dm-attach-btn" class="btn">🖼️</button>
            <input id="dm-file-input" type="file" accept="*/*" style="display:none" />
            <textarea id="dm-input" rows="2" style="flex:1" placeholder="${t('send')}"></textarea>
            <button id="dm-send" class="btn">${t('send')}</button>
          </div>
        </div>
      </div>
      ${dmProfilePanelHtml}
    </div>
  `;
  if(showFriendProfilePanel && selectedFriend){
    wireMobileProfileFriendsPanel(el);
    populateFriendPreviewList('#dm-friend-profile-friends-list', selectedFriend.friends || [], Math.max((selectedFriend.friends || []).length, 6));
  }
  el.querySelectorAll('.messages-side .friend[data-uuid]').forEach(fe=>{
    const uuid = fe.dataset.uuid;
    if(uuid) attachMiniProfileHover(fe, uuid);
  });
  const dmHeaderEl = el.querySelector('#dm-header');
  if(dmHeaderEl && dmHeaderEl.dataset.uuid){ attachMiniProfileHover(dmHeaderEl, dmHeaderEl.dataset.uuid); }

  qsa('.messages-side .friend').forEach(f=>f.addEventListener('click', async (ev)=>{
    const uuid = ev.currentTarget.dataset.uuid;
    if(!uuid || uuid === selected) return;
    setRenderMessagesSelected(uuid);
    await renderMessagesPage(el);
    try{ emitActivity(); }catch(e){}
  }));

  qsa('.messages-side .friend').forEach(async fe => {
    const uuid = fe.dataset.uuid;
    try{
      const u = await getUser(uuid);
      const img = fe.querySelector('.avatar'); if(img) img.src = u.profile?.photo || '/import/defaultProfile.jpg';
      const nm = fe.querySelector('.friend-name'); if(nm) nm.textContent = u.name || u.uuid;
      const st = fe.querySelector('.friend-status'); if(st) setFriendStatusText(st, u.status || '');
      applyFriendNameplate(fe, u);
      if(selected && uuid === selected){
        const headerImg = qs('#dm-header .avatar'); if(headerImg) headerImg.src = u.profile?.photo || '/import/defaultProfile.jpg';
        const headerName = qs('#dm-header .friend-name'); if(headerName) headerName.textContent = u.name || u.uuid;
        const headerStatus = qs('#dm-header .friend-status'); if(headerStatus) setFriendStatusText(headerStatus, u.status || '');
      }
    }catch(e){ }
  });
  updateDmFriendUnreadBadges();
  updateDmFriendOrdering();

  if(selected){
    const header = qs('#dm-header');
    if(header){
      applyFriendNameplate(header, selectedFriend);
      const gotoProfile = ()=>{
        try{ sessionStorage.setItem('profile_back', '#messages'); }catch(e){}
        location.hash = '#user-' + encodeURIComponent(selected);
        renderRoute();
      };
      header.addEventListener('click', (ev)=>{ ev.stopPropagation(); gotoProfile(); });
      header.addEventListener('keydown', (ev)=>{ if(ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); gotoProfile(); } });
    }
    const customizeBtn = qs('#dm-customize-btn');
    if(customizeBtn){
      customizeBtn.addEventListener('click', (ev)=>{
        ev.stopPropagation();
        state.dmSettingsTarget = selected;
        try{ sessionStorage.setItem('dmSettingsTarget', selected); }catch(e){}
        location.hash = '#dm-settings';
        renderRoute();
      });
    }
  }

  if(!selected){
    setActiveConversationFocus(null, null);
    qs('#dm-chat').innerHTML = `<div class="msg">${t('select_friend')}</div>`;
    return;
  }

  const dmKeyStr = dmKey(state.user.uuid, selected);
  state.activeRoomId = dmKeyStr;
  try{ await fetchRoomSettingsFromServer(dmKeyStr); }catch(e){}
  const fallbackBanner = selectedFriend?.profile?.banner || '/import/defaultRoomBanner.jpg';
  const dmBgSource = { id: dmKeyStr, background: fallbackBanner };
  const mainContainer = document.getElementById('main');
  if(mainContainer){
    applyRoomBackground(mainContainer, dmBgSource);
  }
  if(socket && socket.connected && state.activeRoomId){ try{ socket.emit('join', state.activeRoomId); }catch(e){} }
  clearPendingScroll(state.activeRoomId);
  renderUnreadIndicator(state.activeRoomId);
  setActiveConversationFocus(dmKeyStr, 'dm');
  renderTypingIndicator(dmKeyStr, 'dm');
  const chat = qs('#dm-chat');
  if(chat){ chat.innerHTML = `<div class="chat-loading">${t('loading') || 'Loading...'}</div>`; }
  await ensureConversationHistory(dmKeyStr, 'dm');
  const msgs = getConversationMessages(dmKeyStr, 'dm');
  await renderMessageGroups(chat, msgs);
  applyUnreadMessageHighlight(dmKeyStr, 'dm', chat);
  updateChannelWelcomeHeader(chat, dmKeyStr, 'dm', 'dm');
  attachInfiniteScroll(chat, dmKeyStr, 'dm', {
    onAfterRender: ()=> updateChannelWelcomeHeader(chat, dmKeyStr, 'dm', 'dm')
  });
  maybeScroll(chat);

  const dmAttachBtn = qs('#dm-attach-btn');
  const dmFileInput = qs('#dm-file-input');
  dmAttachBtn.addEventListener('click', ()=> dmFileInput.click());
  dmFileInput.addEventListener('change', async (ev)=>{
    const f = ev.target.files && ev.target.files[0]; if(!f) return;
    try{
      await handleDmFileUpload(f, { roomIdOverride: dmKeyStr, chatEl: chat });
    }finally{
      dmFileInput.value = '';
    }
  });

  qs('#dm-send').addEventListener('click', async ()=>{
    const text = qs('#dm-input').value; if(!text) return;
    const replyMeta = state.pendingReply;
    if(socket && socket.connected){
      const payload = { roomId: dmKeyStr, channel: 'dm', text };
      if(replyMeta && replyMeta.roomId === dmKeyStr && (!replyMeta.channel || replyMeta.channel === 'dm')){
        payload.replyTo = replyMeta.messageId;
      }
      socket.emit('message', payload);
      socket.emit('typing:stop', { roomId: dmKeyStr, channel: 'dm' });
      qs('#dm-input').value = '';
      try{ clearDraft(dmKeyStr, 'dm'); }catch(e){}
      try{ localStorage.removeItem(`caret:${(state.user?.uuid)||'anon'}:${dmKeyStr}:dm`); }catch(e){}
      clearPendingReply({ roomId: dmKeyStr, channel: 'dm' });
      maybeScroll(chat);
      try{ emitActivity(); }catch(e){}
      return;
    }
    try{
      const payload = { roomId: dmKeyStr, channel: 'dm', text };
      if(replyMeta && replyMeta.roomId === dmKeyStr && (!replyMeta.channel || replyMeta.channel === 'dm')){
        payload.replyTo = replyMeta.messageId;
      }
      const resp = await api('/messages','POST', payload);
      const created = resp && resp.msg ? normalizeMessage(resp.msg) : null;
      try{ clearDraft(dmKeyStr, 'dm'); }catch(e){}
      try{ localStorage.removeItem(`caret:${(state.user?.uuid)||'anon'}:${dmKeyStr}:dm`); }catch(e){}
      qs('#dm-input').value = '';
      clearPendingReply({ roomId: dmKeyStr, channel: 'dm' });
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
  const dmTa = qs('#dm-input');
  if(dmTa){
    try{
      const d = getDraft(dmKeyStr, 'dm'); if(typeof d === 'string') dmTa.value = d;
      try{
        const posRaw = localStorage.getItem(`caret:${(state.user?.uuid)||'anon'}:${dmKeyStr}:dm`);
        if(posRaw){ const pos = JSON.parse(posRaw); if(pos && typeof pos.s==='number' && typeof pos.e==='number'){ dmTa.selectionStart = pos.s; dmTa.selectionEnd = pos.e; } }
      }catch(e){}
      dmTa.addEventListener('input', ()=> setDraft(dmKeyStr, 'dm', dmTa.value));
      const saveCaret = ()=>{
        try{ const s = dmTa.selectionStart||0, e = dmTa.selectionEnd||0; localStorage.setItem(`caret:${(state.user?.uuid)||'anon'}:${dmKeyStr}:dm`, JSON.stringify({s,e})); }catch(e){}
      };
      dmTa.addEventListener('input', saveCaret);
      dmTa.addEventListener('keyup', saveCaret);
      dmTa.addEventListener('mouseup', saveCaret);
      dmTa.addEventListener('click', saveCaret);
      dmTa.addEventListener('select', saveCaret);
    }catch(e){}
    dmTa.addEventListener('input', ()=>{
      emitTyping(dmKeyStr, 'dm');
    });
    dmTa.addEventListener('keydown', async (ev)=>{
      if(ev.key === 'Enter' && !ev.shiftKey){ ev.preventDefault(); qs('#dm-send').click(); }
    });
  }
  try{ updatePresenceIndicators(); }catch(e){}
  updateReplyPreviewUI();
}