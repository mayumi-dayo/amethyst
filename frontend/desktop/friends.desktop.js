import { getDesktopShared } from '/desktop/shared.desktop.js';

export async function renderFriendsPage(el){
  const {
    state,
    t,
    api,
    hideMiniProfile,
    updateFriendInviteIndicatorFromData,
    escapeHtml,
    attachMiniProfileHover,
    qsa,
    qs,
    openFriendActionModal,
    openUserProfilePopup,
    renderRoute,
    getUser,
    setFriendStatusText,
    applyFriendNameplate,
    refreshFriendInviteIndicator,
    computePresenceDisplay,
    updateRoomChannelCacheFromRooms,
    updatePresenceIndicators
  } = getDesktopShared();
  if(!state.user) return el.innerHTML = '<p>Please login</p>';
  hideMiniProfile(true);
  const fr = await api('/friends','GET');
  updateFriendInviteIndicatorFromData(fr);
  const friends = fr.friends || [];
  const outgoingRequestTargets = new Set((Array.isArray(fr.outgoing) ? fr.outgoing : []).map(entry=>typeof entry?.to === 'string' ? entry.to.trim() : '').filter(Boolean));
  const getSendRequestState = (targetUuid='')=>{
    const normalizedUuid = String(targetUuid || '').trim();
    if(normalizedUuid && outgoingRequestTargets.has(normalizedUuid)){
      return { disabled: true, label: t('request_sent') || 'Request sent', className: 'btn btn-muted' };
    }
    return { disabled: false, label: t('send_request') || 'Send Friend Request', className: 'btn' };
  };
  const renderFriendCardMarkup = ({ uuid, user=null, actionButtons='' }={})=>{
    const resolvedUuid = user?.uuid || uuid || '';
    if(!resolvedUuid) return '';
    const resolvedName = user?.name || resolvedUuid;
    const resolvedPhoto = user?.profile?.photo || '/import/defaultProfile.jpg';
    const resolvedStatus = user?.status || '';
    const presence = user ? computePresenceDisplay(user) : null;
    return `<div class="friend friend-request-entry" data-uuid="${escapeHtml(resolvedUuid)}">
      <img class="avatar" src="${escapeHtml(resolvedPhoto)}" alt="avatar"/>
      <div class="friend-meta">
        <div class="friend-name-row">
          <span class="friend-name">${escapeHtml(resolvedName)}</span>
        </div>
        <div class="friend-status-row">
          <span class="presence-dot"${presence ? ` style="background:${escapeHtml(presence.color)}"` : ' hidden'}></span>
          <span class="friend-status muted">${escapeHtml(resolvedStatus)}</span>
        </div>
      </div>
      ${actionButtons}
    </div>`;
  };
  const hydrateFriendCard = async (cardEl, uuid)=>{
    if(!cardEl || !uuid) return;
    try{
      const user = await getUser(uuid);
      const img = cardEl.querySelector('.avatar');
      if(img) img.src = user.profile?.photo || '/import/defaultProfile.jpg';
      const nameEl = cardEl.querySelector('.friend-name');
      if(nameEl) nameEl.textContent = user.name || user.uuid;
      const statusEl = cardEl.querySelector('.friend-status');
      if(statusEl) setFriendStatusText(statusEl, user.status || '');
      const presence = computePresenceDisplay(user);
      const presenceDot = cardEl.querySelector('.presence-dot');
      if(presenceDot){
        presenceDot.style.background = presence.color;
        presenceDot.hidden = false;
      }
      applyFriendNameplate(cardEl, user);
    }catch(e){}
  };
  el.innerHTML = `
    <div class="layout">
      <div class="side-panel messages-side">
        <div style="font-weight:bold">${t('friends')}</div>
        <div class="rooms-list">
          ${(friends.map(f=>`<div class="friend" data-uuid="${escapeHtml(f)}"><div class="msg-action-panel friend-action-panel"><button type="button" class="friend-options-btn">${escapeHtml(t('friend_options') || 'Friend Options')}</button></div><img class="avatar" src="/import/defaultProfile.jpg"/><div class="friend-meta"><span class="friend-name">${escapeHtml(f)}</span><span class="friend-status"></span></div></div>`).join('')) || '<div style="padding:6px;color:#666">(no friends)</div>'}
        </div>
      </div>
      <div class="right-panel">
        <div class="panel room-view" style="flex:1;overflow:auto">
          <h3>${t('your_uuid')} ${escapeHtml(fr.uuid||'')}</h3>
          <div class="friend-request-row" style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap">
            <input id="friend-uuid" class="amethyst-input" placeholder="${t('uuid')}" style="flex:1;min-width:220px"/>
            <button id="send-freq" class="btn">${t('send_request')}</button>
          </div>
          <div id="friend-request-error" class="friend-request-error" role="status" aria-live="polite" style="display:none"></div>
          <div id="friend-preview-wrapper" class="friend-preview-wrapper" style="display:none">
            <div class="friend-preview-label">${t('preview') || 'Preview'}</div>
            <div id="friend-request-preview" class="friend-request-preview"></div>
          </div>
          <h4>${t('invite')}</h4>
          <h4>${t('incoming')||'Incoming requests'}</h4>
          <div id="incoming" class="friend-request-preview">${(fr.incoming||[]).map(i=>renderFriendCardMarkup({
            uuid: i.from,
            actionButtons: `<div class="msg-action-panel friend-action-panel friend-request-actions"><button type="button" data-id="${i.id}" data-accept="1" class="btn ar">${t('accept')}</button><button type="button" data-id="${i.id}" data-accept="0" class="btn ar">${t('decline')}</button></div>`
          })).join('')}</div>
          <h4>${t('room_invites')||'Room invites'}</h4>
          <div id="room-invites">${(fr.invites||[]).map(iv=>`<div class="invite-row" data-invite-id="${iv.id}" data-from="${escapeHtml(iv.from)}" data-room-id="${escapeHtml(iv.roomId)}">`+
            `<img class="invite-room-icon" src="/import/defaultProfile.jpg" alt="room"/>`+
            `<div class="invite-room-name">${escapeHtml(iv.roomId)}</div>`+
            `<div style="margin:0 6px">${t('from')||'from'}</div>`+
            `<img class="invite-sender-icon" src="/import/defaultProfile.jpg" alt="from"/>`+
            `<div class="invite-sender-name">${escapeHtml(iv.from)}</div>`+
            `<div class="msg-action-panel invite-action-panel"><button data-id="${iv.id}" data-accept="1" class="btn room-invite-act">${t('accept')}</button><button data-id="${iv.id}" data-accept="0" class="btn room-invite-act">${t('decline')}</button></div>`+
            `</div>`).join('')}</div>
        </div>
      </div>
    </div>
  `;
  el.querySelectorAll('.friend[data-uuid]').forEach(fe=>{
    const uuid = fe.dataset.uuid;
    if(uuid) attachMiniProfileHover(fe, uuid);
  });
  el.querySelectorAll('.friend-options-btn').forEach(btn=>btn.addEventListener('click', (ev)=>{
    ev.preventDefault();
    ev.stopPropagation();
    const friendEl = ev.currentTarget.closest('.friend[data-uuid]');
    const friendUuid = friendEl?.dataset?.uuid || '';
    if(friendUuid) openFriendActionModal(friendUuid);
  }));
  qsa('.friend').forEach(f=>f.addEventListener('click', (ev)=>{
    if(ev.target && typeof ev.target.closest === 'function' && ev.target.closest('button')) return;
    const uid = ev.currentTarget.dataset.uuid; if(!uid) return;
    openUserProfilePopup(uid);
  }));
  qsa('.friend').forEach(async fe => {
    const uuid = fe.dataset.uuid;
    try{
      const u = await getUser(uuid);
      const img = fe.querySelector('.avatar'); if(img) img.src = u.profile?.photo || '/import/defaultProfile.jpg';
      const nm = fe.querySelector('.friend-name'); if(nm) nm.textContent = u.name || u.uuid;
      const st = fe.querySelector('.friend-status'); if(st) setFriendStatusText(st, u.status || '');
      applyFriendNameplate(fe, u);
    }catch(e){}
  });
  qsa('#incoming .friend[data-uuid]').forEach(fe=>{
    const uuid = fe.dataset.uuid;
    hydrateFriendCard(fe, uuid);
  });
  const sendBtn = qs('#send-freq');
  const syncSendRequestButton = ()=>{
    if(!sendBtn) return;
    const inputEl = qs('#friend-uuid');
    const buttonState = getSendRequestState(inputEl ? inputEl.value.trim() : '');
    sendBtn.textContent = buttonState.label;
    sendBtn.disabled = buttonState.disabled;
    sendBtn.className = buttonState.className;
  };
  if(sendBtn){
    sendBtn.addEventListener('click', async ()=>{
      const inputEl = qs('#friend-uuid');
      const to = inputEl ? inputEl.value.trim() : '';
      if(!to){ alert(t('uuid') || 'UUID required'); return; }
      const buttonState = getSendRequestState(to);
      if(buttonState.disabled){
        syncSendRequestButton();
        return;
      }
      try{
        await api('/friends/request','POST',{ to });
        outgoingRequestTargets.add(to);
        syncSendRequestButton();
        await refreshFriendInviteIndicator();
        renderRoute();
      }catch(e){ alert(e?.error || 'failed'); }
    });
  }
  const friendInput = document.getElementById('friend-uuid');
  const friendPreviewWrapper = document.getElementById('friend-preview-wrapper');
  const friendPreviewList = document.getElementById('friend-request-preview');
  const friendErrorEl = document.getElementById('friend-request-error');
  let friendPreviewTimer = null;
  let friendPreviewLookupId = 0;
  const hideFriendPreview = ()=>{
    if(friendPreviewWrapper) friendPreviewWrapper.style.display = 'none';
    if(friendPreviewList) friendPreviewList.innerHTML = '';
  };
  const displayFriendError = (msg='')=>{
    if(!friendErrorEl) return;
    if(msg){ friendErrorEl.textContent = msg; friendErrorEl.style.display = 'block'; }
    else { friendErrorEl.textContent = ''; friendErrorEl.style.display = 'none'; }
  };
  const runFriendPreviewLookup = async (query, lookupId)=>{
    if(!friendPreviewList || !friendPreviewWrapper) return;
    displayFriendError('');
    friendPreviewWrapper.style.display = 'block';
    friendPreviewList.innerHTML = `<div class="friend-preview-loading">${escapeHtml(t('loading') || 'Loading...')}</div>`;
    try{
      const res = await api('/users/'+encodeURIComponent(query),'GET');
      if(friendPreviewLookupId !== lookupId) return;
      const user = res.user;
      if(!user || !user.uuid){
        throw new Error('User not found');
      }
      state._users[user.uuid] = user;
      friendPreviewList.innerHTML = renderFriendCardMarkup({ user });
      const friendEl = friendPreviewList.querySelector('.friend');
      if(friendEl){
        applyFriendNameplate(friendEl, user);
        attachMiniProfileHover(friendEl, user.uuid);
        friendEl.addEventListener('click', ()=>{
          openUserProfilePopup(user.uuid);
        }, { once: true });
      }
    }catch(e){
      if(friendPreviewLookupId !== lookupId) return;
      friendPreviewWrapper.style.display = 'block';
      const msg = t('user_not_found') || 'user does not exist';
      friendPreviewList.innerHTML = `<div class="friend-preview-empty">${escapeHtml(msg)}</div>`;
      displayFriendError(msg);
    }
  };
  friendInput?.addEventListener('input', ()=>{
    syncSendRequestButton();
    if(!friendPreviewList || !friendPreviewWrapper) return;
    clearTimeout(friendPreviewTimer);
    const query = friendInput.value.trim();
    if(!query){
      friendPreviewLookupId++;
      hideFriendPreview();
      displayFriendError('');
      return;
    }
    const lookupId = ++friendPreviewLookupId;
    friendPreviewTimer = setTimeout(()=>{ runFriendPreviewLookup(query, lookupId); }, 700);
  });
  hideFriendPreview();
  displayFriendError('');
  syncSendRequestButton();
  qsa('.ar').forEach(b=>b.addEventListener('click', async (ev)=>{
    ev.preventDefault();
    ev.stopPropagation();
    const id = ev.currentTarget.dataset.id;
    const accept = ev.currentTarget.dataset.accept==='1';
    try{
      await api('/friends.respond','POST',{ requestId: id, accept });
      await refreshFriendInviteIndicator();
      renderRoute();
    }catch(e){ alert(e?.error || 'failed'); }
  }));
  qsa('.room-invite-act').forEach(b=>b.addEventListener('click', async (ev)=>{
    const id = ev.currentTarget.dataset.id;
    const accept = ev.currentTarget.dataset.accept==='1';
    try{
      await api('/room-invites/respond','POST',{ inviteId: id, accept });
      await refreshFriendInviteIndicator();
      renderRoute();
    }catch(e){ alert(e?.error || 'failed'); }
  }));

  (async ()=>{
    try{
      const roomsRes = await api('/rooms','GET').catch(()=>({ rooms: [] }));
      const rooms = roomsRes.rooms || [];
      updateRoomChannelCacheFromRooms(rooms);
      const roomsMap = {};
      rooms.forEach(r=>{ roomsMap[r.id] = r; });
      qsa('.invite-row').forEach(async ir => {
        const from = ir.dataset.from;
        const roomId = ir.dataset.roomId;
        try{
          const u = await getUser(from);
          const senderNameEl = ir.querySelector('.invite-sender-name'); if(senderNameEl) senderNameEl.textContent = u.name || u.uuid;
          const senderIconEl = ir.querySelector('.invite-sender-icon'); if(senderIconEl) senderIconEl.src = u.profile?.photo || '/import/defaultProfile.jpg';
        }catch(e){}
        const roomNameEl = ir.querySelector('.invite-room-name'); const roomIconEl = ir.querySelector('.invite-room-icon');
        const r = roomsMap[roomId];
        if(r){ if(roomNameEl) roomNameEl.textContent = r.name || roomId; if(roomIconEl) roomIconEl.src = r.icon || '/import/defaultProfile.jpg'; }
        else {
          try{
            const rr = await api('/rooms/'+encodeURIComponent(roomId),'GET').catch(()=>null);
            if(rr && rr.room){ if(roomNameEl) roomNameEl.textContent = rr.room.name || roomId; if(roomIconEl) roomIconEl.src = rr.room.icon || '/import/defaultProfile.jpg'; }
            else { if(roomNameEl) roomNameEl.textContent = roomId; }
          }catch(e){ if(roomNameEl) roomNameEl.textContent = roomId; }
        }
      });
    }catch(e){}
  })();
  try{ updatePresenceIndicators(); }catch(e){}
}