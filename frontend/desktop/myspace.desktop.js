import { getDesktopShared } from '/desktop/shared.desktop.js';

function localDraftStorageKey(userId, scope, field){
  return `draft:${userId || 'anon'}:${scope}:${field}`;
}

function readLocalDraft(shared, scope, field){
  try{
    const userId = shared?.state?.user?.uuid || 'anon';
    const value = localStorage.getItem(localDraftStorageKey(userId, scope, field));
    return value === null ? null : value;
  }catch(e){
    return null;
  }
}

function writeLocalDraft(shared, scope, field, value){
  try{
    const userId = shared?.state?.user?.uuid || 'anon';
    localStorage.setItem(localDraftStorageKey(userId, scope, field), typeof value === 'string' ? value : String(value ?? ''));
  }catch(e){}
}

function clearLocalDraft(shared, scope, field){
  try{
    const userId = shared?.state?.user?.uuid || 'anon';
    localStorage.removeItem(localDraftStorageKey(userId, scope, field));
  }catch(e){}
}

function getMyspaceDraftScope(userId){
  return `myspace:edit:${userId || 'self'}`;
}

export async function renderMySpacePage(el){
  const {
    state,
    api,
    renderMarkdown,
    countryEmoji,
    formatTimezoneDisplay,
    escapeHtml,
    computePresenceDisplay,
    t,
    renderRoute,
    updateProfilePresenceDisplays,
    populateFriendPreviewList
  } = getDesktopShared();
  if(!state.user) return el.innerHTML = '<p>Please login</p>';
  const user = (await api('/me','GET')).user;
  const bannerSrc = user.profile?.banner || '/import/defaultProfile.jpg';
  const photoSrc = user.profile?.photo || '/import/defaultProfile.jpg';
  const flag = user.lastCountry ? countryEmoji(user.lastCountry) : '🏴‍☠️';
  const tzDisplay = user.lastTimezone ? formatTimezoneDisplay(user.lastTimezone) : '';
  const localTz = (()=>{ try{ return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; }catch(e){ return ''; } })();
  const tzTitle = user.lastTimezone ? `${user.lastTimezone} • local: ${localTz}` : `local: ${localTz}`;
  const name = escapeHtml(user.name||user.uuid);
  const uuid = escapeHtml(user.uuid);
  const status = escapeHtml(user.status||'');
  const bioHtml = renderMarkdown(user.profile?.text||'');
  const presenceDisplay = computePresenceDisplay(user);
  const presColor = presenceDisplay.color;
  const presLabel = presenceDisplay.label;
  let myFriends = Array.isArray(user.friends) ? user.friends.slice() : [];
  if(!myFriends.length){
    try{
      const fr = await api('/friends','GET');
      myFriends = fr?.friends || [];
    }catch(e){ myFriends = []; }
  }
  el.innerHTML = `
    <div class="myspace-banner-wrap">
      <img class="myspace-banner" src="${bannerSrc}" alt="banner"/>
      <img class="myspace-avatar-large" src="${photoSrc}" alt="avatar"/>
      <div class="myspace-avatar-meta">
        <div class="myspace-meta-top">
          <div class="myspace-avatar-flag">${flag}</div>
          <div class="myspace-avatar-tz" data-tz="${escapeHtml(user.lastTimezone||'')}" title="${escapeHtml(tzTitle)}">${tzDisplay ? escapeHtml(tzDisplay) : ''}</div>
        </div>
        <div class="myspace-presence" data-presence-uuid="${escapeHtml(user.uuid)}">
          <span class="presence-dot myspace-presence-dot" style="background:${presColor}"></span>
          <span class="myspace-presence-text">-- ${escapeHtml(presLabel)} --</span>
        </div>
      </div>
    </div>
    <div class="myspace-section" style="display:flex;align-items:flex-start;gap:16px">
      <div class="myspace-info" style="flex:1">
        <div class="myspace-name-line">${name} <span class="myspace-status">${status}</span></div>
        <div class="myspace-uuid">${uuid}</div>
        <div class="myspace-friends-block myspace-friends-floating">
          <div class="myspace-friends-heading">${t('friends')}</div>
          <div class="myspace-friends-list" id="myspace-friends-list"></div>
        </div>
        <div class="myspace-bio">${bioHtml}</div>
      </div>
      <div style="margin-top:16px"><button id="edit-myspace" class="btn myspace-edit-stick">${t('edit')}</button></div>
    </div>
  `;
  const editBtn = document.getElementById('edit-myspace');
  if(editBtn){ editBtn.addEventListener('click', ()=>{ location.hash = '#myspace-edit'; renderRoute(); }); }
  try{ updateProfilePresenceDisplays(); }catch(e){}
  populateFriendPreviewList('#myspace-friends-list', myFriends);
}

export async function renderMySpaceEditPage(el){
  const {
    state,
    api,
    countryEmoji,
    formatTimezoneDisplay,
    renderMarkdown,
    computePresenceDisplay,
    escapeHtml,
    t,
    uploadFile,
    openImageCropper,
    renderRoute,
    applyFriendNameplate,
    qs,
    insertAtCursor,
    refreshOwnProfileData
  } = getDesktopShared();
  if(!state.user) return el.innerHTML = '<p>Please login</p>';
  const user = (await api('/me','GET')).user;
  const shared = getDesktopShared();
  const myspaceDraftScope = getMyspaceDraftScope(user.uuid);
  const draftName = readLocalDraft(shared, myspaceDraftScope, 'name');
  const draftStatus = readLocalDraft(shared, myspaceDraftScope, 'status');
  const draftBio = readLocalDraft(shared, myspaceDraftScope, 'bio');
  const initialName = draftName !== null ? draftName : (user.name || '');
  const initialStatus = draftStatus !== null ? draftStatus : (user.status || '');
  const initialBio = draftBio !== null ? draftBio : (user.profile?.text || '');
  const bannerSrc = user.profile?.banner || '/import/defaultProfile.jpg';
  const photoSrc = user.profile?.photo || '/import/defaultProfile.jpg';
  const flag = user.lastCountry ? countryEmoji(user.lastCountry) : '🏴‍☠️';
  const tzDisplay = user.lastTimezone ? formatTimezoneDisplay(user.lastTimezone) : '';
  const localTz = (()=>{ try{ return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; }catch(e){ return ''; } })();
  const tzTitle = user.lastTimezone ? `${user.lastTimezone} • local: ${localTz}` : `local: ${localTz}`;
  const bioHtml = renderMarkdown(user.profile?.text||'');
  const presenceDisplay = computePresenceDisplay(user);
  const presColor = presenceDisplay.color;
  const presLabel = presenceDisplay.label;

  el.innerHTML = `
    <div class="myspace-edit-container">
      <div class="window myspace-edit-form">
        <div class="myspace-edit-header">
          <h3>${escapeHtml(t('edit_profile') || 'Edit Profile')}</h3>
          <div class="myspace-edit-header-actions">
            <button id="save-myspace" class="btn btn-save">${t('save')}</button>
            <button id="cancel-myspace" class="btn">${t('cancel')||'Cancel'}</button>
          </div>
        </div>
        <div class="row">
          <label>${t('banner_image')}</label>
          <input type="file" id="banner-input" accept="image/*" />
          <img id="banner-preview" class="myspace-edit-banner-preview" src="${bannerSrc}" alt="banner preview" />
        </div>
        <div class="row">
          <label>${t('profile_photo')}</label>
          <input type="file" id="photo-input-edit" accept="image/*" />
          <img id="photo-preview-edit" class="myspace-edit-preview" src="${photoSrc}" alt="photo preview" />
        </div>
        <div class="row">
          <label>${t('nameplate_image') || 'Nameplate image'}</label>
          <input type="file" id="nameplate-input" accept="image/*" />
          <div id="nameplate-preview" class="friend myspace-edit-nameplate-preview">
            <img class="avatar" src="${escapeHtml(user.profile?.photo || '/import/defaultProfile.jpg')}" alt="avatar" />
            <div class="friend-meta">
              <div class="friend-name">${escapeHtml(initialName || user.uuid)}</div>
              <div class="friend-status">${escapeHtml(initialStatus)}</div>
            </div>
          </div>
          <div class="myspace-nameplate-actions">
            <button id="nameplate-clear" class="btn">${t('clear_nameplate') || 'Clear nameplate'}</button>
          </div>
        </div>
        <div class="row">
          <label>${t('change_display_name')}</label>
          <input id="name-input" class="amethyst-input" value="${escapeHtml(initialName)}" />
        </div>
        <div class="row">
          <label>${t('status')}</label>
          <input id="status-input" class="amethyst-input" value="${escapeHtml(initialStatus)}" />
        </div>
        <div class="row">
          <label>${t('bio_label')}</label>
          <textarea id="bio-input" class="amethyst-input" rows="6">${escapeHtml(initialBio)}</textarea>
        </div>
        <div class="row" style="margin-top:8px;display:flex;align-items:center;gap:8px">
          <input id="bio-image-input" type="file" accept="image/*" style="display:none" />
          <button id="bio-image-btn" class="btn">${t('upload_image')||'Upload image'}</button>
          <span style="font-size:12px;color:#666">![alt](url) will be inserted at cursor</span>
        </div>
      </div>
      <div class="myspace-edit-preview-panel">
        <div class="myspace-edit-preview-label">${t('preview') || 'Preview'}</div>
        <div id="myspace-live-preview">
          <div class="myspace-banner-wrap">
            <img id="preview-banner-img" class="myspace-banner" src="${bannerSrc}" alt="banner"/>
            <img id="preview-photo-img" class="myspace-avatar-large" src="${photoSrc}" alt="avatar"/>
            <div class="myspace-avatar-meta">
              <div class="myspace-meta-top">
                <div class="myspace-avatar-flag">${flag}</div>
                <div class="myspace-avatar-tz" data-tz="${escapeHtml(user.lastTimezone||'')}" title="${escapeHtml(tzTitle)}">${tzDisplay ? escapeHtml(tzDisplay) : ''}</div>
              </div>
              <div class="myspace-presence" data-presence-uuid="${escapeHtml(user.uuid)}">
                <span class="presence-dot myspace-presence-dot" style="background:${presColor}"></span>
                <span class="myspace-presence-text">-- ${escapeHtml(presLabel)} --</span>
              </div>
            </div>
          </div>
          <div class="myspace-section">
            <div class="myspace-info">
              <div class="myspace-name-line"><span id="preview-name">${escapeHtml(initialName||user.uuid)}</span> <span id="preview-status" class="myspace-status">${escapeHtml(initialStatus)}</span></div>
              <div class="myspace-uuid">${escapeHtml(user.uuid)}</div>
              <div id="preview-bio" class="myspace-bio">${renderMarkdown(initialBio)}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
  const bannerInput = document.getElementById('banner-input');
  const bannerPreview = document.getElementById('banner-preview');
  bannerInput?.addEventListener('change', async (ev)=>{
    const f = ev.target.files && ev.target.files[0]; if(!f) return;
    try{
      const tmp = URL.createObjectURL(f); bannerPreview.src = tmp;
      const up = await uploadFile(f);
      if(up && up.url){ bannerPreview.src = up.url; bannerPreview.dataset.newBanner = up.url; }
      try{ URL.revokeObjectURL(tmp); }catch(e){}
    }catch(e){ alert('upload failed'); }
  });
  const photoInput = document.getElementById('photo-input-edit');
  const photoPreview = document.getElementById('photo-preview-edit');
  photoInput?.addEventListener('change', (ev)=>{
    const f = ev.target.files && ev.target.files[0]; if(!f) return;
    if(f.type === 'image/gif' || /\.gif$/i.test(f.name || '')){
      (async ()=>{
        try{
          const tmp = URL.createObjectURL(f);
          if(photoPreview) photoPreview.src = tmp;
          const up = await uploadFile(f);
          if(up && up.url){
            if(photoPreview) photoPreview.src = up.url;
            photoPreview.dataset.newPhoto = up.url;
          }
          try{ URL.revokeObjectURL(tmp); }catch(e){}
        }catch(err){ console.error(err); alert('upload failed'); }
      })();
      return;
    }
    openImageCropper(f, { size: 512 }, async (err, dataUrl)=>{
      if(err) return;
      try{
        photoPreview.src = dataUrl; photoPreview.dataset.newPhoto = dataUrl;
        const blob = await (await fetch(dataUrl)).blob();
        const file = new File([blob], 'profile.jpg', { type: blob.type || 'image/jpeg' });
        const up = await uploadFile(file);
        if(up && up.url){
          photoPreview.src = up.url; photoPreview.dataset.newPhoto = up.url;
        }
      }catch(e){ console.error(e); alert('upload failed'); }
    });
  });
  document.getElementById('cancel-myspace').addEventListener('click', ()=>{ location.hash = '#myspace'; renderRoute(); });
  const nameplateInput = document.getElementById('nameplate-input');
  const nameplatePreview = document.getElementById('nameplate-preview');
  const nameplateClear = document.getElementById('nameplate-clear');
  if(nameplatePreview){
    nameplatePreview.dataset.pendingNameplate = '';
    nameplatePreview.dataset.cleared = 'false';
    if(user.profile?.nameplate){
      applyFriendNameplate(nameplatePreview, user);
    }
  }
  nameplateInput?.addEventListener('change', async (ev)=>{
    const f = ev.target.files && ev.target.files[0]; if(!f) return;
    let tmp;
    try{
      tmp = URL.createObjectURL(f);
      if(nameplatePreview){
        nameplatePreview.dataset.cleared = 'false';
        const safeUrl = String(tmp).replace(/"/g,'\\"');
        nameplatePreview.style.setProperty('--friend-nameplate-url', `url("${safeUrl}")`);
        nameplatePreview.style.setProperty('--friend-nameplate-active', '1');
      }
      const up = await uploadFile(f);
      if(up && up.url && nameplatePreview){
        nameplatePreview.dataset.pendingNameplate = up.url;
        const safeUrl = String(up.url).replace(/"/g,'\\"');
        nameplatePreview.style.setProperty('--friend-nameplate-url', `url("${safeUrl}")`);
        nameplatePreview.style.setProperty('--friend-nameplate-active', '1');
      }
    }catch(e){ alert('upload failed'); }
    finally{ if(tmp){ try{ URL.revokeObjectURL(tmp); }catch(err){} } }
  });
  nameplateClear?.addEventListener('click', ()=>{
    if(nameplatePreview){
      nameplatePreview.style.removeProperty('--friend-nameplate-url');
      nameplatePreview.style.setProperty('--friend-nameplate-active', '0');
      nameplatePreview.dataset.pendingNameplate = '';
      nameplatePreview.dataset.cleared = 'true';
    }
    if(nameplateInput) nameplateInput.value = '';
  });
  const bioBtn = qs('#bio-image-btn'); const bioInput = qs('#bio-image-input'); const bioTa = qs('#bio-input');
  bioBtn?.addEventListener('click', ()=> bioInput.click());
  bioInput?.addEventListener('change', async (ev)=>{
    const f = ev.target.files && ev.target.files[0]; if(!f) return;
    try{
      const up = await uploadFile(f);
      const url = up.url || '';
      const name = f.name || up.name || 'image';
      insertAtCursor(bioTa, `\n![${escapeHtml(name)}](${url})\n`);
      writeLocalDraft(shared, myspaceDraftScope, 'bio', bioTa.value);
    }catch(e){ alert('upload failed'); }
  });
  document.getElementById('save-myspace').addEventListener('click', async ()=>{
    const newName = document.getElementById('name-input').value.trim();
    const newStatus = document.getElementById('status-input').value.trim();
    const newBio = document.getElementById('bio-input').value;
    const newPhoto = photoPreview.dataset.newPhoto || user.profile?.photo || null;
    const newBanner = bannerPreview.dataset.newBanner || user.profile?.banner || null;
    const newNameplate = (nameplatePreview && nameplatePreview.dataset.cleared === 'true') ? '' : (nameplatePreview?.dataset.pendingNameplate || user.profile?.nameplate || '');
    try{
      await api('/settings','POST',{ name: newName, status: newStatus, profile: { text: newBio, photo: newPhoto, banner: newBanner, nameplate: newNameplate } });
      clearLocalDraft(shared, myspaceDraftScope, 'name');
      clearLocalDraft(shared, myspaceDraftScope, 'status');
      clearLocalDraft(shared, myspaceDraftScope, 'bio');
      await refreshOwnProfileData();
      location.hash = '#myspace'; renderRoute();
    }catch(e){ alert(e.error||'save failed'); }
  });

  const nameInput = document.getElementById('name-input');
  const statusInput = document.getElementById('status-input');
  const bioTextarea = document.getElementById('bio-input');
  const previewName = document.getElementById('preview-name');
  const previewStatus = document.getElementById('preview-status');
  const previewBio = document.getElementById('preview-bio');
  const previewBannerImg = document.getElementById('preview-banner-img');
  const previewPhotoImg = document.getElementById('preview-photo-img');

  nameInput?.addEventListener('input', (ev) => {
    writeLocalDraft(shared, myspaceDraftScope, 'name', ev.target.value);
    if(previewName) previewName.textContent = ev.target.value || user.uuid;
  });
  statusInput?.addEventListener('input', (ev) => {
    writeLocalDraft(shared, myspaceDraftScope, 'status', ev.target.value);
    if(previewStatus) previewStatus.textContent = ev.target.value;
  });
  bioTextarea?.addEventListener('input', (ev) => {
    writeLocalDraft(shared, myspaceDraftScope, 'bio', ev.target.value);
    if(previewBio) previewBio.innerHTML = renderMarkdown(ev.target.value);
  });
  if(bannerPreview){
    const observer = new MutationObserver(() => {
      if(previewBannerImg) previewBannerImg.src = bannerPreview.src;
    });
    observer.observe(bannerPreview, { attributes: true, attributeFilter: ['src'] });
  }
  if(photoPreview){
    const observer = new MutationObserver(() => {
      if(previewPhotoImg) previewPhotoImg.src = photoPreview.src;
    });
    observer.observe(photoPreview, { attributes: true, attributeFilter: ['src'] });
  }
}