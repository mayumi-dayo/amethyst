import { getDesktopShared } from '/desktop/shared.desktop.js';

const THEME_OPTIONS = [
  ['light', 'theme_option_light', 'Diorite'],
  ['dark', 'theme_option_dark', 'Anthracite'],
  ['lavender', 'theme_option_lavender', 'Amethyst'],
  ['cheeto', 'theme_option_cheeto', 'Topaz'],
  ['tropical', 'theme_option_tropical', 'Indicolite'],
  ['crimson', 'theme_option_crimson', 'Cinnabar'],
  ['forest', 'theme_option_forest', 'Forest'],
  ['sakura', 'theme_option_sakura', 'Sakura'],
  ['pico', 'theme_option_pico', 'Cruelty'],
  ['haxx0r', 'theme_option_haxx0r', 'Haxx0r'],
  ['lesbian', 'theme_option_lesbian', 'Sunset'],
  ['mlm', 'theme_option_mlm', 'Pacific Northwest']
];

function renderThemeOptions(t, escapeHtml){
  return THEME_OPTIONS.map(([value, labelKey, fallback])=>`<option value="${value}">${escapeHtml(t(labelKey) || fallback)}</option>`).join('');
}

export async function renderSettingsPage(el){
  const {
    state,
    t,
    api,
    escapeHtml,
    renderToggleButton,
    getAutoScroll,
    getMembersPanelPref,
    getDmFriendProfilePref,
    getNotificationSoundVolume,
    browserNotifyEnabled,
    initializeToggleButtons,
    qs,
    getClientTimezonePayload,
    cacheOwnProfile,
    updateTopUserCenter,
    initI18n,
    renderRoute,
    getTheme,
    setTheme,
    applyTheme,
    setNotificationSoundVolume,
    uploadFile,
    isSupportedCustomFontFile,
    applyCustomFontPreference,
    setNotificationSoundUrl,
    setNotificationSoundName,
    playNotificationSound,
    setAutoScrollLocal,
    setMembersPanelPref,
    setDmFriendProfilePref,
    setBrowserNotifyEnabled,
    setSoundNotifyEnabledGlobal,
    logout
  } = getDesktopShared();
  if(!state.user) return el.innerHTML = '<p>Please login</p>';
  const me = (await api('/me','GET')).user;
  const navItems = [
    { id: 'panel-customisation', label: t('customisation_panel') || 'Customisation' },
    { id: 'panel-misc', label: t('misc_panel') || 'Misc' },
    { id: 'panel-notifications', label: t('notifications') || 'Notifications' },
    { id: 'panel-about', label: t('about') || 'About' },
    { id: 'panel-logout', label: t('logout') || 'Logout' }
  ];
  const navButtons = navItems.map(item=>`<button class="btn room-settings-nav-btn" data-target="${item.id}">${escapeHtml(item.label)}</button>`).join('');
  const defaultPanelId = navItems[0]?.id || 'panel-customisation';
  const customFontUrlValue = escapeHtml(me.customFontUrl || '');
  const customFontNameValue = escapeHtml(me.customFontName || '');
  const customFontButtonLabel = escapeHtml((me.customFontUrl ? t('reset_font_to_default') : t('use_custom_font')) || (me.customFontUrl ? 'Reset font to default' : 'Use custom font'));
  const themeLabel = escapeHtml(t('theme_label') || 'Theme');
  const themeOptions = renderThemeOptions(t, escapeHtml);
  const customPanel = `
    <div id="panel-customisation" class="window room-settings-panel">
      <h3>${escapeHtml(t('customisation_panel') || 'Customisation')}</h3>
  <div style="margin-top:6px">${themeLabel}: <select id="theme" class="amethyst-input">${themeOptions}</select></div>
  <div style="margin-top:6px">${t('language')}: <span class="lang-row"><select id="lang" class="amethyst-input"><option value="en">🇨🇦 English</option><option value="fr">🇫🇷 Français</option><option value="fr-CA">🇨🇦 Français (Québec)</option><option value="ja">🇯🇵 日本語</option><option value="zh">🇨🇳 简体中文</option><option value="tl">🇵🇭 Tagalog</option></select></span></div>
      <div style="margin-top:8px;display:flex;align-items:center;gap:10px">
        <img id="settings-profile-thumb" src="${me.profile?.photo||'/import/defaultProfile.jpg'}" alt="profile" style="width:72px;height:72px;object-fit:cover;border:1px solid #ccc;display:inline-block"/>
        <div><button id="settings-edit-profile" class="btn">${t('edit_profile_button')||'Edit profile'}</button></div>
      </div>
      <div style="margin-top:8px">
        <button id="custom-font-toggle" class="btn">${customFontButtonLabel}</button>
        <input id="custom-font-input" type="file" accept=".ttf,font/ttf" style="display:none" />
        <input id="custom-font-url" type="hidden" value="${customFontUrlValue}" />
        <input id="custom-font-name" type="hidden" value="${customFontNameValue}" />
      </div>
    </div>
  `;
  const autoScrollEnabled = (me.autoscroll || getAutoScroll()) ? true : false;
  const membersPanelEnabled = (()=>{ try{ const value = (me && typeof me.membersPanelExpanded !== 'undefined') ? !!me.membersPanelExpanded : getMembersPanelPref(); return value; }catch(e){ return true; } })();
  const dmFriendProfileEnabled = (()=>{ try{ const value = (me && typeof me.showFriendProfileInDirectMessages !== 'undefined') ? !!me.showFriendProfileInDirectMessages : getDmFriendProfilePref(); return value; }catch(e){ return false; } })();
  const miscPanel = `
    <div id="panel-misc" class="window room-settings-panel">
      <h3>${escapeHtml(t('misc_panel') || 'Misc')}</h3>
      <div style="margin-top:8px">${renderToggleButton('autoscroll', t('autoscroll'), autoScrollEnabled)}</div>
      <div style="margin-top:4px">${renderToggleButton('pref-members-panel', t('members_panel_default')||'Show members panel by default', membersPanelEnabled)}</div>
      <div style="margin-top:4px">${renderToggleButton('pref-dm-friend-profile', t('show_friend_profile_in_direct_messages') || 'Show friend profile in direct messages', dmFriendProfileEnabled)}</div>
    </div>
  `;
  const rawVolumePref = (typeof me.notifySoundVolume === 'number') ? me.notifySoundVolume : getNotificationSoundVolume();
  const clampedVolumePref = Math.min(1, Math.max(0, Number.isFinite(rawVolumePref) ? rawVolumePref : 1));
  const volumePercentDisplay = Math.round(clampedVolumePref * 100);
  const customSoundUrlValue = escapeHtml(me.notifySoundCustomUrl || '');
  const customSoundNameValue = escapeHtml(me.notifySoundCustomName || '');
  const currentSoundLabel = escapeHtml(me.notifySoundCustomName || (me.notifySoundCustomUrl ? (t('custom_sound_uploaded')||'Custom sound') : (t('default_sound_label')||'Default chime')));
  const volumeHelpText = escapeHtml(t('notification_volume_help') || 'Adjust how loud notification sounds play.');
  const customSoundHelpText = escapeHtml(t('custom_sound_help') || 'Upload audio files (mp3, wav, ogg). Applies to all sound notifications.');
  const dndEnabled = !!me.dnd;
  const browserNotifyPref = browserNotifyEnabled();
  const blogNotifyPref = (me.notifyBlogs !== false);
  const soundNotifyPref = (me.notifySoundGlobal !== false);
  const notificationsPanel = `
    <div id="panel-notifications" class="window room-settings-panel">
      <h3>${escapeHtml(t('notifications') || 'Notifications')}</h3>
  <div style="margin-top:8px">${renderToggleButton('pref-dnd', t('status_dnd_label') || 'Do not disturb', dndEnabled)}</div>
      <div style="margin-top:4px">${renderToggleButton('pref-browser-notify', t('banner_notifications')||'Banner notifications', browserNotifyPref)}</div>
      <div style="margin-top:4px">${renderToggleButton('pref-blog-notify', t('blog_notifications_label') || 'Notify me about friend blog posts', blogNotifyPref)}</div>
      <div style="margin-top:4px">${renderToggleButton('pref-sound-global', t('sound_notifications_global')||'Sound notifications (global)', soundNotifyPref)}</div>
      <div class="notification-sound-block">
        <label class="notification-sound-label" for="notification-volume">${t('notification_volume_label')||'Notification volume'}</label>
        <div class="notification-volume-row">
          <input id="notification-volume" type="range" min="0" max="100" value="${volumePercentDisplay}" />
          <span id="notification-volume-value">${volumePercentDisplay}%</span>
        </div>
        <div class="notification-volume-help">${volumeHelpText}</div>
      </div>
      <div class="notification-custom-sound-block">
        <div class="notification-custom-actions">
          <button id="custom-sound-upload" class="btn">${t('upload_custom_sound')||'Upload custom sound'}</button>
          <button id="custom-sound-reset" class="btn" style="margin-left:8px">${t('reset_sound_to_default')||'Use default sound'}</button>
          <input id="custom-sound-input" type="file" accept="audio/*" style="display:none" />
          <input id="custom-sound-url" type="hidden" value="${customSoundUrlValue}" />
          <input id="custom-sound-name" type="hidden" value="${customSoundNameValue}" />
        </div>
        <div class="notification-current-sound">${t('current_sound')||'Current sound'}: <span id="custom-sound-label">${currentSoundLabel}</span></div>
        <div class="notification-sound-help">${customSoundHelpText}</div>
        <div style="margin-top:8px"><button id="global-notify-test" class="btn">${t('play_sample')}</button></div>
      </div>
    </div>
  `;
  const logoutPanel = `
    <div id="panel-logout" class="window room-settings-panel">
      <h3>${escapeHtml(t('logout'))}</h3>
      <div style="margin-top:8px"><button id="logout-settings" class="btn btn-danger">${t('logout')}</button></div>
    </div>
  `;
  const aboutPanel = `
    <div id="panel-about" class="window room-settings-panel">
      <h3>${escapeHtml(t('about') || 'About')}</h3>
	      <div style="margin-top:8px"><button id="settings-open-eula" class="btn">${escapeHtml(t('terms_of_service_and_privacy_policy') || 'Terms of Service and Privacy Policy')}</button></div>
      <div style="margin-top:8px"><button id="settings-open-updatelog" class="btn">update log</button></div>
    </div>
  `;
  el.innerHTML = `
    <div class="room-settings-layout desktop-settings-layout">
      <div class="room-settings-nav">
        <div class="room-settings-nav-header">
          <span>${escapeHtml(t('settings')||'Settings')}</span>
        </div>
        <div class="room-settings-nav-list">
          ${navButtons}
        </div>
      </div>
      <div class="room-settings-content">
        ${customPanel}
        ${miscPanel}
        ${notificationsPanel}
        ${aboutPanel}
        ${logoutPanel}
      </div>
    </div>
  `;
  initializeToggleButtons(el);
  qs('#lang').value = me.lang||'en';
  let volumePersistTimer = null;
  const persistSettingsPatch = async (patch, options={})=>{
    try{
      const updated = await api('/settings','POST', Object.assign({}, patch, getClientTimezonePayload()));
      if(updated?.user){
        cacheOwnProfile(updated.user);
        try{ updateTopUserCenter(); }catch(e){}
      }
      if(options.afterSuccess) await options.afterSuccess(updated?.user || state.user);
      if(options.reinitializeI18n){
        await initI18n();
        renderRoute();
      }
    }catch(err){
      console.warn('Failed to persist settings patch', patch, err);
      if(options.onError) options.onError(err);
    }
  };
  const themeSel = document.getElementById('theme');
  if(themeSel){
    themeSel.value = me.theme || getTheme() || 'light';
    let lastPersistedTheme = me.theme || getTheme() || 'light';
    const persistTheme = async (value)=>{
      const themeValue = value || themeSel.value || 'light';
      setTheme(themeValue);
      applyTheme(themeValue);
      if(state.user) state.user.theme = themeValue;
      if(themeValue === lastPersistedTheme) return;
      const previousPersisted = lastPersistedTheme;
      lastPersistedTheme = themeValue;
      try{
        const updated = await api('/settings','POST',{ theme: themeValue });
        if(updated?.user){
          cacheOwnProfile(updated.user);
          try{ updateTopUserCenter(); }catch(e){}
        }
      }catch(err){
        lastPersistedTheme = previousPersisted;
        console.warn('Failed to persist theme selection', err);
      }
    };
    themeSel.addEventListener('change', ()=>{
      persistTheme(themeSel.value);
    });
  }
  const volumeSlider = qs('#notification-volume');
  const volumeValue = qs('#notification-volume-value');
  const updateVolumeDisplay = ()=>{
    if(volumeSlider && volumeValue){
      const val = Math.round(Math.min(100, Math.max(0, Number(volumeSlider.value)||0)));
      volumeValue.textContent = `${val}%`;
    }
  };
  volumeSlider?.addEventListener('input', updateVolumeDisplay);
  updateVolumeDisplay();
  const persistVolumeSetting = ()=>{
    clearTimeout(volumePersistTimer);
    volumePersistTimer = setTimeout(()=>{
      const value = volumeSlider ? Math.min(1, Math.max(0, Number(volumeSlider.value)/100)) : getNotificationSoundVolume();
      setNotificationSoundVolume(value);
      if(state.user) state.user.notifySoundVolume = value;
      persistSettingsPatch({ notifySoundVolume: value });
    }, 1000);
  };
  volumeSlider?.addEventListener('input', persistVolumeSetting);
  volumeSlider?.addEventListener('change', persistVolumeSetting);
  const uploadBtn = qs('#custom-sound-upload');
  const resetBtn = qs('#custom-sound-reset');
  const fileInput = qs('#custom-sound-input');
  const urlInput = qs('#custom-sound-url');
  const nameInput = qs('#custom-sound-name');
  const currentLabel = qs('#custom-sound-label');
  const customFontBtn = qs('#custom-font-toggle');
  const customFontInput = qs('#custom-font-input');
  const customFontUrlInput = qs('#custom-font-url');
  const customFontNameInput = qs('#custom-font-name');
  const globalTestBtn = qs('#global-notify-test');
  const updateCustomFontButton = ()=>{
    if(!customFontBtn) return;
    const hasCustomFont = !!((customFontUrlInput?.value || '').trim());
    customFontBtn.textContent = (hasCustomFont ? t('reset_font_to_default') : t('use_custom_font')) || (hasCustomFont ? 'Reset font to default' : 'Use custom font');
  };
  customFontBtn?.addEventListener('click', ()=>{
    const hasCustomFont = !!((customFontUrlInput?.value || '').trim());
    if(hasCustomFont){
      if(customFontUrlInput) customFontUrlInput.value = '';
      if(customFontNameInput) customFontNameInput.value = '';
      updateCustomFontButton();
      if(state.user){
        state.user.customFontUrl = '';
        state.user.customFontName = '';
      }
      applyCustomFontPreference(state.user);
      persistSettingsPatch({ customFontUrl: '', customFontName: '' });
      return;
    }
    customFontInput?.click();
  });
  customFontInput?.addEventListener('change', async (ev)=>{
    const file = ev?.target?.files?.[0];
    if(!file || !customFontBtn) return;
    if(!isSupportedCustomFontFile(file)){
      alert(t('custom_font_invalid_type') || 'Please choose a .ttf font file.');
      if(customFontInput) customFontInput.value = '';
      return;
    }
    customFontBtn.disabled = true;
    customFontBtn.textContent = t('uploading') || 'Uploading...';
    try{
      const uploaded = await uploadFile(file);
      if(uploaded?.url){
        if(customFontUrlInput) customFontUrlInput.value = uploaded.url;
        if(customFontNameInput) customFontNameInput.value = file.name || uploaded.name || 'custom-font.ttf';
        if(state.user){
          state.user.customFontUrl = uploaded.url;
          state.user.customFontName = file.name || uploaded.name || 'custom-font.ttf';
        }
        applyCustomFontPreference(state.user);
        updateCustomFontButton();
        persistSettingsPatch({ customFontUrl: uploaded.url, customFontName: file.name || uploaded.name || 'custom-font.ttf' });
        alert(t('saved') || 'Saved');
      }
    }catch(e){
      alert(e?.error || 'Upload failed');
    }finally{
      customFontBtn.disabled = false;
      updateCustomFontButton();
      if(customFontInput) customFontInput.value = '';
    }
  });
  updateCustomFontButton();
  uploadBtn?.addEventListener('click', ()=> fileInput?.click());
  fileInput?.addEventListener('change', async (ev)=>{
    const file = ev?.target?.files?.[0];
    if(!file) return;
    if(!uploadBtn) return;
    if(file.type && !file.type.startsWith('audio/')){
      alert(t('custom_sound_invalid_type') || 'Please choose an audio file.');
      if(fileInput) fileInput.value = '';
      return;
    }
    const originalText = uploadBtn.textContent;
    uploadBtn.disabled = true;
    uploadBtn.textContent = t('uploading') || 'Uploading...';
    try{
      const uploaded = await uploadFile(file);
      if(uploaded?.url){
        const displayName = file.name || uploaded.name || (t('custom_sound_uploaded')||'Custom sound');
        if(urlInput) urlInput.value = uploaded.url;
        if(nameInput) nameInput.value = displayName;
        if(currentLabel) currentLabel.textContent = displayName;
        setNotificationSoundUrl(uploaded.url);
        setNotificationSoundName(displayName);
        if(state.user){
          state.user.notifySoundCustomUrl = uploaded.url;
          state.user.notifySoundCustomName = displayName;
        }
        persistSettingsPatch({ notifySoundCustomUrl: uploaded.url, notifySoundCustomName: displayName });
        alert(t('saved') || 'Saved');
      }
    }catch(e){
      alert(e?.error || 'Upload failed');
    }finally{
      uploadBtn.disabled = false;
      uploadBtn.textContent = originalText;
      if(fileInput) fileInput.value = '';
    }
  });
  resetBtn?.addEventListener('click', ()=>{
    if(urlInput) urlInput.value = '';
    if(nameInput) nameInput.value = '';
    if(currentLabel) currentLabel.textContent = t('default_sound_label') || 'Default chime';
    setNotificationSoundUrl('');
    setNotificationSoundName('');
    if(state.user){
      state.user.notifySoundCustomUrl = '';
      state.user.notifySoundCustomName = '';
    }
    persistSettingsPatch({ notifySoundCustomUrl: '', notifySoundCustomName: '' });
  });
  globalTestBtn?.addEventListener('click', async ()=>{
    const sliderVal = volumeSlider ? Math.min(1, Math.max(0, Number(volumeSlider.value)/100)) : getNotificationSoundVolume();
    const overrideUrl = urlInput?.value ? urlInput.value : undefined;
    try{
      await playNotificationSound({ volumeOverride: sliderVal, urlOverride: overrideUrl });
    }catch(e){
      alert(t('sound_playback_failed') || 'Could not play sound.');
    }
  });
  qs('#autoscroll')?.addEventListener('togglechange', ev=>{
    const value = !!ev.detail?.value;
    setAutoScrollLocal(value);
    if(state.user) state.user.autoscroll = value;
    persistSettingsPatch({ autoscroll: value });
  });
  qs('#pref-members-panel')?.addEventListener('togglechange', ev=>{
    const value = !!ev.detail?.value;
    state.showMembersPanel = value;
    setMembersPanelPref(value);
    persistSettingsPatch({ membersPanelExpanded: value });
  });
  qs('#pref-dm-friend-profile')?.addEventListener('togglechange', ev=>{
    const value = !!ev.detail?.value;
    setDmFriendProfilePref(value);
    if(state.user) state.user.showFriendProfileInDirectMessages = value;
    persistSettingsPatch({ showFriendProfileInDirectMessages: value });
  });
  qs('#pref-browser-notify')?.addEventListener('togglechange', ev=>{
    const value = !!ev.detail?.value;
    setBrowserNotifyEnabled(value);
    persistSettingsPatch({ browserNotify: value });
  });
  qs('#pref-blog-notify')?.addEventListener('togglechange', ev=>{
    const value = !!ev.detail?.value;
    if(state.user) state.user.notifyBlogs = value;
    persistSettingsPatch({ notifyBlogs: value });
  });
  qs('#pref-sound-global')?.addEventListener('togglechange', ev=>{
    const value = !!ev.detail?.value;
    setSoundNotifyEnabledGlobal(value);
    if(state.user) state.user.notifySoundGlobal = value;
    persistSettingsPatch({ notifySoundGlobal: value });
  });
  qs('#pref-dnd')?.addEventListener('togglechange', ev=>{
    const value = !!ev.detail?.value;
    if(state.user) state.user.dnd = value;
    persistSettingsPatch({ dnd: value });
  });
  const editProfileBtn = qs('#settings-edit-profile');
  if(editProfileBtn){
    editProfileBtn.addEventListener('click', ()=>{
      try{ sessionStorage.setItem('profile_back', '#settings'); }catch(e){}
      location.hash = '#myspace-edit';
      renderRoute();
    });
  }
  qs('#lang')?.addEventListener('change', async ()=>{
    const lang = qs('#lang').value;
    getDesktopShared().setLang(lang);
    await persistSettingsPatch({ lang }, { reinitializeI18n: true });
  });
  qs('#settings-open-eula')?.addEventListener('click', ()=>{
    try{ sessionStorage.setItem('about_back_route', '#settings'); }catch(e){}
    location.hash = '#eula';
    renderRoute();
  });
  qs('#settings-open-updatelog')?.addEventListener('click', ()=>{
    try{ sessionStorage.setItem('about_back_route', '#settings'); }catch(e){}
    location.hash = '#updatelog';
    renderRoute();
  });
  const logoutSettings = qs('#logout-settings');
  if(logoutSettings){ logoutSettings.addEventListener('click', ()=>{ logout(); }); }
  const navButtonsInPanel = Array.from(el.querySelectorAll('.room-settings-nav-btn[data-target]'));
  const panelEls = Array.from(el.querySelectorAll('.room-settings-panel'));
  const setActivePanel = (targetId)=>{
    const nextTargetId = targetId || defaultPanelId;
    navButtonsInPanel.forEach(btn=>{
      const isActive = btn.dataset.target === nextTargetId;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });
    panelEls.forEach(panelEl=>{
      panelEl.hidden = panelEl.id !== nextTargetId;
    });
  };
  navButtonsInPanel.forEach(btn=>{
    btn.addEventListener('click', ()=>{
      const targetId = btn.dataset.target;
      if(!targetId) return;
      setActivePanel(targetId);
    });
  });
  setActivePanel(defaultPanelId);
}
