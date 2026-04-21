import {
  t,
  setLang,
  getLang,
  initI18n,
  langEmoji,
  fetchJsonWithLocalCache,
  loadRecentMessages,
  registerLayoutServiceWorker,
  saveRecentMessages,
  API,
  EMOJI_CATEGORIES,
  MESSAGE_GROUP_WINDOW_MS,
  MESSAGE_PAGE_SIZE,
  BLOG_PAGE_SIZE,
  DEFAULT_ROLE_COLOR,
  ADMIN_ROLE_NAME,
  CUSTOM_FONT_STYLE_ID
} from '/lib.js';
import { setMobileShared } from '/mobile/shared.mobile.js';
import {
  renderMessagesPage,
  getCurrentDmRoomId,
  getDmConversationUuids,
  getRenderMessagesSelected,
  handleDmFileUpload,
  handleDmRecencyAfterMessage,
  rebuildDmLastActivity,
  setRenderMessagesSelected,
  updateDmLastActivityFromMessages,
  updateDmFriendOrdering,
  updateDmFriendUnreadBadges
} from '/mobile/messages.mobile.js';
import {
  renderRoomsPage,
  updateRoomChannelCacheFromRooms,
  updateRoomRoleCacheFromRooms,
  getRoomChannels,
  resolveChannelId,
  getLastChannel,
  findChannelById,
  splitMembersByPresence,
  getRoomSettings,
  fetchRoomSettingsFromServer,
  scheduleVoiceChannelJoin,
  setLastChannel,
  enableRoomDragSorting,
  applyRoomBackground,
  setRoomSettings
} from '/mobile/rooms.mobiles.js';
import {
  renderBlogsPage,
  renderBlogNewPage,
  ensureBlogPagingState,
  getVisibleBlogEntries,
  resetBlogPaging,
  updateBlogCommentCountState,
  getOrderedBlogComments,
  getVisibleBlogComments,
  getBlogCommentsVisibleCount,
  resetBlogCommentsVisibleCount
} from '/mobile/blogs.mobile.js';
import { renderMySpacePage, renderMySpaceEditPage } from '/mobile/myspace.mobile.js';
import { renderFriendsPage } from '/mobile/friends.mobile.js';
import { renderSettingsPage } from '/mobile/settings.mobile.js';
import { initMobileGestures } from '/mobile/gestures.js';
import {
  bindMobileNotificationHandlers,
  browserNotifyEnabled,
  clearPendingScroll,
  getNotificationSoundVolume,
  playNotificationSound,
  renderUnreadIndicator,
  setBrowserNotifyEnabled,
  setNotificationSoundName,
  setNotificationSoundUrl,
  setNotificationSoundVolume,
  setSoundNotifyEnabledGlobal,
  updateRoomsAndMessagesTopbarIndicators
} from '/mobile/notif.mobile.js';
import {
  emitActivity,
  bindTypingTelemetry,
  emitTyping,
  renderTypingIndicator,
  setFriendStatusText,
  updatePresenceIndicators,
  presenceEntryIsOnline,
  computePresenceDisplay,
  updateProfilePresenceDisplays,
  getClientTimezonePayload,
  getClientTimezoneQueryParams,
  countryEmoji,
  formatTimezoneDisplay,
  initLiveTzUpdater
} from '/mobile/telemetry.mobile.js';
import {
  configureMobileSpeedDial,
  initSpeedDial,
  closeSpeedDial,
  setSpeedDialFeedback,
  updateSpeedDialVoiceUi,
  syncSpeedDialForm,
  applySpeedDialTranslations
} from '/mobile/speedDial.mobile.js';
import {
  ensureMobileMessageLongPressHandlers as popupEnsureMobileMessageLongPressHandlers,
  ensureMobileFriendLongPressHandlers as popupEnsureMobileFriendLongPressHandlers,
  closeMessageEditModal as popupCloseMessageEditModal,
  closeMessageDeleteModal as popupCloseMessageDeleteModal,
  closeMessageActionModal as popupCloseMessageActionModal,
  closeFriendActionModal as popupCloseFriendActionModal,
  openMessageEditModal as popupOpenMessageEditModal,
  openMessageDeleteModal as popupOpenMessageDeleteModal,
  openMessageActionModal as popupOpenMessageActionModal,
  openFriendActionModal as popupOpenFriendActionModal,
  isMessageDeleteModalOpenFor as popupIsMessageDeleteModalOpenFor,
  isMessageActionModalOpenFor as popupIsMessageActionModalOpenFor
} from '/mobile/popup.mobile.js';
let activeEmojiPicker = null;
let activeEmojiPickerCategory = EMOJI_CATEGORIES[0].id;
let activeReactionTooltip = null;
let reactionHandlersBound = false;
let fileDropHandlersBound = false;
const messageReactionsCache = {};
const messageStore = {};

function qs(sel, el=document) { return el.querySelector(sel); }
function qsa(sel, el=document) { return Array.from(el.querySelectorAll(sel)); }

function formatToggleStateLabel(checked){ return checked ? 'ON' : 'OFF'; }
function renderToggleButton(id, label, checked=false){
  const safeLabel = escapeHtml(label || '');
  const state = checked ? 'on' : 'off';
     return `<button type="button" id="${id}" class="setting-toggle" data-toggle-id="${id}" data-state="${state}" aria-pressed="${checked ? 'true' : 'false'}"><span class="setting-toggle-label">${safeLabel}</span><span class="setting-toggle-state">[${formatToggleStateLabel(checked)}]</span></button>`;
}
function updateToggleButtonState(btn, checked){
  if(!btn) return;
  const isOn = !!checked;
  btn.dataset.state = isOn ? 'on' : 'off';
    btn.setAttribute('aria-pressed', isOn ? 'true' : 'false');
    btn.classList.toggle('setting-toggle-on', isOn);
  btn.classList.toggle('setting-toggle-off', !isOn);
  const stateEl = btn.querySelector('.setting-toggle-state');
  if(stateEl) stateEl.textContent = `[${formatToggleStateLabel(isOn)}]`;
}
function initializeToggleButtons(root=document){
  const container = root || document;
  container.querySelectorAll('.setting-toggle').forEach(btn=>{
    if (btn.dataset.toggleInitialized) return;
    btn.dataset.toggleInitialized = '1';
    updateToggleButtonState(btn, btn.dataset.state === 'on');
    btn.addEventListener('click', () => {
      const next = btn.dataset.state !== 'on';
      updateToggleButtonState(btn, next);
      btn.dispatchEvent(new CustomEvent('togglechange', { detail: { id: btn.dataset.toggleId, value: next } }));
    });
  });
}
function getToggleState(id){
  const btn = qs(`#${id}`) || document.querySelector(`[data-toggle-id="${id}"]`);
  if(!btn) return false;
  return btn.dataset.state === 'on';
}
function setToggleState(id, value){
  const btn = qs(`#${id}`) || document.querySelector(`[data-toggle-id="${id}"]`);
  if(!btn) return;
  updateToggleButtonState(btn, !!value);
}

let state = { token: null, user:null, messages:[], blogs:[], blogComments:{}, blogPaging:{ listVisibleCount: BLOG_PAGE_SIZE, comments:{} }, selectedBlogId: null, showMembersPanel: true, pendingReply: null, membersSearchQuery: '', adminMembersSearchQuery: '', messagePaging: {}, dmLastActivity: {} };
state._users = {}; // cache for user objects by uuid
state._roomSettingsSynced = {}; // track which room settings have been fetched from server
state._roomSettingsSelections = { channels: {}, roles: {} };
state._typing = {}; // track who is typing: { roomId: { channel: { uuid: timestamp } } }
state._roomChannelCache = {}; // map of roomId -> [{ id, name }]
state._roomRoleMeta = {}; // map of roomId -> { roles, assignments, colors }
let socket = null;
// track which room/key is currently active in the UI (used for join/scroll/unread)
state.activeRoomId = null;
// track active channel within a room; rooms are collections of channels, not chats themselves
state.activeChannel = null;
state.unread = {};
// per-room+channel unread counts keyed by `${roomId}::${channel}`
state.unreadChannels = {};
state.pendingScroll = {};
state.unreadSummary = { rooms:{} };
state._activeConversation = null;
state.lastRoomBeforeMessages = null;
state.pendingUnreadHighlight = null;
let lastRoute = '';

const mobileUiState = {
  messagesView: 'list',
  roomsView: 'list',
  blogsView: 'list',
  roomSettingsView: 'list',
  roomSettingsTarget: 'panel-room-general',
  settingsView: 'list',
  settingsTarget: 'panel-customisation'
};

let mobileViewportSyncBound = false;

function getRouteButtons(){
  return qsa('.topbtn[data-route]');
}

function wireRouteButtons(){
  getRouteButtons().forEach(btn=>{
    if(btn.dataset.routeBound === '1') return;
    btn.dataset.routeBound = '1';
    btn.addEventListener('click', ()=>{
      const route = btn.dataset.route;
      if(!route) return;
      location.hash = route;
      renderRoute();
    });
  });
}

function translateRouteButtons(){
  getRouteButtons().forEach(btn=>{
    const rawRoute = (btn.dataset.route || '').toString();
    const route = rawRoute.replace(/^#/,'').trim();
    if(route){
      const translated = t(route);
      if(translated && translated !== route) btn.textContent = translated;
      else btn.textContent = route.charAt(0).toUpperCase() + route.slice(1);
    }
    btn.dataset.baseLabel = btn.textContent;
  });
}

function isMobileShellActive(){
  return !!document.body?.classList.contains('mobile-app');
}

function syncMobileViewportMetrics(){
  const rootStyle = document.documentElement?.style;
  if(!rootStyle) return;
  const vv = window.visualViewport;
  const viewportHeight = vv && Number.isFinite(vv.height) ? vv.height : window.innerHeight;
  if(Number.isFinite(viewportHeight) && viewportHeight > 0){
    rootStyle.setProperty('--mobile-viewport-height', `${Math.round(viewportHeight)}px`);
  }
}

function ensureMobileViewportSync(){
  syncMobileViewportMetrics();
  if(mobileViewportSyncBound) return;
  mobileViewportSyncBound = true;
  const scheduleSync = ()=> requestAnimationFrame(()=>{
    syncMobileViewportMetrics();
    updateMobileBottomBarVisibility();
  });
  window.addEventListener('resize', scheduleSync);
  window.addEventListener('orientationchange', scheduleSync);
  window.visualViewport?.addEventListener('resize', scheduleSync);
  window.visualViewport?.addEventListener('scroll', scheduleSync);
  document.addEventListener('focusin', scheduleSync);
  document.addEventListener('focusout', scheduleSync);
}

function alwaysShowNavigationBarPrefKey(){ const uid = (state.user && state.user.uuid) ? state.user.uuid : 'anon'; return `ui:alwaysShowNavigationBar:${uid}`; }
function getAlwaysShowNavigationBarPref(){
  if(state.user && typeof state.user.alwaysShowNavigationBar !== 'undefined') return !!state.user.alwaysShowNavigationBar;
  try{
    const v = localStorage.getItem(alwaysShowNavigationBarPrefKey());
    if(v === null || v === undefined) return false;
    return v === 'true';
  }catch(e){ return false; }
}
function setAlwaysShowNavigationBarPref(v){
  const next = !!v;
  try{ localStorage.setItem(alwaysShowNavigationBarPrefKey(), next ? 'true' : 'false'); }catch(e){}
  try{ if(state.user) state.user.alwaysShowNavigationBar = next; }catch(e){}
}
function shouldHideMobileBottomBarForCurrentContext(){
  if(!isMobileShellActive() || !state.user) return false;
  if(getAlwaysShowNavigationBarPref()) return false;
  const route = (location.hash || '').replace('#','') || 'rooms';
  if(route === 'myspace') return false;
  if(route === 'rooms'){
    return mobileUiState.roomsView === 'chat' || mobileUiState.roomsView === 'members';
  }
  if(route === 'messages'){
    return mobileUiState.messagesView === 'chat';
  }
  if(route.startsWith('user-')){
    let backTo = '';
    try{ backTo = sessionStorage.getItem('profile_back') || ''; }catch(e){ backTo = ''; }
    if(backTo === '#rooms'){
      return mobileUiState.roomsView === 'chat' || mobileUiState.roomsView === 'members';
    }
    if(backTo === '#messages'){
      return mobileUiState.messagesView === 'chat';
    }
  }
  return false;
}
function updateMobileBottomBarVisibility(){
  const bottomBar = document.getElementById('mobile-bottom-bar');
  if(!bottomBar) return;
  bottomBar.classList.toggle('mobile-bottom-bar-below-viewport', shouldHideMobileBottomBarForCurrentContext());
}

function ensureMobileMessageLongPressHandlers(){
  popupEnsureMobileMessageLongPressHandlers();
}

function ensureMobileFriendLongPressHandlers(){
  popupEnsureMobileFriendLongPressHandlers();
}

function ensureMobileNavigationShell(){
  document.body.classList.add('mobile-app');
  const app = document.getElementById('app');
  const topbar = document.getElementById('topbar');
  const main = document.getElementById('main');
  if(!app || !topbar || !main) return;
  let bottomBar = document.getElementById('mobile-bottom-bar');
  if(!bottomBar){
    bottomBar = document.createElement('div');
    bottomBar.id = 'mobile-bottom-bar';
    app.insertBefore(bottomBar, main.nextSibling);
  }
  const left = topbar.querySelector('.left');
  const center = document.getElementById('top-user-center');
  if(left && center && center.parentElement !== left){
    left.prepend(center);
  }
  ['messages','rooms','blogs','friends'].forEach(route=>{
    const btn = document.querySelector(`.topbtn[data-route="#${route}"]`);
    if(btn) bottomBar.appendChild(btn);
  });
  syncMobileViewportMetrics();
  updateMobileBottomBarVisibility();
}

function setMobileMessagesView(view){
  mobileUiState.messagesView = view === 'chat' ? 'chat' : 'list';
  const root = document.querySelector('[data-mobile-panel="messages"]');
  if(root) root.dataset.mobileView = mobileUiState.messagesView;
  updateMobileBottomBarVisibility();
}

const MOBILE_PANEL_TRANSITION_MS = 300;
let mobileMessagesTransitionTimer = null;
let mobileRoomsTransitionTimer = null;

function clearMobileMessagesTransitionTimer(){
  if(mobileMessagesTransitionTimer !== null){
    clearTimeout(mobileMessagesTransitionTimer);
    mobileMessagesTransitionTimer = null;
  }
}

function clearMobileRoomsTransitionTimer(){
  if(mobileRoomsTransitionTimer !== null){
    clearTimeout(mobileRoomsTransitionTimer);
    mobileRoomsTransitionTimer = null;
  }
}

function transitionMobileMessagesToChat(renderFn){
  clearMobileMessagesTransitionTimer();
  setMobileMessagesView('chat');
  mobileMessagesTransitionTimer = setTimeout(async ()=>{
    mobileMessagesTransitionTimer = null;
    await renderFn();
  }, MOBILE_PANEL_TRANSITION_MS);
}

function transitionMobileRoomsToChat(renderFn){
  clearMobileRoomsTransitionTimer();
  setMobileRoomsView('chat');
  mobileRoomsTransitionTimer = setTimeout(async ()=>{
    mobileRoomsTransitionTimer = null;
    await renderFn();
  }, MOBILE_PANEL_TRANSITION_MS);
}

function setMobileRoomsView(view){
  mobileUiState.roomsView = ['chat','members'].includes(view) ? view : 'list';
  const root = document.querySelector('[data-mobile-panel="rooms"]');
  if(root) root.dataset.mobileView = mobileUiState.roomsView;
  updateMobileBottomBarVisibility();
}

function setMobileBlogsView(view){
  mobileUiState.blogsView = view === 'comments' ? 'comments' : 'list';
  const root = document.querySelector('[data-mobile-panel="blogs"]');
  if(root) root.dataset.mobileView = mobileUiState.blogsView;
}

function setMobileSettingsView(view, targetId){
  mobileUiState.settingsView = view === 'detail' ? 'detail' : 'list';
  if(targetId) mobileUiState.settingsTarget = targetId;
  const root = document.querySelector('[data-mobile-panel="settings"]');
  if(root) root.dataset.mobileView = mobileUiState.settingsView;
  qsa('.mobile-settings-panel-host > .room-settings-panel').forEach(panel=>{
    panel.classList.toggle('active', panel.id === mobileUiState.settingsTarget);
  });
  const titleEl = document.getElementById('mobile-settings-panel-title');
  const activeNavBtn = document.querySelector(`.room-settings-nav-btn[data-target="${CSS.escape(mobileUiState.settingsTarget)}"]`);
  if(titleEl) titleEl.textContent = activeNavBtn?.textContent || (t('settings') || 'Settings');
  updateMobileBottomBarVisibility();
}

function setMobileRoomSettingsView(view, targetId){
  mobileUiState.roomSettingsView = view === 'detail' ? 'detail' : 'list';
  if(targetId) mobileUiState.roomSettingsTarget = targetId;
  const root = document.querySelector('[data-mobile-panel="room-settings"]');
  if(root) root.dataset.mobileView = mobileUiState.roomSettingsView;
  qsa('.mobile-room-settings-panel-host > .window').forEach(panel=>{
    panel.classList.toggle('active', panel.id === mobileUiState.roomSettingsTarget);
  });
  const titleEl = document.getElementById('mobile-room-settings-panel-title');
  const activeNavBtn = document.querySelector(`.room-settings-nav-btn[data-target="${CSS.escape(mobileUiState.roomSettingsTarget)}"]`);
  if(titleEl) titleEl.textContent = activeNavBtn?.textContent || (t('room_settings') || 'Room settings');
  updateMobileBottomBarVisibility();
}

const mobileSharedContext = {
  get state(){ return state; },
  get socket(){ return socket; },
  get mobileUiState(){ return mobileUiState; },
  get voiceState(){ return voiceState; },
  get voiceChannelParticipants(){ return voiceChannelParticipants; },
  get BLOG_PAGE_SIZE(){ return BLOG_PAGE_SIZE; },
  t,
  setLang,
  initI18n,
  api,
  qs,
  qsa,
  hideMiniProfile,
  presenceEntryIsOnline,
  isMobileShellActive,
  getMessageRecord,
  formatReplyPreviewSnippet,
  startReplyToMessage,
  openEmojiPickerForMessage,
  closeEmojiPicker,
  closeReactionTooltip,
  normalizeFriendId,
  applyMessageUpdateLocal,
  ensureMobileFriendLongPressHandlers,
  updateFriendInviteIndicatorFromData,
  getDmConversationUuids,
  updateRoomChannelCacheFromRooms,
  updateRoomRoleCacheFromRooms,
  getUser,
  escapeHtml,
  escapeHtmlAttr,
  attachMiniProfileHover,
  transitionMobileMessagesToChat,
  emitActivity,
  clearMobileMessagesTransitionTimer,
  setMobileMessagesView,
  clearMobileRoomsTransitionTimer,
  setMobileRoomsView,
  setFriendStatusText,
  applyFriendNameplate,
  updateDmFriendUnreadBadges,
  updateDmFriendOrdering,
  renderRoute,
  fetchRoomSettingsFromServer,
  applyRoomBackground,
  clearPendingScroll,
  renderUnreadIndicator,
  setActiveConversationFocus,
  getCurrentDmRoomId,
  renderTypingIndicator,
  ensureConversationHistory,
  getConversationMessages,
  renderMessageGroups,
  applyUnreadMessageHighlight,
  updateChannelWelcomeHeader,
  attachInfiniteScroll,
  maybeScroll,
  handleDmFileUpload,
  clearDraft,
  normalizeMessage,
  insertMessagesToState,
  appendMessageToActiveChat,
  handleDmRecencyAfterMessage,
  getDraft,
  emitTyping,
  updateMembersPanelGrouping,
  updatePresenceIndicators,
  updateReplyPreviewUI,
  getRenderMessagesSelected,
  setRenderMessagesSelected,
  getMembersPanelPref,
  isDMRoomId,
  getRoomChannels,
  resolveChannelId,
  getLastChannel,
  findChannelById,
  splitMembersByPresence,
  getRoomSettings,
  splitVoiceChannelMapKey,
  refreshVoiceChannelParticipants,
  scheduleVoiceChannelJoin,
  setLastChannel,
  transitionMobileRoomsToChat,
  enableRoomDragSorting,
  handleRoomFileUpload,
  isNearBottom,
  computePresenceDisplay,
  refreshFriendInviteIndicator,
  renderToggleButton,
  initializeToggleButtons,
  setMobileSettingsView,
  getClientTimezonePayload,
  cacheOwnProfile,
  updateTopUserCenter,
  getTheme,
  setTheme,
  applyTheme,
  getAutoScroll,
  setAutoScrollLocal,
  getAlwaysShowNavigationBarPref,
  setAlwaysShowNavigationBarPref,
  updateMobileBottomBarVisibility,
  getNotificationSoundVolume,
  setNotificationSoundVolume,
  browserNotifyEnabled,
  setBrowserNotifyEnabled,
  setSoundNotifyEnabledGlobal,
  uploadFile,
  isSupportedCustomFontFile,
  applyCustomFontPreference,
  setNotificationSoundUrl,
  setNotificationSoundName,
  playNotificationSound,
  logout,
  formatTimestamp,
  renderMarkdown,
  attachMiniProfilesBySelector,
  attachBottomLoadMore,
  ensureBlogPagingState,
  getVisibleBlogEntries,
  resetBlogPaging,
  updateBlogCommentCountState,
  getOrderedBlogComments,
  getVisibleBlogComments,
  getBlogCommentsVisibleCount,
  resetBlogCommentsVisibleCount,
  setMobileBlogsView,
  openVoiceChannel,
  leaveVoiceChannel,
  renderMobileProfilePage,
  wireMobileProfileFriendsPanel,
  initLiveTzUpdater,
  updateProfilePresenceDisplays,
  populateFriendPreviewList,
  openImageCropper,
  refreshOwnProfileData,
  setDraft,
  clearPendingReply
};

setMobileShared(mobileSharedContext);

function normalizeMessages(list){
  return (list||[]).map(msg=>{
    if(msg && typeof msg === 'object'){
      if(!msg.reactions || typeof msg.reactions !== 'object') msg.reactions = {};
      if(typeof msg.edited === 'undefined') msg.edited = false;
      if(typeof msg.text !== 'string') msg.text = msg.text ? String(msg.text) : '';
  msg.attachments = Array.isArray(msg.attachments) ? msg.attachments : [];
      if(typeof msg.deleted === 'undefined') msg.deleted = false;
      if(msg.deleted){
        if(!msg.deletedBy) msg.deletedBy = msg.author || null;
        if(typeof msg.deletedTs !== 'number') msg.deletedTs = msg.ts || Date.now();
        msg.attachments = [];
        msg.reactions = {};
      }
    }
    return msg;
  });
}

function normalizeMessage(msg){
  const arr = normalizeMessages([msg]);
  return arr && arr[0];
}

function conversationKey(roomId, channel){
  return `${roomId || 'roomless'}::${channel || ''}`;
}

function normalizeChannelEntry(entry){
  if(!entry) return null;
  let type = 'text';
  if(typeof entry === 'object' && entry.type){
    type = String(entry.type).toLowerCase() === 'voice' ? 'voice' : 'text';
  }
  if(typeof entry === 'object'){
    const id = (typeof entry.channel === 'string' && entry.channel.trim()) ? entry.channel.trim()
      : (typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : null);
    const nameSource = (typeof entry.name === 'string' && entry.name.trim()) ? entry.name.trim()
      : (typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim() : null);
    if(id && nameSource) return { id, name: nameSource, type };
    if(id) return { id, name: id, type };
  }else if(typeof entry === 'string'){
    const trimmed = entry.trim();
    if(trimmed) return { id: trimmed, name: trimmed, type: 'text' };
  }
  return null;
}

function normalizeChannelList(rawList){
  const list = Array.isArray(rawList) ? rawList : [];
  const result = [];
  const seenIds = new Set();
  list.forEach(entry => {
    const normalized = normalizeChannelEntry(entry);
    if(!normalized) return;
    if(seenIds.has(normalized.id)) return;
    seenIds.add(normalized.id);
    result.push(normalized);
  });
  return result;
}

function updateSingleRoomChannelCache(room){
  if(!room || !room.id) return [];
  const normalized = normalizeChannelList(room.channels);
  if(!state._roomChannelCache) state._roomChannelCache = {};
  state._roomChannelCache[room.id] = normalized;
  return normalized;
}

function findRoomChannel(roomId, predicate){
  const list = getRoomChannels(roomId);
  return list.find(predicate) || null;
}

function findChannelByName(roomId, name){
  if(!name) return null;
  const lowered = name.toLowerCase();
  return findRoomChannel(roomId, ch => (ch.name || '').toLowerCase() === lowered);
}

function getChannelDisplayName(roomId, channelId){
  if(channelId === 'dm') return 'dm';
  const record = findChannelById(roomId, channelId);
  return record && record.name ? record.name : (channelId || '');
}

function normalizeRoleColor(value){
  if(typeof value !== 'string') return '';
  const trimmed = value.trim();
  if(!trimmed) return '';
  const hex = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  if(!/^[0-9a-f]{6}$/i.test(hex)) return '';
  return '#' + hex.toLowerCase();
}

function computeRoleTextColor(hex){
  const color = normalizeRoleColor(hex);
  if(!color) return '';
  const r = parseInt(color.slice(1,3), 16);
  const g = parseInt(color.slice(3,5), 16);
  const b = parseInt(color.slice(5,7), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.6 ? '#000000' : '#ffffff';
}

function buildRoleStyleAttr(color){
  const normalized = normalizeRoleColor(color);
  if(!normalized) return '';
  const textColor = computeRoleTextColor(normalized) || '#ffffff';
  return `background:${normalized};color:${textColor};border-color:${normalized}`;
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
  state._roomRoleMeta[room.id] = { roles, colors, assignments };
}

function getRoomRoleMeta(roomId){
  if(!roomId) return null;
  if(!state._roomRoleMeta) state._roomRoleMeta = {};
  return state._roomRoleMeta[roomId] || null;
}

function getRoomRoleColors(roomId){
  const meta = getRoomRoleMeta(roomId);
  return meta && meta.colors ? meta.colors : {};
}

function getRolesForMember(roomId, memberId){
  const meta = getRoomRoleMeta(roomId);
  if(!meta || !meta.assignments) return [];
  const list = meta.assignments[memberId];
  return Array.isArray(list) ? list.slice() : [];
}

function ensurePagingEntry(roomId, channel){
  if(!state.messagePaging) state.messagePaging = {};
  const key = conversationKey(roomId, channel);
  if(!state.messagePaging[key]){
    state.messagePaging[key] = { hasMore: true, loading: false, cursor: null, initialized: false };
  }
  return state.messagePaging[key];
}

function applyUnreadSummary(summary){
  const prevRoomIds = new Set(Object.keys(state.unread || {}));
  const roomsData = summary && typeof summary === 'object' && summary.rooms && typeof summary.rooms === 'object' ? summary.rooms : {};
  state.unreadSummary = { rooms: roomsData };
  state.unread = {};
  state.unreadChannels = {};
  Object.entries(roomsData).forEach(([roomId, roomEntry])=>{
    const total = Number(roomEntry?.total) || 0;
    state.unread[roomId] = total;
    prevRoomIds.add(roomId);
    const channels = (roomEntry && typeof roomEntry.channels === 'object') ? roomEntry.channels : {};
    Object.entries(channels).forEach(([channelKey, value])=>{
      const count = Number(value) || 0;
      if(count <= 0) return;
      const normalizedKey = channelKey === '__default__' ? '' : channelKey;
      const fullKey = roomId + '::' + normalizedKey;
      state.unreadChannels[fullKey] = count;
    });
  });
  prevRoomIds.forEach(roomId=> updateRoomBadge(roomId));
  if(state.activeRoomId) updateChannelBadges(state.activeRoomId);
  updateDmFriendUnreadBadges();
  try{ updateRoomsAndMessagesTopbarIndicators(); }catch(e){}
}

function emitConversationFocus(roomId, channel, active){
  if(!roomId || !socket) return;
  if(!socket.connected){
    return;
  }
  const payload = { roomId, active: !!active };
  if(typeof channel === 'string' && channel.length) payload.channel = channel;
  socket.emit('conversation:focus', payload);
}

function setActiveConversationFocus(roomId, channel){
  const prev = state._activeConversation;
  const same = prev && prev.roomId === roomId && prev.channel === channel;
  if(same) return;
  if(prev && prev.roomId){
    emitConversationFocus(prev.roomId, prev.channel, false);
  }
  if(roomId && channel){
    const highlightCount = getUnreadCountForConversation(roomId, channel);
    state.pendingUnreadHighlight = highlightCount > 0 ? { roomId, channel, count: highlightCount } : null;
    state._activeConversation = { roomId, channel };
    emitConversationFocus(roomId, channel, true);
  }else{
    state._activeConversation = null;
    state.pendingUnreadHighlight = null;
  }
  clearUnreadMessageHighlight(document.querySelector('#chat'));
  clearUnreadMessageHighlight(document.querySelector('#dm-chat'));
}

function reemitActiveConversationFocus(){
  const active = state._activeConversation;
  if(active && socket && socket.connected){
    emitConversationFocus(active.roomId, active.channel, true);
  }
}

function clearUnreadMessageHighlight(container){
  if(!container) return;
  container.querySelectorAll('.message-group.message-group-unread-highlight').forEach(group=>{
    group.classList.remove('message-group-unread-highlight');
  });
  container.querySelectorAll('.message.message-unread-highlight').forEach(msg=>{
    msg.classList.remove('message-unread-highlight');
  });
}

function getUnreadCountForConversation(roomId, channel){
  if(!roomId) return 0;
  if(channel === 'dm'){
    return (state.unread && state.unread[roomId]) || 0;
  }
  const key = `${roomId || ''}::${channel || ''}`;
  return (state.unreadChannels && state.unreadChannels[key]) || 0;
}

function applyUnreadMessageHighlight(roomId, channel, container){
  if(!container) return;
  clearUnreadMessageHighlight(container);
  let unreadCount = getUnreadCountForConversation(roomId, channel);
  const pending = state.pendingUnreadHighlight;
  if(pending && pending.roomId === roomId && pending.channel === channel){
    unreadCount = Math.max(unreadCount, pending.count);
  }
  if(!unreadCount) return;
  let remaining = Math.min(unreadCount, 30);
  const groups = Array.from(container.querySelectorAll('.message-group'));
  for(let i = groups.length - 1; i >= 0 && remaining > 0; i--){
    const group = groups[i];
    const fragments = group ? Array.from(group.querySelectorAll('.message[data-message-id]')) : null;
    if(!fragments || !fragments.length) continue;
    group.classList.add('message-group-unread-highlight');
    for(let j = fragments.length - 1; j >= 0 && remaining > 0; j--){
      fragments[j].classList.add('message-unread-highlight');
      remaining--;
    }
  }
  if(pending && pending.roomId === roomId && pending.channel === channel){
    state.pendingUnreadHighlight = null;
  }
}

function removeConversationMessages(roomId, channel){
  if(!Array.isArray(state.messages)) state.messages = [];
  state.messages = state.messages.filter(msg=>{
    if(!msg) return false;
    if(msg.roomId !== roomId) return true;
    if(!channel) return false;
    const msgChannel = msg.channel || '';
    if(msgChannel === channel) return false;
    if(channel === 'dm' && !msgChannel) return false;
    return true;
  });
}

function insertMessagesToState(list){
  if(!Array.isArray(list) || !list.length) return;
  if(!Array.isArray(state.messages)) state.messages = [];
  const map = new Map();
  state.messages.forEach(msg=>{ if(msg && msg.id) map.set(msg.id, msg); });
  list.forEach(msg=>{ if(msg && msg.id) map.set(msg.id, msg); });
  state.messages = Array.from(map.values());
  updateDmLastActivityFromMessages(list);
}

function getConversationMessages(roomId, channel){
  if(!roomId) return [];
  const filtered = (state.messages || []).filter(m=>{
    if(!m || m.roomId !== roomId) return false;
    if(!channel) return true;
    const msgChannel = m.channel || '';
    if(msgChannel === channel) return true;
    if(channel === 'dm' && !msgChannel) return true;
    return false;
  });
  return filtered.slice().sort((a,b)=> Number(a.ts || 0) - Number(b.ts || 0));
}

async function loadConversationPage({ roomId, channel, beforeTs=null, reset=false }){
  if(!roomId) return [];
  const paging = ensurePagingEntry(roomId, channel);
  if(paging.loading) return [];
  paging.loading = true;
  if(reset){
    if(!channel){
      paging.loading = false;
      return [];
    }
    removeConversationMessages(roomId, channel);
    paging.cursor = null;
    paging.hasMore = true;
  }
  const params = new URLSearchParams({ roomId, limit: String(MESSAGE_PAGE_SIZE) });
  if(channel) params.append('channel', channel);
  const cursorToUse = beforeTs || paging.cursor;
  if(cursorToUse){ params.append('beforeTs', String(cursorToUse)); }
  let normalized = [];
  let success = false;
  try{
    const res = await api(`/messages?${params.toString()}`,'GET');
    normalized = normalizeMessages(res.messages || []);
    insertMessagesToState(normalized);
    if(typeof res.hasMore === 'boolean') paging.hasMore = res.hasMore;
    if(res.nextCursor !== undefined && res.nextCursor !== null){
      paging.cursor = res.nextCursor;
    }else if(normalized.length){
      paging.cursor = normalized[0]?.ts || paging.cursor;
    }else if(!paging.cursor && cursorToUse){
      paging.cursor = cursorToUse;
    }
    success = true;
  }catch(err){
    console.warn('Failed to load messages for', roomId, channel, err);
  }finally{
    paging.loading = false;
    if(reset){
      paging.initialized = success;
    }else if(success){
      paging.initialized = true;
    }
  }
  return normalized;
}

async function ensureConversationHistory(roomId, channel){
  if(!roomId) return [];
  const paging = ensurePagingEntry(roomId, channel);
  if(!paging.initialized){
    await loadConversationPage({ roomId, channel, reset: true });
    // if load failed, initialized will remain false so caller can retry later
    if(!paging.initialized && !paging.loading){
      return [];
    }
  }
  return getConversationMessages(roomId, channel);
}

function attachInfiniteScroll(container, roomId, channel, opts={}){
  if(!container || !roomId) return;
  const { onAfterRender=null } = opts;
  const handler = async ()=>{
    if(container.scrollTop > 40) return;
    const paging = ensurePagingEntry(roomId, channel);
    if(paging.loading || !paging.hasMore) return;
    const existing = getConversationMessages(roomId, channel);
    const oldestTs = existing[0]?.ts || paging.cursor || null;
    if(!oldestTs) return;
    const prevHeight = container.scrollHeight;
    const prevScroll = container.scrollTop;
    try{
      await loadConversationPage({ roomId, channel, beforeTs: oldestTs, reset: false });
      await renderMessageGroups(container, getConversationMessages(roomId, channel));
      if(typeof onAfterRender === 'function'){
        onAfterRender();
      }
      container.scrollTop = (container.scrollHeight - prevHeight) + prevScroll;
    }catch(err){
      console.warn('Failed to load older messages', err);
    }
  };
  if(container._infiniteHandler){
    container.removeEventListener('scroll', container._infiniteHandler);
  }
  container._infiniteHandler = handler;
  container.addEventListener('scroll', handler);
}

function attachBottomLoadMore(container, opts={}){
  if(!container) return;
  const { canLoadMore=null, onLoadMore=null, loadingMessage='', loadingClass='' } = opts;
  const handler = async ()=>{
    if(typeof canLoadMore === 'function' && !canLoadMore()) return;
    if((container.scrollHeight - container.clientHeight - container.scrollTop) > 40) return;
    if(container._bottomLoadMorePending) return;
    container._bottomLoadMorePending = true;
    const previousScrollTop = container.scrollTop;
    let indicator = null;
    try{
      if(loadingMessage){
        indicator = document.createElement('div');
        indicator.className = loadingClass || 'chat-loading';
        indicator.textContent = loadingMessage;
        container.appendChild(indicator);
        container.scrollTop = container.scrollHeight - container.clientHeight;
      }
      if(typeof onLoadMore === 'function'){
        await onLoadMore();
        container.scrollTop = previousScrollTop;
      }
    }catch(err){
      console.warn('Failed to load more blog items', err);
    }finally{
      if(indicator && indicator.parentNode === container){
        indicator.remove();
      }
      container._bottomLoadMorePending = false;
    }
  };
  if(container._bottomLoadMoreHandler){
    container.removeEventListener('scroll', container._bottomLoadMoreHandler);
  }
  container._bottomLoadMoreHandler = handler;
  container.addEventListener('scroll', handler);
}

// Remember the last selected channel per room (per user) in localStorage
function lastChannelKey(roomId){
  const uid = (state.user && state.user.uuid) ? state.user.uuid : 'anon';
  return `room:lastChannel:${uid}:${roomId}`;
}
const voiceState = {
  url: null,
  token: null,
  expiresAt: 0,
  socket: null,
  socketPromise: null,
  ready: false,
  currentRoomId: null,
  currentChannel: null,
  currentChannelId: null,
  joined: false,
  popup: null,
  ui: {},
  mediaStream: null,
  mediaRecorder: null,
  muted: false,
  participants: [],
  popupHidden: true,
  dragInfo: null,
  preferredInputDeviceId: null,
  preferredInputLabel: '',
  fullscreen: false,
  prevPopupStyles: null,
  participantsRenderVersion: 0,
  speakingTimers: {},
  pendingVoiceJoinTimer: null
};
configureMobileSpeedDial({
  t,
  qs,
  renderToggleButton,
  initializeToggleButtons,
  getToggleState,
  setToggleState,
  getState: ()=> state,
  getVoiceState: ()=> voiceState,
  api,
  cacheOwnProfile,
  updateTopUserCenter,
  toggleVoiceMute,
  setPreferredVoiceDevice
});
const APP_CONF_PATH = '/app.conf';
let appConfig = null;
let appConfigPromise = null;

function parseAppConfig(text){
  const result = {};
  if(typeof text !== 'string') return result;
  text.split(/\r?\n/).forEach(line=>{
    const trimmed = line.trim();
    if(!trimmed || trimmed.startsWith('#')) return;
    const idx = trimmed.indexOf('=');
    if(idx === -1) return;
    const key = trimmed.slice(0, idx).trim();
    const value = trimmed.slice(idx + 1).trim();
    if(key) result[key] = value;
  });
  return result;
}

function loadAppConfig(){
  if(appConfig) return Promise.resolve(appConfig);
  if(!appConfigPromise){
    appConfigPromise = (typeof fetch !== 'function' ? Promise.resolve('') : fetch(APP_CONF_PATH).then(resp=>{
      if(!resp.ok) return '';
      return resp.text();
    }).catch(()=>''))
    .then(raw=>{
      appConfig = parseAppConfig(raw);
      return appConfig;
    });
  }
  return appConfigPromise;
}
const voiceChannelParticipants = new Map();

const VOICE_CHANNEL_PARTICIPANT_DISPLAY_LIMIT = 4;

function voiceChannelMapKey(roomId, channelId){
  const normalizedRoom = typeof roomId === 'string' ? roomId : (roomId != null ? String(roomId) : '');
  const normalizedChannel = typeof channelId === 'string' ? channelId : (channelId != null ? String(channelId) : '');
  if(!normalizedRoom || !normalizedChannel) return '';
  return `${normalizedRoom}::${normalizedChannel}`;
}

function splitVoiceChannelMapKey(key){
  if(!key) return ['', ''];
  const idx = key.indexOf('::');
  if(idx === -1) return [key, ''];
  return [key.slice(0, idx), key.slice(idx + 2)];
}

function findVoiceChannelParticipantsContainer(roomId, channelId){
  const normalizedRoom = roomId || '';
  const normalizedChannel = channelId || '';
  const nodes = document.querySelectorAll('.channel-participants');
  for(const node of nodes){
    if(node.dataset.room === normalizedRoom && node.dataset.channel === normalizedChannel){
      return node;
    }
  }
  return null;
}

function getVoiceParticipantPhoto(entry){
  const uuid = entry?.userId;
  const cached = uuid ? state._users?.[uuid] : null;
  return cached?.profile?.photo || '/import/defaultProfile.jpg';
}

function refreshVoiceChannelParticipants(roomId, channelId){
  const container = findVoiceChannelParticipantsContainer(roomId, channelId);
  if(!container) return;
  const key = voiceChannelMapKey(roomId, channelId);
  const entries = key ? (voiceChannelParticipants.get(key) || []) : [];
  if(!entries.length){
    container.innerHTML = '';
    container.dataset.hasEntries = '0';
    container.style.display = 'none';
    return;
  }
  container.dataset.hasEntries = '1';
  container.style.display = 'block';
  container.innerHTML = entries.map(entry=>{
    const photo = escapeHtmlAttr(getVoiceParticipantPhoto(entry));
    const name = escapeHtml(entry.displayName || entry.userId || 'User');
    const mutedClass = entry.muted ? ' muted' : '';
    return `<div class="channel-participant${mutedClass}"><img src="${photo}" alt="" loading="lazy"/><span>${name}</span></div>`;
  }).join('');
}

function setVoiceChannelParticipants(roomId, channelId, participants){
  const key = voiceChannelMapKey(roomId, channelId);
  if(!key) return;
  const normalized = Array.isArray(participants) ? participants.map(entry=> ({
    userId: entry?.userId || '',
    displayName: entry?.displayName || '',
    muted: !!entry?.muted
  })) : [];
  voiceChannelParticipants.set(key, normalized);
  refreshVoiceChannelParticipants(roomId, channelId);
  pruneIncomingPlaybackCursors(normalized);
  try{
    ensureVoiceParticipantProfiles(normalized).then(()=> refreshVoiceChannelParticipants(roomId, channelId)).catch(()=>{});
  }catch(e){}
}
const VOICE_TOKEN_BUFFER_MS = 5000;
const VOICE_CHUNK_INTERVAL_MS = 750;
const VOICE_DEVICE_ID_KEY = 'voice:inputDeviceId';
const VOICE_DEVICE_LABEL_KEY = 'voice:inputDeviceLabel';

function loadVoiceDevicePreference(){
  try{
    voiceState.preferredInputDeviceId = localStorage.getItem(VOICE_DEVICE_ID_KEY) || null;
  }catch(e){ voiceState.preferredInputDeviceId = null; }
  try{
    voiceState.preferredInputLabel = localStorage.getItem(VOICE_DEVICE_LABEL_KEY) || '';
  }catch(e){ voiceState.preferredInputLabel = ''; }
}
loadVoiceDevicePreference();
updateSpeedDialVoiceUi();

function persistVoiceDevicePreference(){
  try{
    if(voiceState.preferredInputDeviceId){
      localStorage.setItem(VOICE_DEVICE_ID_KEY, voiceState.preferredInputDeviceId);
    }else{
      localStorage.removeItem(VOICE_DEVICE_ID_KEY);
    }
  }catch(e){}
  try{
    if(voiceState.preferredInputLabel){
      localStorage.setItem(VOICE_DEVICE_LABEL_KEY, voiceState.preferredInputLabel);
    }else{
      localStorage.removeItem(VOICE_DEVICE_LABEL_KEY);
    }
  }catch(e){}
}

function setPreferredVoiceDevice(deviceId, label){
  const normalized = deviceId ? String(deviceId) : null;
  voiceState.preferredInputDeviceId = normalized;
  voiceState.preferredInputLabel = label || '';
  persistVoiceDevicePreference();
  updateSpeedDialVoiceUi();
  if(voiceState.joined){
    restartVoiceRecorderWithNewDevice();
  }
}

function getVoiceToggleButton(){
  if(typeof document === 'undefined') return null;
  return document.getElementById('voice-window-toggle');
}

function updateVoiceChrome(){
  const btn = getVoiceToggleButton();
  const showToggle = !!voiceState.joined;
  if(btn){
    btn.classList.toggle('hidden', !showToggle);
    btn.disabled = !showToggle;
    if(showToggle){
      const channelName = (voiceState.currentChannel && voiceState.currentChannel.name)
        ? voiceState.currentChannel.name.trim()
        : (voiceState.currentChannelId || '').trim();
      const labelName = channelName || 'channel';
      btn.textContent = `voice : ${labelName}`;
    }else{
      btn.textContent = 'Voice';
    }
    btn.setAttribute('aria-pressed', (!showToggle || voiceState.popupHidden) ? 'false' : 'true');
  }
  if(voiceState.popup){
    voiceState.popup.setAttribute('aria-hidden', voiceState.popupHidden ? 'true' : 'false');
  }
}

function showVoicePopup(){
  if(!voiceState.popup) return;
  voiceState.popup.style.display = 'block';
  voiceState.popupHidden = false;
  applyVoicePopupFullscreenState();
  updateVoiceChrome();
}

function hideVoicePopup(){
  if(voiceState.popup){
    voiceState.popup.style.display = 'none';
  }
  voiceState.popupHidden = true;
  updateVoiceChrome();
}

function toggleVoicePopupVisibility(){
  if(!voiceState.popup){
    if(voiceState.currentRoomId && voiceState.currentChannel){
      ensureVoicePopup(voiceState.currentRoomId, voiceState.currentChannel);
    }
    return;
  }
  if(voiceState.popupHidden) showVoicePopup();
  else hideVoicePopup();
}

function applyVoicePopupFullscreenState(){
  if(!voiceState.popup) return;
  voiceState.popup.classList.toggle('voice-popup-fullscreen', !!voiceState.fullscreen);
  if(voiceState.ui?.maximizeBtn){
    voiceState.ui.maximizeBtn.setAttribute('aria-pressed', voiceState.fullscreen ? 'true' : 'false');
  }
}

function setVoicePopupFullscreen(enable){
  const nextState = !!enable;
  if(nextState === voiceState.fullscreen){
    applyVoicePopupFullscreenState();
    return;
  }
  if(nextState){
    voiceState.prevPopupStyles = captureVoicePopupInlineStyles();
  }
  voiceState.fullscreen = nextState;
  applyVoicePopupFullscreenState();
  if(!voiceState.popup) return;
  if(voiceState.fullscreen){
    Object.assign(voiceState.popup.style, {
      top: '0px',
      left: '0px',
      right: 'auto',
      bottom: 'auto',
      width: '100vw',
      height: '100vh'
    });
  }else{
    restoreVoicePopupInlineStyles(voiceState.prevPopupStyles);
    voiceState.prevPopupStyles = null;
  }
}

function toggleVoicePopupFullscreen(){
  setVoicePopupFullscreen(!voiceState.fullscreen);
}

function captureVoicePopupInlineStyles(){
  if(!voiceState.popup) return null;
  const rect = voiceState.popup.getBoundingClientRect();
  return {
    width: voiceState.popup.style.width || `${Math.round(rect.width)}px`,
    height: voiceState.popup.style.height || `${Math.round(rect.height)}px`,
    top: voiceState.popup.style.top || '',
    left: voiceState.popup.style.left || '',
    right: voiceState.popup.style.right || '',
    bottom: voiceState.popup.style.bottom || ''
  };
}

function restoreVoicePopupInlineStyles(stored){
  if(!voiceState.popup) return;
  const props = ['width','height','top','left','right','bottom'];
  props.forEach(prop=>{
    voiceState.popup.style[prop] = stored && stored[prop] !== undefined ? stored[prop] : '';
  });
}

function enableVoicePopupDragging(popup){
  if(!popup || popup.dataset.dragEnabled === '1') return;
  const header = popup.querySelector('.voice-popup-header');
  if(!header) return;
  const startDrag = (event)=>{
    if(voiceState.fullscreen) return;
    if(event.button !== undefined && event.button !== 0 && event.pointerType !== 'touch' && event.pointerType !== 'pen') return;
    if(event.target && event.target.closest && event.target.closest('.voice-popup-actions')) return;
    const rect = popup.getBoundingClientRect();
    voiceState.dragInfo = {
      pointerId: event.pointerId,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top
    };
    popup.style.left = `${rect.left}px`;
    popup.style.top = `${rect.top}px`;
    popup.style.right = 'auto';
    popup.style.bottom = 'auto';
    try{ header.setPointerCapture(event.pointerId); }catch(e){}
    event.preventDefault();
  };
  const moveDrag = (event)=>{
    if(!voiceState.dragInfo || (event.pointerId !== voiceState.dragInfo.pointerId)) return;
    const { offsetX, offsetY } = voiceState.dragInfo;
    let nextLeft = event.clientX - offsetX;
    let nextTop = event.clientY - offsetY;
    const maxLeft = Math.max(0, window.innerWidth - popup.offsetWidth);
    const maxTop = Math.max(0, window.innerHeight - popup.offsetHeight);
    nextLeft = Math.min(Math.max(0, nextLeft), maxLeft);
    nextTop = Math.min(Math.max(0, nextTop), maxTop);
    popup.style.left = `${nextLeft}px`;
    popup.style.top = `${nextTop}px`;
  };
  const endDrag = (event)=>{
    if(!voiceState.dragInfo || (event.pointerId !== voiceState.dragInfo.pointerId)) return;
    voiceState.dragInfo = null;
    try{ header.releasePointerCapture(event.pointerId); }catch(e){}
  };
  header.addEventListener('pointerdown', startDrag);
  header.addEventListener('pointermove', moveDrag);
  header.addEventListener('pointerup', endDrag);
  header.addEventListener('pointercancel', endDrag);
  popup.dataset.dragEnabled = '1';
}

async function ensureVoiceAuthorization(){
  if(voiceState.token && voiceState.expiresAt && (voiceState.expiresAt - Date.now()) > VOICE_TOKEN_BUFFER_MS && voiceState.url){
    return;
  }
  const data = await api('/voice/token','POST',{});
  voiceState.token = data.token;
  voiceState.expiresAt = data.expiresAt || (Date.now() + 60000);
  const config = await loadAppConfig();
  const configuredAddress = config?.voice_server_address || config?.voice_server_address || '';
  voiceState.url = configuredAddress || data.url;
}

async function connectVoiceSocket(){
  if(voiceState.ready && voiceState.socket && voiceState.socket.readyState === WebSocket.OPEN) return;
  if(voiceState.socketPromise) return voiceState.socketPromise;
  if(!voiceState.url) throw new Error('voice-url-missing');
  const SocketImpl = typeof window !== 'undefined' && window.WebSocket ? window.WebSocket : WebSocket;
  if(!SocketImpl) throw new Error('websocket-unsupported');
  voiceState.socketPromise = new Promise((resolve, reject)=>{
    const ws = new SocketImpl(voiceState.url);
    voiceState.socket = ws;
    const cleanup = ()=>{ voiceState.socketPromise = null; };
    ws.addEventListener('open', ()=>{
      try{ ws.send(JSON.stringify({ type: 'authenticate', token: voiceState.token })); }catch(e){}
    });
    ws.addEventListener('message', (event)=>{
      let payload = null;
      try{ payload = JSON.parse(event.data); }catch(e){ return; }
      handleVoicePayload(payload);
      if(payload.type === 'auth-ok'){
        voiceState.ready = true;
        cleanup();
        resolve();
      }
      if(payload.type === 'error' && payload.error === 'invalid_token'){
        cleanup();
        reject(new Error('invalid_token'));
      }
    });
    ws.addEventListener('close', ()=>{
      voiceState.ready = false;
      handleVoiceDisconnect();
      cleanup();
    });
    ws.addEventListener('error', (err)=>{
      cleanup();
      reject(err);
    });
  });
  return voiceState.socketPromise;
}

function handleVoiceDisconnect(){
  if(voiceState.joined){
    voiceState.joined = false;
    stopVoiceRecorder();
  }
  updateVoiceStatus('Voice disconnected');
  refreshVoiceControls();
}

function handleVoicePayload(payload){
  if(!payload || typeof payload !== 'object') return;
  switch(payload.type){
    case 'auth-ok':
      updateVoiceStatus('Voice server connected');
      break;
    case 'join-ack':
      voiceState.joined = true;
      voiceState.muted = false;
      updateVoiceStatus('Connected to voice');
      refreshVoiceControls();
      startVoiceRecorder().catch(()=>{ updateVoiceStatus('Microphone access blocked'); });
      updateVoiceMuteButton();
      sendVoiceMuteState();
      break;
    case 'leave-ack':
      voiceState.joined = false;
      stopVoiceRecorder();
      updateVoiceStatus('Left voice channel');
      refreshVoiceControls();
      break;
    case 'participants':
      voiceState.participants = Array.isArray(payload.participants) ? payload.participants : [];
      setVoiceChannelParticipants(payload.roomId, payload.channelId, voiceState.participants);
      updateVoiceParticipantsList(voiceState.participants);
      break;
    case 'audio-chunk':
      playIncomingVoiceChunk(payload);
      break;
    case 'error':
      if(payload.error === 'invalid_token'){
        voiceState.token = null;
        voiceState.expiresAt = 0;
      }
      updateVoiceStatus(payload.error || 'Voice error');
      refreshVoiceControls();
      break;
    default:
      break;
  }
}

function updateVoiceStatus(message){
  if(voiceState.ui.status){
    voiceState.ui.status.textContent = message || '';
  }
}

function ensureVoicePopup(roomId, channelRecord){
  if(!voiceState.popup){
    const popup = document.createElement('div');
    popup.className = 'voice-popup';
    popup.innerHTML = `
      <div class="voice-popup-header">
        <div class="voice-popup-title">🔊 Voice channel</div>
        <div class="voice-popup-actions">
          <button type="button" class="btn voice-popup-minimize" aria-label="Hide">_</button>
          <button type="button" class="btn voice-popup-maximize" aria-label="Toggle fullscreen">□</button>
          <button type="button" class="btn voice-popup-close" aria-label="Close">×</button>
        </div>
      </div>
      <div class="voice-popup-body">
        <div class="voice-status-text">Not connected</div>
        <div class="voice-controls">
          <button type="button" class="btn voice-join-btn">Join voice</button>
        </div>
        <div class="voice-participants"></div>
      </div>
      <div class="voice-floating-panel">
        <button type="button" class="btn voice-mute-toggle" aria-pressed="false">Mute</button>
        <button type="button" class="btn voice-leave-btn">Leave</button>
      </div>
    `;
    document.body.appendChild(popup);
    popup.style.display = 'none';
    voiceState.popup = popup;
    voiceState.ui = {
      title: popup.querySelector('.voice-popup-title'),
      status: popup.querySelector('.voice-status-text'),
      participants: popup.querySelector('.voice-participants'),
      joinBtn: popup.querySelector('.voice-join-btn'),
      leaveBtn: popup.querySelector('.voice-leave-btn'),
      muteBtn: popup.querySelector('.voice-mute-toggle'),
      minimizeBtn: popup.querySelector('.voice-popup-minimize'),
      maximizeBtn: popup.querySelector('.voice-popup-maximize')
    };
    const closeBtn = popup.querySelector('.voice-popup-close');
    closeBtn?.addEventListener('click', ()=> closeVoicePopup());
    voiceState.ui.minimizeBtn?.addEventListener('click', ()=> hideVoicePopup());
    voiceState.ui.maximizeBtn?.addEventListener('click', ()=> toggleVoicePopupFullscreen());
    voiceState.ui.joinBtn?.addEventListener('click', ()=>{
      if(voiceState.currentRoomId && voiceState.currentChannel){
        joinVoiceChannel(voiceState.currentRoomId, voiceState.currentChannel).catch(()=>{});
      }
    });
    voiceState.ui.leaveBtn?.addEventListener('click', ()=> leaveVoiceChannel('leave-button'));
    voiceState.ui.muteBtn?.addEventListener('click', ()=> toggleVoiceMute());
    enableVoicePopupDragging(popup);
  }
  if(voiceState.popup){
    voiceState.popup.dataset.roomId = roomId || '';
    voiceState.popup.dataset.channelId = channelRecord?.id || '';
    applyVoicePopupFullscreenState();
    showVoicePopup();
  }
  if(voiceState.ui.title){
    voiceState.ui.title.textContent = `🔊 ${channelRecord?.name || 'Voice channel'}`;
  }
  updateVoiceParticipantsList(voiceState.participants || []);
  refreshVoiceControls();
}

function refreshVoiceControls(){
  if(voiceState.ui.joinBtn){
    voiceState.ui.joinBtn.disabled = !!voiceState.joined;
    voiceState.ui.joinBtn.style.display = voiceState.joined ? 'none' : '';
  }
  if(voiceState.ui.leaveBtn){
    voiceState.ui.leaveBtn.disabled = !voiceState.joined;
  }
  if(voiceState.ui.muteBtn){
    voiceState.ui.muteBtn.disabled = !voiceState.joined;
  }
  updateVoiceChrome();
  updateSpeedDialVoiceUi();
}

function updateVoiceParticipantsList(list){
  if(!voiceState.ui.participants) return;
  voiceState.participantsRenderVersion = (voiceState.participantsRenderVersion || 0) + 1;
  const version = voiceState.participantsRenderVersion;
  renderVoiceParticipants(list, version);
}

async function renderVoiceParticipants(list, version){
  if(!voiceState.ui.participants) return;
  let normalized = Array.isArray(list) ? list.slice() : [];
  if(!voiceState.joined && state.user?.uuid){
    normalized = normalized.filter(entry=> entry?.userId !== state.user.uuid);
  }
  await ensureVoiceParticipantProfiles(normalized);
  if(version !== voiceState.participantsRenderVersion || !voiceState.ui.participants) return;
  if(!normalized.length){
    voiceState.ui.participants.innerHTML = '<div class="voice-participant-empty">No one is here yet.</div>';
    return;
  }
  voiceState.ui.participants.innerHTML = normalized.map(renderVoiceParticipantCard).join('');
  applyVoiceSpeakingHighlights();
}

async function ensureVoiceParticipantProfiles(list){
  if(!Array.isArray(list) || !list.length) return;
  const missing = [];
  list.forEach(entry=>{
    const uuid = entry && entry.userId;
    if(uuid && !state._users[uuid] && !missing.includes(uuid)) missing.push(uuid);
  });
  if(!missing.length) return;
  await Promise.all(missing.map(uuid=> getUser(uuid).catch(()=>null)));
}

function renderVoiceParticipantCard(entry){
  const { displayName, banner, photo, uuid } = resolveVoiceParticipantAssets(entry);
  const safeBanner = escapeHtmlAttr(banner);
  const safePhoto = escapeHtmlAttr(photo);
  const safeName = escapeHtml(displayName);
  const safeUuid = escapeHtmlAttr(uuid || '');
  const isMuted = !!entry?.muted;
  const mutedClass = isMuted ? ' is-muted' : '';
  return `
    <div class="voice-participant-card${mutedClass}" data-uuid="${safeUuid}" data-muted="${isMuted ? '1' : '0'}" aria-label="${safeName}" tabindex="0">
      <div class="voice-participant-banner" style="background-image:url('${safeBanner}')">
        <img class="voice-participant-avatar" src="${safePhoto}" alt="" loading="lazy" />
      </div>
      <div class="voice-participant-name">${safeName}</div>
    </div>`;
}

function resolveVoiceParticipantAssets(entry){
  const uuid = entry?.userId || '';
  const cached = uuid ? state._users?.[uuid] : null;
  const profile = cached?.profile || {};
  const displayName = cached?.name || entry?.displayName || uuid || 'User';
  const banner = profile.banner || '/import/defaultProfile.jpg';
  const photo = profile.photo || '/import/defaultProfile.jpg';
  return { uuid, displayName, banner, photo };
}

function markVoiceParticipantSpeaking(uuid){
  if(!uuid) return;
  if(!voiceState.speakingTimers) voiceState.speakingTimers = {};
  clearTimeout(voiceState.speakingTimers[uuid]);
  voiceState.speakingTimers[uuid] = setTimeout(()=>{
    if(voiceState.speakingTimers) delete voiceState.speakingTimers[uuid];
    applyVoiceSpeakingHighlights();
  }, 1200);
  applyVoiceSpeakingHighlights();
}

function applyVoiceSpeakingHighlights(){
  if(!voiceState.ui.participants) return;
  const cards = voiceState.ui.participants.querySelectorAll('.voice-participant-card[data-uuid]');
  cards.forEach(card=>{
    const uuid = card.dataset.uuid;
    const isSpeaking = uuid && voiceState.speakingTimers && voiceState.speakingTimers[uuid];
    card.classList.toggle('is-speaking', !!isSpeaking);
  });
}

function openVoiceChannel(roomId, channelRecord){
  if(!roomId || !channelRecord) return;
  voiceState.currentRoomId = roomId;
  voiceState.currentChannel = channelRecord;
  voiceState.currentChannelId = channelRecord.id;
  voiceState.participants = [];
  ensureVoicePopup(roomId, channelRecord);
  updateVoiceStatus('Connecting…');
  joinVoiceChannel(roomId, channelRecord).catch(()=>{});
}

async function joinVoiceChannel(roomId, channelRecord){
  if(!roomId || !channelRecord) return;
  voiceState.currentRoomId = roomId;
  voiceState.currentChannel = channelRecord;
  voiceState.currentChannelId = channelRecord.id;
  ensureVoicePopup(roomId, channelRecord);
  voiceState.joined = false;
  voiceState.participants = [];
  updateVoiceParticipantsList([]);
  updateVoiceStatus('Connecting…');
  refreshVoiceControls();
  try{
    await ensureVoiceAuthorization();
    try{
      await connectVoiceSocket();
    }catch(err){
      if(err && err.message === 'invalid_token'){
        await ensureVoiceAuthorization();
        await connectVoiceSocket();
      }else{
        throw err;
      }
    }
    if(!voiceState.socket || voiceState.socket.readyState !== WebSocket.OPEN){
      throw new Error('voice_socket_closed');
    }
    voiceState.socket.send(JSON.stringify({ type: 'join-voice', roomId, channelId: channelRecord.id }));
  }catch(err){
    updateVoiceStatus('Voice unavailable');
    refreshVoiceControls();
    throw err;
  }
}

function leaveVoiceChannel(reason){
  if(voiceState.pendingVoiceJoinTimer){
    clearTimeout(voiceState.pendingVoiceJoinTimer);
    voiceState.pendingVoiceJoinTimer = null;
  }
  setVoiceChannelParticipants(voiceState.currentRoomId, voiceState.currentChannelId, []);
  if(voiceState.socket && voiceState.ready){
    try{ voiceState.socket.send(JSON.stringify({ type: 'leave-voice' })); }catch(e){}
  }
  voiceState.joined = false;
  voiceState.muted = false;
  if(voiceState.speakingTimers){
    Object.values(voiceState.speakingTimers).forEach(timer=> clearTimeout(timer));
    voiceState.speakingTimers = {};
  }
  if(state.user?.uuid){
    voiceState.participants = (voiceState.participants || []).filter(p=> p.userId !== state.user.uuid);
    updateVoiceParticipantsList(voiceState.participants);
  }
  stopVoiceRecorder();
  updateVoiceMuteButton();
  updateVoiceStatus(reason === 'close' ? 'Voice closed' : 'Not connected');
  refreshVoiceControls();
}

function closeVoicePopup(){
  leaveVoiceChannel('close');
  setVoicePopupFullscreen(false);
  hideVoicePopup();
}

function toggleVoiceMute(){
  if(!voiceState.joined) return;
  voiceState.muted = !voiceState.muted;
  if(voiceState.mediaRecorder){
    if(voiceState.muted && voiceState.mediaRecorder.state === 'recording' && typeof voiceState.mediaRecorder.pause === 'function'){
      try{ voiceState.mediaRecorder.pause(); }catch(e){}
    }else if(!voiceState.muted && voiceState.mediaRecorder.state === 'paused' && typeof voiceState.mediaRecorder.resume === 'function'){
      try{ voiceState.mediaRecorder.resume(); }catch(e){}
    }
  }
  updateVoiceMuteButton();
  sendVoiceMuteState();
}

function updateVoiceMuteButton(){
  if(voiceState.ui.muteBtn){
    voiceState.ui.muteBtn.dataset.muted = voiceState.muted ? '1' : '0';
    voiceState.ui.muteBtn.setAttribute('aria-pressed', voiceState.muted ? 'true' : 'false');
    voiceState.ui.muteBtn.classList.toggle('is-muted', !!voiceState.muted);
  }
  updateSpeedDialVoiceUi();
}

function sendVoiceMuteState(){
  if(!voiceState.socket || voiceState.socket.readyState !== WebSocket.OPEN) return;
  try{
    voiceState.socket.send(JSON.stringify({ type: 'set-mute', muted: !!voiceState.muted }));
  }catch(e){}
}

async function acquireVoiceStream(){
  if(typeof navigator === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){
    throw new Error('media-not-supported');
  }
  const audioConstraints = { echoCancellation: true, noiseSuppression: true };
  if(voiceState.preferredInputDeviceId){
    audioConstraints.deviceId = { exact: voiceState.preferredInputDeviceId };
  }
  try{
    return await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
  }catch(err){
    if(audioConstraints.deviceId){
      console.warn('Preferred input unavailable, falling back to default', err);
      delete audioConstraints.deviceId;
      return await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
    }
    throw err;
  }
}

async function startVoiceRecorder(){
  if(voiceState.mediaRecorder) return;
  const stream = await acquireVoiceStream();
  voiceState.mediaStream = stream;
  const options = {};
  try{
    if(typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('audio/webm;codecs=opus')){
      options.mimeType = 'audio/webm;codecs=opus';
    }
  }catch(e){ /* ignore */ }
  const recorder = typeof MediaRecorder !== 'undefined'
    ? new MediaRecorder(stream, options.mimeType ? { mimeType: options.mimeType } : undefined)
    : null;
  if(!recorder){
    throw new Error('media-recorder-missing');
  }
  voiceState.mediaRecorder = recorder;
  recorder.addEventListener('dataavailable', async (ev)=>{
    if(!ev.data || !ev.data.size || voiceState.muted) return;
    try{
      const base64 = await blobToBase64(ev.data);
      sendVoiceChunk(base64, recorder.mimeType || options.mimeType || 'audio/webm;codecs=opus');
    }catch(err){ console.warn('voice chunk failed', err); }
  });
  recorder.addEventListener('stop', ()=>{
    stream.getTracks().forEach(track=> track.stop());
    voiceState.mediaStream = null;
    voiceState.mediaRecorder = null;
  });
  recorder.start(VOICE_CHUNK_INTERVAL_MS);
  if(voiceState.muted){
    setTimeout(()=>{
      if(voiceState.mediaRecorder === recorder && typeof recorder.pause === 'function' && recorder.state === 'recording'){
        try{ recorder.pause(); }catch(e){}
      }
    }, 0);
  }
}

async function restartVoiceRecorderWithNewDevice(){
  if(!voiceState.joined) return;
  stopVoiceRecorder();
  try{
    await startVoiceRecorder();
  }catch(err){
    console.warn('Failed to restart voice recorder', err);
    updateVoiceStatus('Microphone unavailable');
    setSpeedDialFeedback('Unable to access the selected microphone.', true);
  }
}

function stopVoiceRecorder(){
  if(voiceState.mediaRecorder){
    try{ voiceState.mediaRecorder.stop(); }catch(e){}
    voiceState.mediaRecorder = null;
  }
  if(voiceState.mediaStream){
    try{ voiceState.mediaStream.getTracks().forEach(track=> track.stop()); }catch(e){}
    voiceState.mediaStream = null;
  }
}

function sendVoiceChunk(base64, mimeType){
  if(!base64 || !voiceState.socket || !voiceState.ready || !voiceState.joined) return;
  if(!voiceState.currentRoomId || !voiceState.currentChannelId) return;
  if(state.user?.uuid){
    markVoiceParticipantSpeaking(state.user.uuid);
  }
  try{
    voiceState.socket.send(JSON.stringify({
      type: 'audio-chunk',
      roomId: voiceState.currentRoomId,
      channelId: voiceState.currentChannelId,
      chunk: base64,
      mimeType: mimeType || 'audio/webm;codecs=opus'
    }));
  }catch(e){ console.warn('voice chunk send failed', e); }
}

const incomingVoiceCtx = (typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext))
  ? new (window.AudioContext || window.webkitAudioContext)()
  : null;
const incomingPlaybackCursors = {};
const supportsVoiceMediaSource = typeof window !== 'undefined' && typeof window.MediaSource !== 'undefined';
const voiceMediaSourceEntries = new Map();
const VOICE_MEDIA_IDLE_MS = 15000;
const VOICE_MEDIA_MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus'
];
let voiceMediaSourceDisabled = false;

function normalizeVoiceUserId(userId){
  const value = typeof userId === 'string' && userId.trim() ? userId.trim() : 'unknown';
  return value;
}

function pickVoiceMediaMime(preferred){
  if(!supportsVoiceMediaSource || typeof window.MediaSource === 'undefined' || typeof window.MediaSource.isTypeSupported !== 'function'){
    return preferred || null;
  }
  if(preferred && window.MediaSource.isTypeSupported(preferred)) return preferred;
  for(const candidate of VOICE_MEDIA_MIME_CANDIDATES){
    if(window.MediaSource.isTypeSupported(candidate)) return candidate;
  }
  return preferred || null;
}

function ensureVoiceMediaEntry(userId, mimeType){
  if(!supportsVoiceMediaSource || voiceMediaSourceDisabled || typeof document === 'undefined') return null;
  const normalized = normalizeVoiceUserId(userId);
  if(voiceMediaSourceEntries.has(normalized)) return voiceMediaSourceEntries.get(normalized);
  try{
    const mediaSource = new MediaSource();
    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.controls = false;
    audioEl.muted = false;
    audioEl.playsInline = true;
    audioEl.style.display = 'none';
    audioEl.dataset.voiceUserId = normalized;
    audioEl.setAttribute('data-role', 'voice-stream');
    const entry = {
      userId: normalized,
      audio: audioEl,
      mediaSource,
      sourceBuffer: null,
      queue: [],
      mimeType: mimeType || null,
      initError: false,
      url: null,
      updateHandler: null,
      cleanupTimer: null
    };
    entry.url = URL.createObjectURL(mediaSource);
    audioEl.src = entry.url;
    document.body.appendChild(audioEl);
    const handleSourceOpen = ()=>{
      if(entry.initError || mediaSource.readyState !== 'open' || entry.sourceBuffer) return;
      const selectedMime = pickVoiceMediaMime(entry.mimeType);
      if(!selectedMime){
        entry.initError = true;
        cleanupVoiceMediaEntry(normalized);
        return;
      }
      try{
        const buffer = mediaSource.addSourceBuffer(selectedMime);
        buffer.mode = 'sequence';
        entry.sourceBuffer = buffer;
        entry.updateHandler = ()=> drainVoiceMediaQueue(entry);
        buffer.addEventListener('updateend', entry.updateHandler);
        buffer.addEventListener('error', ()=>{
          entry.initError = true;
          cleanupVoiceMediaEntry(normalized);
        });
        drainVoiceMediaQueue(entry);
      }catch(err){
        console.warn('voice media source buffer failed', err);
        entry.initError = true;
        cleanupVoiceMediaEntry(normalized);
      }
    };
    mediaSource.addEventListener('sourceopen', handleSourceOpen);
    mediaSource.addEventListener('error', ()=>{
      entry.initError = true;
      cleanupVoiceMediaEntry(normalized);
    });
    audioEl.play().catch(()=>{});
    voiceMediaSourceEntries.set(normalized, entry);
    return entry;
  }catch(err){
    console.warn('voice media source unavailable', err);
    voiceMediaSourceDisabled = true;
    return null;
  }
}

function drainVoiceMediaQueue(entry){
  if(!entry || entry.initError) return;
  if(!entry.sourceBuffer){
    if(entry.cleanupTimer){
      clearTimeout(entry.cleanupTimer);
      entry.cleanupTimer = null;
    }
    return;
  }
  if(!entry.queue.length){
    if(!entry.cleanupTimer){
      entry.cleanupTimer = setTimeout(()=>{
        cleanupVoiceMediaEntry(entry.userId);
      }, VOICE_MEDIA_IDLE_MS);
    }
    return;
  }
  if(entry.mediaSource.readyState !== 'open' || entry.sourceBuffer.updating) return;
  const chunk = entry.queue.shift();
  if(!chunk) return;
  try{
    entry.sourceBuffer.appendBuffer(chunk);
  }catch(err){
    console.warn('voice appendBuffer failed', err);
    entry.initError = true;
    cleanupVoiceMediaEntry(entry.userId);
  }
}

function queueVoiceMediaChunk(userId, arrayBuffer, mimeType){
  if(!supportsVoiceMediaSource || voiceMediaSourceDisabled) return false;
  const entry = ensureVoiceMediaEntry(userId, mimeType);
  if(!entry || entry.initError) return false;
  if(entry.cleanupTimer){
    clearTimeout(entry.cleanupTimer);
    entry.cleanupTimer = null;
  }
  const copy = arrayBuffer.slice(0);
  entry.queue.push(copy);
  drainVoiceMediaQueue(entry);
  return true;
}

function cleanupVoiceMediaEntry(userId){
  const normalized = normalizeVoiceUserId(userId);
  const entry = voiceMediaSourceEntries.get(normalized);
  if(!entry) return;
  voiceMediaSourceEntries.delete(normalized);
  if(entry.cleanupTimer){
    clearTimeout(entry.cleanupTimer);
  }
  try{
    if(entry.sourceBuffer){
      if(entry.updateHandler){
        entry.sourceBuffer.removeEventListener('updateend', entry.updateHandler);
      }
      if(entry.sourceBuffer.updating){
        try{ entry.sourceBuffer.abort(); }catch(e){}
      }
    }
  }catch(e){ }
  try{
    if(entry.mediaSource){
      if(entry.mediaSource.readyState === 'open'){
        try{ entry.mediaSource.endOfStream(); }catch(e){}
      }
    }
  }catch(e){ }
  if(entry.audio){
    try{ entry.audio.pause(); }catch(e){}
    if(entry.audio.src){
      try{ URL.revokeObjectURL(entry.audio.src); }catch(e){}
    }
    if(entry.audio.parentNode){
      try{ entry.audio.parentNode.removeChild(entry.audio); }catch(e){}
    }
  }
}

function cleanupStaleVoiceMediaEntries(keepSet){
  voiceMediaSourceEntries.forEach((entry, key)=>{
    if(!keepSet.has(key)){
      cleanupVoiceMediaEntry(key);
    }
  });
}

function scheduleIncomingPlayback(userId, decodedBuffer){
  if(!incomingVoiceCtx || !decodedBuffer) return;
  const normalizedUser = normalizeVoiceUserId(userId);
  const startAt = incomingVoiceCtx.currentTime + 0.05;
  const source = incomingVoiceCtx.createBufferSource();
  source.buffer = decodedBuffer;
  source.connect(incomingVoiceCtx.destination);
  source.start(startAt);
  incomingPlaybackCursors[normalizedUser] = startAt + decodedBuffer.duration;
}

function pruneIncomingPlaybackCursors(entries){
  const keep = new Set((entries||[]).map(entry=> normalizeVoiceUserId(entry?.userId)));
  Object.keys(incomingPlaybackCursors).forEach(uuid=>{
    if(uuid && !keep.has(uuid)) delete incomingPlaybackCursors[uuid];
  });
  cleanupStaleVoiceMediaEntries(keep);
}

function playIncomingVoiceChunk(payload){
  if(!payload || !payload.chunk) return;
  if(payload.userId) markVoiceParticipantSpeaking(payload.userId);
  try{
    const buffer = base64ToArrayBuffer(payload.chunk);
    if(queueVoiceMediaChunk(payload.userId, buffer, payload.mimeType)){
      return;
    }
    if(incomingVoiceCtx){
      if(incomingVoiceCtx.state !== 'running'){
        incomingVoiceCtx.resume().catch(()=>{});
      }
      const decodeResult = incomingVoiceCtx.decodeAudioData(buffer.slice(0));
      if(decodeResult && typeof decodeResult.then === 'function'){
        decodeResult.then(decoded=>{
          scheduleIncomingPlayback(payload.userId, decoded);
        }).catch(err=>{
          console.warn('voice decode failed', err);
          playIncomingVoiceAudioFallback(buffer, payload.mimeType);
        });
      }else{
        incomingVoiceCtx.decodeAudioData(buffer.slice(0), decoded=>{
          scheduleIncomingPlayback(payload.userId, decoded);
        }, err=>{
          console.warn('voice decode failed', err);
          playIncomingVoiceAudioFallback(buffer, payload.mimeType);
        });
      }
      return;
    }
    playIncomingVoiceAudioFallback(buffer, payload.mimeType);
  }catch(e){ console.warn('voice playback failed', e); }
}

function playIncomingVoiceAudioFallback(buffer, mimeType){
  const type = mimeType || 'audio/webm;codecs=opus';
  const blob = new Blob([buffer], { type });
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  audio.play().catch(()=>{}).finally(()=>{
    setTimeout(()=> URL.revokeObjectURL(url), 4000);
  });
}

function blobToBase64(blob){
  return new Promise((resolve, reject)=>{
    const reader = new FileReader();
    reader.onloadend = ()=>{
      const result = reader.result || '';
      const parts = typeof result === 'string' ? result.split(',') : [];
      resolve(parts.length > 1 ? parts[1] : '');
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function base64ToArrayBuffer(base64){
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for(let i=0;i<len;i++){
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes.buffer;
}

if(typeof window !== 'undefined'){
  window.addEventListener('beforeunload', ()=>{
    leaveVoiceChannel('page-unload');
  });
}

function enableChannelDragSorting(listEl, opts={}){
  if(!listEl) return;
  const { onReorder=null } = opts;
  const items = Array.from(listEl.querySelectorAll('.room-channel-item[data-channel]'));
  if(items.length < 2) return;
  const dragState = { draggingEl: null };
  const handleDragStart = (ev)=>{
    const target = ev.currentTarget;
    if(!target) return;
    dragState.draggingEl = target;
    dragState.draggingEl.classList.add('dragging');
    if(ev.dataTransfer){
      ev.dataTransfer.effectAllowed = 'move';
      try{ ev.dataTransfer.setData('text/plain', dragState.draggingEl.dataset.channel || ''); }catch(e){}
    }
  };
  const handleDragEnd = ()=>{
    if(!dragState.draggingEl) return;
    dragState.draggingEl.classList.remove('dragging');
    dragState.draggingEl = null;
  };
  const handleDragOver = (ev)=>{
    ev.preventDefault();
    if(!dragState.draggingEl) return;
    const target = ev.target.closest('.room-channel-item[data-channel]');
    if(!target || target === dragState.draggingEl) return;
    const rect = target.getBoundingClientRect();
    const insertAfter = ev.clientY > rect.top + rect.height / 2;
    const referenceNode = insertAfter ? target.nextElementSibling : target;
    if(referenceNode === dragState.draggingEl) return;
    listEl.insertBefore(dragState.draggingEl, referenceNode);
  };
  const handleDrop = async (ev)=>{
    ev.preventDefault();
    if(!dragState.draggingEl) return;
    dragState.draggingEl.classList.remove('dragging');
    const orderedIds = Array.from(listEl.querySelectorAll('.room-channel-item[data-channel]'))
      .map(el=> el.dataset.channel)
      .filter(Boolean);
    dragState.draggingEl = null;
    if(typeof onReorder === 'function'){
      try{ await onReorder(orderedIds); }catch(err){ console.warn('Channel reorder failed', err); }
    }
  };
  listEl.addEventListener('dragover', handleDragOver);
  listEl.addEventListener('drop', handleDrop);
  items.forEach(item=>{
    item.draggable = true;
    item.addEventListener('dragstart', handleDragStart);
    item.addEventListener('dragend', handleDragEnd);
  });
}

// Draft helpers: persist unsent message text per user+room+channel so re-renders don't wipe typing
function draftKey(roomId, channel){
  const uid = (state.user && state.user.uuid) ? state.user.uuid : 'anon';
  return `draft:${uid}:${roomId||''}:${channel||''}`;
}
function getDraft(roomId, channel){
  try{ const k = draftKey(roomId, channel); const v = localStorage.getItem(k); return v===null? '': v; }catch(e){ return ''; }
}
function setDraft(roomId, channel, text){
  try{ const k = draftKey(roomId, channel); if(text){ localStorage.setItem(k, text); } else { localStorage.removeItem(k); } }catch(e){}
}
function clearDraft(roomId, channel){
  try{ const k = draftKey(roomId, channel); localStorage.removeItem(k); }catch(e){}
}

async function api(path, method='GET', body){
  const headers = {};
  if(state.token) headers['x-session'] = state.token;
  const isForm = (typeof FormData !== 'undefined') && (body instanceof FormData);
  if(!isForm) headers['Content-Type'] = 'application/json';
  return fetchJsonWithLocalCache({ apiBase: API, path, method, headers, body, isForm, scope: state.user?.uuid || state.token || 'anon' });
}

let recentMessagesPersistTimer = null;

function getRecentCacheScope(){
  return state.user?.uuid || state.token || 'anon';
}

async function hydrateRecentMessagesFromCache(){
  try{
    const cachedMessages = await loadRecentMessages(getRecentCacheScope());
    if(Array.isArray(cachedMessages) && cachedMessages.length && !state.messages.length){
      state.messagePaging = {};
      state.messages = normalizeMessages(cachedMessages);
      rebuildDmLastActivity();
    }
  }catch(e){
    console.warn('Failed to hydrate recent messages from cache', e);
  }
}

function scheduleRecentMessagesCachePersist(){
  clearTimeout(recentMessagesPersistTimer);
  recentMessagesPersistTimer = setTimeout(()=>{
    recentMessagesPersistTimer = null;
    saveRecentMessages(getRecentCacheScope(), state.messages || []).catch(err=>{
      console.warn('Failed to cache recent messages', err);
    });
  }, 250);
}

// Theme helpers
function getTheme(){
  try{ return localStorage.getItem('theme') || 'lavender'; }catch(e){ return 'lavender'; }
}
function setTheme(theme){
  try{ localStorage.setItem('theme', theme); }catch(e){}
}
function applyTheme(theme){
  const th = theme || getTheme();
  try{ document.documentElement.setAttribute('data-theme', th); }catch(e){}
}

function getDefaultAppFontFamily(){
  return "'AmethystFont', 'Segoe UI', Tahoma, sans-serif";
}

function applyCustomFontPreference(user){
  const fontUrl = typeof user?.customFontUrl === 'string' ? user.customFontUrl.trim() : '';
  const existingStyle = document.getElementById(CUSTOM_FONT_STYLE_ID);
  if(existingStyle) existingStyle.remove();
  if(fontUrl){
    const style = document.createElement('style');
    style.id = CUSTOM_FONT_STYLE_ID;
    style.textContent = `@font-face{font-family:'AmethystUserFont';src:url(${JSON.stringify(fontUrl)}) format('truetype');font-weight:normal;font-style:normal;font-display:swap;}`;
    document.head.appendChild(style);
  }
  try{
    document.documentElement.style.setProperty('--app-font-family', fontUrl ? "'AmethystUserFont', 'AmethystFont', 'Segoe UI', Tahoma, sans-serif" : getDefaultAppFontFamily());
  }catch(e){}
}

function isSupportedCustomFontFile(file){
  if(!file) return false;
  const name = String(file.name || '');
  const type = String(file.type || '').toLowerCase();
  if(/\.ttf$/i.test(name)) return true;
  return type === 'font/ttf' || type === 'application/x-font-ttf' || type === 'application/x-font-truetype';
}

// upload a single file and return { url, name, type }
async function uploadFile(file){
  const fd = new FormData();
  fd.append('file', file);
  const res = await api('/upload','POST', fd);
  return res;
}

async function init(){
  registerLayoutServiceWorker();
  await initI18n();
  ensureMobileViewportSync();
  ensureMobileNavigationShell();
  initMobileGestures();
  ensureMobileMessageLongPressHandlers();
  // apply persisted theme early
  applyTheme(getTheme());
  applyCustomFontPreference(null);
  setupGlobalFileDrop();
  // initialize members panel visibility from preference (expanded by default)
  try{ state.showMembersPanel = getMembersPanelPref(); }catch(e){}
  // Attempt auto-login from stored session token
  try{
    const stored = (function(){ try{ return localStorage.getItem('sessionToken'); }catch(e){ return null; } })();
    if(stored){
      state.token = stored;
      try{
        const me = await api('/me','GET');
        if(me && me.user){
          cacheOwnProfile(me.user);
          applyUnreadSummary(me.unread);
          await hydrateRecentMessagesFromCache();
          try{ updateTopUserCenter(); }catch(e){}
          // connect socket after restoring session
          connectSocket(state.token);
        }else{
          // invalid token, clear it
          try{ localStorage.removeItem('sessionToken'); }catch(e){}
          state.token = null; state.user = null;
          applyUnreadSummary(null);
        }
      }catch(e){
        try{ localStorage.removeItem('sessionToken'); }catch(_){}
        state.token = null; state.user = null;
        applyUnreadSummary(null);
      }
    }
  }catch(e){ /* ignore autologin errors */ }
  // diagnostic: print which translation is active and the messages key
  try{
    console.debug('i18n active lang=', (function(){try{return localStorage.getItem('lang')||'en'}catch(e){return 'en'}})(), 't(messages)=', t('messages'));
  }catch(e){}
  wireRouteButtons();
  translateRouteButtons();
  const voiceToggleBtn = document.getElementById('voice-window-toggle');
  if(voiceToggleBtn){
    voiceToggleBtn.addEventListener('click', ()=> toggleVoicePopupVisibility());
  }
  updateVoiceChrome();
  initSpeedDial();
  try{ updateRoomsAndMessagesTopbarIndicators(); }catch(e){}
  ensureReactionEventHandlers();

  // language selector is injected into the login/register views; wiring is done in those renderers

  // try to resume session from storage? (not implemented)
  // initial route: if no token default to login page
  if(!state.token && !location.hash) location.hash = '#login';
  if(!location.hash) location.hash = '#rooms';
  renderRoute();
  refreshFriendInviteIndicator();
}

function topHeader(){
  if(!state.user) return `<div style="float:right">${t('please_login')}</div>`;
  const countryFlag = state.user.lastCountry ? ` ${countryEmoji(state.user.lastCountry)}` : '';
  const langFlag = state.user.lang ? ` ${langEmoji(state.user.lang)}` : '';
  return `<div style="float:right">${escapeHtml(state.user.name)}${countryFlag}${langFlag} <button onclick="logout()" class="btn">${t('logout')}</button></div>`;
}

function getTopbarButton(route){
  const normalized = (route || '').replace(/^#/,'');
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
  const emphasized = `-- ${base} --`;
  btn.textContent = highlight ? emphasized : base;
  btn.classList.toggle('topbtn-highlight', !!highlight);
}

function getFriendsTopbarButton(){
  return getTopbarButton('friends');
}

function updateFriendsTopbarInviteIndicator(hasInvites){
  setTopbarButtonHighlight(getFriendsTopbarButton(), hasInvites);
}

function isLikelyDmRoom(roomId){
  if(!roomId || typeof roomId !== 'string') return false;
  const parts = roomId.split(':');
  if(parts.length !== 2) return false;
  return Boolean(parts[0]) && Boolean(parts[1]);
}

function updateFriendInviteIndicatorFromData(data){
  const incomingCount = Array.isArray(data?.incoming) ? data.incoming.length : 0;
  const roomInvitesCount = Array.isArray(data?.invites) ? data.invites.length : 0;
  const hasInvites = (incomingCount + roomInvitesCount) > 0;
  updateFriendsTopbarInviteIndicator(hasInvites);
}

async function refreshFriendInviteIndicator(){
  if(!state.user){
    updateFriendsTopbarInviteIndicator(false);
    return;
  }
  try{
    const fr = await api('/friends','GET');
    updateFriendInviteIndicatorFromData(fr);
  }catch(e){
    console.warn('Failed to refresh friend invites', e);
  }
}
// update center user display in topbar (profile photo, username, uuid)
function updateTopUserCenter(){
  try{
    const center = document.getElementById('top-user-center');
    if(!center) return;
    if(!state.user){
      center.innerHTML = '';
      try{ syncSpeedDialForm({ force: true }); }catch(e){}
      return;
    }
    const photo = state.user.profile?.photo || '/import/defaultProfile.jpg';
    const name = escapeHtml(state.user.name || state.user.uuid);
    const uuid = escapeHtml(state.user.uuid);
    const countryFlag = state.user.lastCountry ? countryEmoji(state.user.lastCountry) : '';
    // display only one flag (country) next to username
    const nameWithFlag = `${name}${countryFlag ? ' ' + countryFlag : ''}`;
    center.innerHTML = `<div class="user-line"><img src="${photo}" alt="pf"/><div class="user-text"><div class="user-name">${nameWithFlag}</div><div class="user-uuid">${uuid}</div></div></div>`;
    center.classList.add('clickable');
    center.onclick = ()=>{ location.hash = '#myspace'; renderRoute(); };
    try{ syncSpeedDialForm(); }catch(e){}
  }catch(e){ /* ignore */ }
}

function cacheOwnProfile(user){
  if(!user || !user.uuid) return null;
  state.user = user;
  state._users[user.uuid] = user;
  try{ applyCustomFontPreference(user); }catch(e){}
  try{ syncSpeedDialForm(); }catch(e){}
  return user;
}

async function refreshOwnProfileData(){
  try{
    const me = await api('/me','GET');
    if(me && me.user){
      const cached = cacheOwnProfile(me.user);
      try{ updateTopUserCenter(); }catch(e){}
      return cached;
    }
  }catch(e){
    console.warn('Failed to refresh own profile data', e);
  }
  return null;
}

async function refreshUserProfileData(uuid){
  if(!uuid) return null;
  if(state.user && state.user.uuid === uuid){
    return refreshOwnProfileData();
  }
  try{
    const res = await api('/users/'+encodeURIComponent(uuid),'GET');
    if(res && res.user){
      state._users[uuid] = res.user;
      return res.user;
    }
  }catch(e){
    console.warn('Failed to refresh profile for', uuid, e);
  }
  return null;
}

function escapeHtml(s=''){ return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
// escape for attribute values
function escapeHtmlAttr(s=''){ return String(s).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

// Minimal Markdown -> HTML renderer with safe escaping and limited features
function renderMarkdown(md=''){
  try{
    // base escape to neutralize raw HTML
    let s = String(md);
    s = s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    // headings (#, ##, ###) at start of line
    s = s.replace(/(^|\n)###\s+(.+?)(?=\n|$)/g, '$1<h3>$2</h3>');
    s = s.replace(/(^|\n)##\s+(.+?)(?=\n|$)/g, '$1<h2>$2</h2>');
    s = s.replace(/(^|\n)#\s+(.+?)(?=\n|$)/g, '$1<h1>$2</h1>');
    // bold and italic
    s = s.replace(/\*\*([^\*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/\*([^\*]+)\*/g, '<em>$1</em>');
    // images (and videos using common extensions) ![alt](url)
    s = s.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (m, alt, url)=>{
      const u = String(url||'');
      if(/\.(mp4|webm|ogg)(\?.*)?$/i.test(u)){
        return `<video controls preload="metadata" src="${escapeHtmlAttr(u)}" title="${escapeHtmlAttr(alt)}"></video>`;
      }
      const safeUrl = escapeHtmlAttr(u);
      const safeAlt = escapeHtmlAttr(alt);
      return `<a class="md-image-link" href="${safeUrl}" target="_blank" rel="noopener noreferrer"><img src="${safeUrl}" alt="${safeAlt}" loading="lazy"/></a>`;
    });
    // links [text](url)
    s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (m, text, url)=>{
      const u = String(url||'');
      return `<a href="${escapeHtmlAttr(u)}" target="_blank" rel="noopener noreferrer">${escapeHtml(text)}</a>`;
    });
    // auto-linkify plain URLs (http, https, ftp)
    // Use a placeholder to avoid re-processing already-linked URLs
    const urlPattern = /(?<!["'>])(https?:\/\/|ftp:\/\/)([^\s<>"]+)/gi;
    s = s.replace(urlPattern, (match, protocol, rest) => {
      const fullUrl = protocol + rest;
      return `<a href="${escapeHtmlAttr(fullUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(fullUrl)}</a>`;
    });
    // code blocks ```
    s = s.replace(/```([\s\S]*?)```/g, (m, code)=> `<pre><code>${code}</code></pre>`);
    // paragraphs: split on double newline, convert single newline to <br/>
    const parts = s.split(/\n{2,}/).map(p => `<p>${p.replace(/\n/g,'<br/>')}</p>`);
    return parts.join('');
  }catch(e){ return `<p>${escapeHtml(md)}</p>`; }
}

// format timestamp (ms) to 'HH:mm yyyy/mm/dd' in viewer's local time
function formatTimestamp(ts){
  if(!ts) return '';
  try{
    const d = new Date(ts);
    const pad = (n)=> String(n).padStart(2,'0');
    const yyyy = d.getFullYear();
    const mm = pad(d.getMonth()+1);
    const dd = pad(d.getDate());
    const HH = pad(d.getHours());
    const MM = pad(d.getMinutes());
    // format as 'yyyy/mm/dd - HH:mm'
    return `${yyyy}/${mm}/${dd} - ${HH}:${MM}`;
  }catch(e){ return ''; }
}

// fetch user info with simple cache
async function getUser(uuid){
  if(!uuid) return null;
  if(state._users[uuid]) return state._users[uuid];
  try{ const u = await api('/users/'+encodeURIComponent(uuid),'GET'); state._users[uuid]=u.user; return u.user; }catch(e){ return { uuid, name: uuid, profile: { photo: null } }; }
}

function applyFriendNameplate(el, user){
  if(!el) return;
  const url = user?.profile?.nameplate || '';
  if(url){
    const safeUrl = String(url).replace(/"/g,'\\"');
    el.style.setProperty('--friend-nameplate-url', `url("${safeUrl}")`);
    el.style.setProperty('--friend-nameplate-active', '1');
  }else{
    el.style.removeProperty('--friend-nameplate-url');
    el.style.setProperty('--friend-nameplate-active', '0');
  }
  const targetUuid = user?.uuid || el.dataset?.uuid;
  if(targetUuid) attachMiniProfileHover(el, targetUuid);
}

const miniProfileState = {
  timer: null,
  hideTimer: null,
  anchor: null,
  pendingAnchor: null,
  pendingUuid: null,
  uuid: null,
  roomId: null,
  card: null
};

function ensureMiniProfileCard(){
  if(miniProfileState.card) return miniProfileState.card;
  const card = document.createElement('div');
  card.id = 'mini-profile-card';
  card.className = 'mini-profile-card';
  card.addEventListener('mouseenter', ()=>{ miniProfileState.hoverCard = true; clearTimeout(miniProfileState.hideTimer); miniProfileState.hideTimer = null; });
  card.addEventListener('mouseleave', ()=>{ miniProfileState.hoverCard = false; scheduleMiniProfileHide(); });
  card.addEventListener('wheel', (e)=>{ e.stopPropagation(); }, { passive: true });
  document.body.appendChild(card);
  miniProfileState.card = card;
  return card;
}

function navigateToUserProfile(uuid, backTo){
  if(!uuid) return;
  const currentHash = backTo || location.hash || '#rooms';
  try{ sessionStorage.setItem('profile_back', currentHash); }catch(e){}
  try{
    if(currentHash === '#rooms' && state.activeRoomId) sessionStorage.setItem('profile_room_context', state.activeRoomId);
    else sessionStorage.removeItem('profile_room_context');
  }catch(e){}
  hideMiniProfile(true);
  location.hash = '#user-' + encodeURIComponent(uuid);
  renderRoute();
}

function attachMiniProfileHover(el, uuid){
  if(!el || !uuid) return;
  el.dataset.miniProfileUuid = uuid;
  if(isMobileShellActive()){
    if(typeof el.closest === 'function' && el.classList?.contains('friend') && el.closest('.messages-side .rooms-list')){
      return;
    }
    if(el.dataset.miniProfileMobileBound === '1') return;
    el.addEventListener('click', (ev)=>{
      const targetUuid = ev.currentTarget?.dataset?.miniProfileUuid;
      if(!targetUuid) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      navigateToUserProfile(targetUuid);
    }, true);
    el.dataset.miniProfileMobileBound = '1';
    return;
  }
  if(el.dataset.miniProfileBound === '1') return;
  el.addEventListener('mouseenter', miniProfileEnterHandler);
  el.addEventListener('mouseleave', miniProfileLeaveHandler);
  el.addEventListener('click', miniProfileClickHandler);
  el.dataset.miniProfileBound = '1';
}

function renderMobileProfileRolesPanel(user, roomId){
  if(!roomId || !user?.uuid) return '';
  const roles = getRolesForMember(roomId, user.uuid);
  if(!roles.length) return '';
  const roleColors = getRoomRoleColors(roomId);
  const content = roles.map(roleName=>{
    const styleAttr = buildRoleStyleAttr(roleColors[roleName]);
    const styleMarkup = styleAttr ? ` style="${escapeHtmlAttr(styleAttr)}"` : '';
    const defaultClass = styleAttr ? '' : ' mini-profile-role-default';
    return `<span class="mini-profile-role${defaultClass}"${styleMarkup}>${escapeHtml(roleName)}</span>`;
  }).join('');
  return `
      <div class="window mobile-profile-section">
        <div class="mobile-profile-role-panel">${content}</div>
      </div>
  `;
}

function miniProfileEnterHandler(ev){
  const el = ev.currentTarget;
  const uuid = el.dataset.miniProfileUuid;
  if(!uuid) return;
  clearTimeout(miniProfileState.timer);
  clearTimeout(miniProfileState.hideTimer);
  miniProfileState.pendingAnchor = el;
  miniProfileState.pendingUuid = uuid;
  miniProfileState.timer = setTimeout(()=>{
    if(miniProfileState.pendingAnchor !== el) return;
    showMiniProfile(el, uuid);
  }, 500);
}

function miniProfileLeaveHandler(ev){
  if(miniProfileState.pendingAnchor === ev.currentTarget){
    miniProfileState.pendingAnchor = null;
    miniProfileState.pendingUuid = null;
  }
  clearTimeout(miniProfileState.timer);
  scheduleMiniProfileHide();
}

function miniProfileClickHandler(ev){
  const el = ev.currentTarget;
  const uuid = el?.dataset?.miniProfileUuid;
  if(!uuid) return;
  ev.preventDefault();
  ev.stopPropagation();
  clearTimeout(miniProfileState.timer);
  clearTimeout(miniProfileState.hideTimer);
  miniProfileState.pendingAnchor = null;
  miniProfileState.pendingUuid = null;
  showMiniProfile(el, uuid);
}

function attachMiniProfilesBySelector(root, selector){
  const scope = root || document;
  if(!scope || typeof scope.querySelectorAll !== 'function' || !selector) return;
  scope.querySelectorAll(selector).forEach(el=>{
    const uuid = el?.dataset?.uuid;
    if(uuid) attachMiniProfileHover(el, uuid);
  });
}

function resolveMiniProfileRoomId(anchor){
  if(!anchor) return '';
  const direct = anchor.dataset?.roomId;
  if(direct) return direct;
  if(typeof anchor.closest === 'function'){
    const parent = anchor.closest('[data-room-id]');
    if(parent && parent.dataset && parent.dataset.roomId) return parent.dataset.roomId;
  }
  return '';
}

function scheduleMiniProfileHide(){
  clearTimeout(miniProfileState.hideTimer);
  miniProfileState.hideTimer = setTimeout(()=> hideMiniProfile(true), 200);
}

function hideMiniProfile(immediate){
  clearTimeout(miniProfileState.timer);
  clearTimeout(miniProfileState.hideTimer);
  miniProfileState.hideTimer = null;
  miniProfileState.timer = null;
  miniProfileState.anchor = null;
  miniProfileState.pendingAnchor = null;
  miniProfileState.pendingUuid = null;
  miniProfileState.uuid = null;
  miniProfileState.roomId = null;
  const card = miniProfileState.card;
  if(card){
    cleanupMiniProfileRoleOverflow(card);
    card.classList.remove('visible');
    card.innerHTML = '';
  }
}

async function showMiniProfile(anchor, uuid){
  if(!anchor || !uuid) return;
  if(isMobileShellActive()){
    navigateToUserProfile(uuid);
    return;
  }
  clearTimeout(miniProfileState.timer);
  miniProfileState.timer = null;
  miniProfileState.anchor = anchor;
  miniProfileState.pendingAnchor = null;
  miniProfileState.pendingUuid = null;
  miniProfileState.uuid = uuid;
  const roomId = resolveMiniProfileRoomId(anchor);
  miniProfileState.roomId = roomId || null;
  const card = ensureMiniProfileCard();
  cleanupMiniProfileRoleOverflow(card);
  card.innerHTML = '<div class="mini-profile-loading">Loading...</div>';
  card.classList.add('visible');
  positionMiniProfileCard(card, anchor.getBoundingClientRect());
  let user = null;
  try{ user = await getUser(uuid); }catch(e){ user = null; }
  if(miniProfileState.uuid !== uuid){ return; }
  if(!user){
    card.innerHTML = '<div class="mini-profile-loading">Failed to load profile</div>';
    positionMiniProfileCard(card, anchor.getBoundingClientRect());
    return;
  }
  card.innerHTML = renderMiniProfileContent(user, { roomId });
  renderMiniProfileRoles(card);
  wireMiniProfileRoleOverflow(card);
  positionMiniProfileCard(card, anchor.getBoundingClientRect());
}

function positionMiniProfileCard(card, rect){
  if(!card || !rect) return;
  let width = card.offsetWidth;
  if(!width){
    try{ width = parseFloat(getComputedStyle(card).width)||0; }catch(e){ width = 0; }
  }
  const height = card.offsetHeight || (width ? width * (3/2) : 0);
  let left = rect.right + 12;
  if(left + width > window.innerWidth - 12){
    left = Math.max(12, rect.left - width - 12);
  }
  let top = rect.top;
  if(top + height > window.innerHeight - 12){
    top = Math.max(12, window.innerHeight - height - 12);
  }
  top = Math.max(12, top);
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;
}

function renderMiniProfileContent(user, opts={}){
  const banner = user?.profile?.banner || '/import/defaultProfile.jpg';
  const photo = user?.profile?.photo || '/import/defaultProfile.jpg';
  const name = escapeHtml(user?.name || user?.uuid || '');
  const status = escapeHtml(user?.status || '');
  const uuid = escapeHtml(user?.uuid || '');
  const flag = user?.lastCountry ? countryEmoji(user.lastCountry) : '';
  const tzDisplay = user?.lastTimezone ? formatTimezoneDisplay(user.lastTimezone) : '';
  const presence = computePresenceDisplay(user);
  const presenceColor = presence?.color || '#4caf50';
  const bioHtml = renderMarkdown(user?.profile?.text || '');
  const statusMarkup = `
        <span class="mini-profile-status-wrap">
          <span class="presence-dot" style="background:${escapeHtmlAttr(presenceColor)}"></span>
          <span>${status}</span>
        </span>`;
  const flagPieces = [];
  if(flag) flagPieces.push(flag);
  if(tzDisplay) flagPieces.push(tzDisplay);
  const flagTz = flagPieces.join(' ');
  const roomId = typeof opts.roomId === 'string' ? opts.roomId : '';
  const memberRoles = (roomId && user?.uuid) ? getRolesForMember(roomId, user.uuid) : [];
  const roleColors = roomId ? getRoomRoleColors(roomId) : {};
  const rolesJson = memberRoles.length ? JSON.stringify(memberRoles) : '';
  const colorsJson = memberRoles.length ? JSON.stringify(roleColors || {}) : '';
  const roleAttrs = [];
  if(roomId) roleAttrs.push(`data-room-id="${escapeHtmlAttr(roomId)}"`);
  if(rolesJson) roleAttrs.push(`data-role-list="${escapeHtmlAttr(rolesJson)}"`);
  if(colorsJson) roleAttrs.push(`data-role-colors="${escapeHtmlAttr(colorsJson)}"`);
  const rolesMarkup = memberRoles.length
    ? `<div class="mini-profile-roles-floating"${roleAttrs.length ? ' ' + roleAttrs.join(' ') : ''}></div>`
    : '';
  return `
    <div class="mini-profile-banner">
      <img src="${escapeHtmlAttr(banner)}" alt="banner"/>
      <img class="mini-profile-avatar" src="${escapeHtmlAttr(photo)}" alt="avatar"/>
    </div>
    <div class="mini-profile-body">
      ${rolesMarkup}
      <div class="mini-profile-name-line">
        <div class="mini-profile-name-block">
          <span class="mini-profile-name">${name}</span>
        </div>
        ${statusMarkup}
      </div>
      <div class="mini-profile-uuid-row">
        <span class="mini-profile-uuid">${uuid}</span>
        <span class="mini-profile-flag-tz">${flagTz ? escapeHtml(flagTz) : ''}</span>
      </div>
      <div class="mini-profile-bio">${bioHtml}</div>
    </div>
  `;
}

function renderMobileProfileCard(user, opts={}){
  const banner = user?.profile?.banner || '/import/defaultProfile.jpg';
  const photo = user?.profile?.photo || '/import/defaultProfile.jpg';
  const name = escapeHtml(user?.name || user?.uuid || '');
  const status = escapeHtml(user?.status || '');
  const uuid = escapeHtml(user?.uuid || '');
  const flag = user?.lastCountry ? countryEmoji(user.lastCountry) : '';
  const tzDisplay = user?.lastTimezone ? formatTimezoneDisplay(user.lastTimezone) : '';
  const presence = computePresenceDisplay(user);
  const presenceColor = presence?.color || '#4caf50';
  const roomId = typeof opts.roomId === 'string' ? opts.roomId : '';
  const memberRoles = (roomId && user?.uuid) ? getRolesForMember(roomId, user.uuid) : [];
  const roleColors = roomId ? getRoomRoleColors(roomId) : {};
  const rolesJson = memberRoles.length ? JSON.stringify(memberRoles) : '';
  const colorsJson = memberRoles.length ? JSON.stringify(roleColors || {}) : '';
  const roleAttrs = [];
  if(roomId) roleAttrs.push(`data-room-id="${escapeHtmlAttr(roomId)}"`);
  if(rolesJson) roleAttrs.push(`data-role-list="${escapeHtmlAttr(rolesJson)}"`);
  if(colorsJson) roleAttrs.push(`data-role-colors="${escapeHtmlAttr(colorsJson)}"`);
  const rolesMarkup = memberRoles.length
    ? `<div class="mini-profile-roles-floating"${roleAttrs.length ? ' ' + roleAttrs.join(' ') : ''}></div>`
    : '';
  const statusMarkup = `
        <span class="mini-profile-status-wrap mobile-profile-status-wrap">
          <span class="presence-dot" style="background:${escapeHtmlAttr(presenceColor)}"></span>
          <span class="mobile-profile-status-text">${status}</span>
        </span>`;
  const flagTzMarkup = `
        <span class="mini-profile-flag-tz mobile-profile-flag-tz">
          <span class="mobile-profile-flag">${flag ? escapeHtml(flag) : ''}</span>
          <span class="mobile-profile-tz-text">${tzDisplay ? escapeHtml(tzDisplay) : ''}</span>
        </span>`;
  const actionMarkup = opts.actionMarkup || '';
  const profileActionMarkup = opts.profileActionMarkup || '';
  return `
    <div class="window mobile-profile-card">
      <div class="mini-profile-banner">
        <div class="mobile-profile-card-actions">${actionMarkup}</div>
        <img src="${escapeHtmlAttr(banner)}" alt="banner"/>
        <img class="mini-profile-avatar" src="${escapeHtmlAttr(photo)}" alt="avatar"/>
      </div>
      <div class="mini-profile-body mobile-profile-hero-body">
        ${rolesMarkup}
        ${profileActionMarkup ? `<div class="mobile-profile-primary-action">${profileActionMarkup}</div>` : ''}
        <div class="mini-profile-name-line">
          <div class="mini-profile-name-block">
            <span class="mini-profile-name">${name}</span>
          </div>
          ${statusMarkup}
        </div>
        <div class="mini-profile-uuid-row">
          <span class="mini-profile-uuid">${uuid}</span>
          ${flagTzMarkup}
        </div>
      </div>
    </div>
  `;
}

function renderMobileProfilePage(user, opts={}){
  const aboutLabel = escapeHtml(t('about_me') || 'About Me');
  const friendsLabel = escapeHtml(t('friends') || 'Friends');
  const friendsCount = Number.isFinite(opts.friendsCount) ? Math.max(0, opts.friendsCount) : (Array.isArray(user?.friends) ? user.friends.length : 0);
  const bioHtml = renderMarkdown(user?.profile?.text || '');
  const friendsListId = opts.friendsListId ? ` id="${escapeHtmlAttr(opts.friendsListId)}"` : '';
  const topActionMarkup = opts.topActionMarkup ? `<div class="mobile-profile-top-actions">${opts.topActionMarkup}</div>` : '';
  const rolesPanelMarkup = opts.rolesPanelMarkup || '';
  return `
    <div class="mobile-profile-page">
      ${topActionMarkup}
      ${renderMobileProfileCard(user, { actionMarkup: opts.actionMarkup || '', profileActionMarkup: opts.profileActionMarkup || '', roomId: opts.roomId || '' })}
      ${rolesPanelMarkup}
      <div class="window mobile-profile-section">
        <div class="mobile-profile-section-title">${aboutLabel}</div>
        <div class="mini-profile-bio mobile-profile-about">${bioHtml}</div>
      </div>
      <div class="window mobile-profile-section mobile-profile-friends-panel is-collapsed">
        <button class="mobile-profile-section-toggle" type="button" aria-expanded="false">
          <span class="mobile-profile-section-title">${friendsLabel} [${escapeHtml(String(friendsCount))}]</span>
        </button>
        <div class="mobile-profile-section-body">
          <div class="myspace-friends-list mobile-profile-friends-list"${friendsListId}></div>
        </div>
      </div>
    </div>
  `;
}

function wireMobileProfileFriendsPanel(root){
  const scope = root || document;
  const panel = scope.querySelector('.mobile-profile-friends-panel');
  if(!panel) return;
  const toggle = panel.querySelector('.mobile-profile-section-toggle');
  if(!toggle || toggle.dataset.bound === '1') return;
  const applyState = expanded=>{
    panel.classList.toggle('is-collapsed', !expanded);
    toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  };
  toggle.dataset.bound = '1';
  applyState(false);
  toggle.addEventListener('click', ()=>{
    const expanded = toggle.getAttribute('aria-expanded') === 'true';
    applyState(!expanded);
  });
}

function wireMiniProfileRoleOverflow(card){
  if(!card) return;
  card.querySelectorAll('.mini-profile-role-more').forEach(btn=>{
    if(btn.dataset.rolePopupBound === '1') return;
    btn.dataset.rolePopupBound = '1';
    btn.addEventListener('click', ev=>{
      ev.preventDefault();
      ev.stopPropagation();
      const container = btn.closest('.mini-profile-roles-floating');
      if(!container) return;
      const existing = container.querySelector('.mini-profile-role-popup');
      if(existing){
        teardownMiniProfileRolePopup(container);
        existing.remove();
        return;
      }
      teardownMiniProfileRolePopup(container);
      let allRoles = [];
      try{
        const raw = container.dataset.roleList || '[]';
        const parsed = JSON.parse(raw);
        if(Array.isArray(parsed)) allRoles = parsed;
      }catch(e){ allRoles = []; }
      let colorMap = {};
      try{
        const rawColors = container.dataset.roleColors || '{}';
        const parsedColors = JSON.parse(rawColors);
        if(parsedColors && typeof parsedColors === 'object') colorMap = parsedColors;
      }catch(e){ colorMap = {}; }
      const popup = document.createElement('div');
      popup.className = 'mini-profile-role-popup';
      if(!allRoles.length){
        const empty = document.createElement('div');
        empty.className = 'mini-profile-role-item is-empty';
        empty.textContent = t('no_roles_assigned') || 'No roles yet';
        popup.appendChild(empty);
      }else{
        allRoles.forEach(roleName=>{
          const item = document.createElement('div');
          item.className = 'mini-profile-role-item';
          item.textContent = roleName;
          const colorRaw = colorMap ? colorMap[roleName] : '';
          const normalized = normalizeRoleColor(colorRaw);
          if(normalized){
            const textColor = computeRoleTextColor(normalized) || '#ffffff';
            item.style.background = normalized;
            item.style.borderColor = normalized;
            item.style.color = textColor;
          }
          popup.appendChild(item);
        });
      }
      container.appendChild(popup);
      btn.setAttribute('aria-expanded', 'true');
      const onDoc = event =>{
        if(container.contains(event.target)) return;
        teardownMiniProfileRolePopup(container);
        if(popup.parentElement) popup.remove();
      };
      const onKey = event =>{
        if(event.key === 'Escape' || event.key === 'Esc'){
          event.preventDefault();
          teardownMiniProfileRolePopup(container);
          if(popup.parentElement) popup.remove();
        }
      };
      document.addEventListener('mousedown', onDoc, true);
      document.addEventListener('keydown', onKey, true);
      container.__rolePopupHandlers = { onDoc, onKey, button: btn };
    });
  });
}

function renderMiniProfileRoles(card){
  if(!card) return;
  card.querySelectorAll('.mini-profile-roles-floating').forEach(container=>{
    let roleNames = [];
    try{
      const raw = container.dataset.roleList || '[]';
      const parsed = JSON.parse(raw);
      if(Array.isArray(parsed)) roleNames = parsed;
    }catch(e){ roleNames = []; }
    let colorMap = {};
    try{
      const rawColors = container.dataset.roleColors || '{}';
      const parsedColors = JSON.parse(rawColors);
      if(parsedColors && typeof parsedColors === 'object') colorMap = parsedColors;
    }catch(e){ colorMap = {}; }
    container.innerHTML = '';
  const maxLines = 2;
  const visibleNodes = [];
  let overflowNeeded = false;
    roleNames.forEach(roleName=>{
      const span = document.createElement('span');
      span.className = 'mini-profile-role';
      span.dataset.roleName = roleName;
      span.textContent = roleName;
      const colorRaw = colorMap ? colorMap[roleName] : '';
      const normalized = normalizeRoleColor(colorRaw);
      if(normalized){
        const textColor = computeRoleTextColor(normalized) || '#ffffff';
        span.style.background = normalized;
        span.style.borderColor = normalized;
        span.style.color = textColor;
      }else{
        span.classList.add('mini-profile-role-default');
      }
      container.appendChild(span);
      if(countMiniProfileRoleLines(container, '.mini-profile-role') > maxLines){
        container.removeChild(span);
        overflowNeeded = true;
      }else{
        visibleNodes.push({ node: span, roleName });
      }
    });
    if(overflowNeeded){
      const btn = document.createElement('button');
      const moreLabel = t('show_all_roles') || 'Show all roles';
      btn.type = 'button';
      btn.className = 'mini-profile-role-more';
      btn.setAttribute('aria-label', moreLabel);
      btn.setAttribute('aria-haspopup', 'true');
      btn.setAttribute('aria-expanded', 'false');
      btn.textContent = '…';
      container.appendChild(btn);
      while(countMiniProfileRoleLines(container, '.mini-profile-role, .mini-profile-role-more') > maxLines && visibleNodes.length){
        const record = visibleNodes.pop();
        if(record && record.node && record.node.parentElement === container){
          container.removeChild(record.node);
          overflowNeeded = true;
        }
      }
      if(countMiniProfileRoleLines(container, '.mini-profile-role, .mini-profile-role-more') > maxLines){
        container.removeChild(btn);
      }
    }
  });
}

function countMiniProfileRoleLines(container, selector){
  if(!container) return 0;
  const tops = new Set();
  container.querySelectorAll(selector).forEach(el=>{
    tops.add(Math.round(el.offsetTop));
  });
  return tops.size;
}

function teardownMiniProfileRolePopup(container){
  if(!container) return;
  const handlers = container.__rolePopupHandlers;
  if(handlers){
    if(handlers.onDoc) document.removeEventListener('mousedown', handlers.onDoc, true);
    if(handlers.onKey) document.removeEventListener('keydown', handlers.onKey, true);
    if(handlers.button && handlers.button.setAttribute) handlers.button.setAttribute('aria-expanded', 'false');
  }
  container.__rolePopupHandlers = null;
}

function cleanupMiniProfileRoleOverflow(card){
  if(!card) return;
  card.querySelectorAll('.mini-profile-roles-floating').forEach(container=>{
    teardownMiniProfileRolePopup(container);
    const popup = container.querySelector('.mini-profile-role-popup');
    if(popup) popup.remove();
  });
}

function miniProfileOnWindowScroll(){
  const card = miniProfileState.card;
  if(card && card.classList && card.classList.contains('visible')){
    if(miniProfileState.hoverCard) return;
    hideMiniProfile(true);
  }
}
window.addEventListener('scroll', miniProfileOnWindowScroll, true);
window.addEventListener('resize', ()=> hideMiniProfile(true));
document.addEventListener('mousedown', (ev)=>{
  const card = miniProfileState.card;
  if(!card || !card.classList.contains('visible')) return;
  if(card.contains(ev.target)) return;
  if(miniProfileState.anchor && miniProfileState.anchor.contains && miniProfileState.anchor.contains(ev.target)) return;
  hideMiniProfile(true);
});

// Autoscroll helpers
function getAutoScroll(){
  if(state.user && state.user.autoscroll !== undefined) return !!state.user.autoscroll;
  return localStorage.getItem('autoscroll') !== 'false'; // default true
}
function setAutoScrollLocal(v){ localStorage.setItem('autoscroll', v ? 'true' : 'false'); if(state.user) state.user.autoscroll = !!v; }
function maybeScroll(el){ try{ if(getAutoScroll() && el) el.scrollTop = el.scrollHeight; }catch(e){} }

// Members panel preference: expanded (true) or hidden (false). Default: true.
function membersPanelPrefKey(){ const uid = (state.user && state.user.uuid) ? state.user.uuid : 'anon'; return `ui:membersPanelExpanded:${uid}`; }
function getMembersPanelPref(){
  try{
    const v = localStorage.getItem(membersPanelPrefKey());
    if(v === null || v === undefined) return true; // default expanded
    return v === 'true';
  }catch(e){ return true; }
}
function setMembersPanelPref(v){
  try{ localStorage.setItem(membersPanelPrefKey(), v ? 'true' : 'false'); }catch(e){}
  try{ if(state.user) state.user.membersPanelExpanded = !!v; }catch(e){}
  // best-effort sync to server (ignore errors)
  try{ api('/settings','POST',{ membersPanelExpanded: !!v }); }catch(e){}
}

function clearAutoLogin(){ try{ localStorage.removeItem('sessionToken'); }catch(e){} }
function logout(){
  try{ leaveVoiceChannel('logout'); }catch(e){}
  try{ hideVoicePopup(); }catch(e){}
  try{ socket && socket.disconnect && socket.disconnect(); }catch(e){}
  setActiveConversationFocus(null, null);
  clearAutoLogin();
  state = { token:null, user:null, messages:[], blogs:[], blogComments:{}, blogPaging:{ listVisibleCount: BLOG_PAGE_SIZE, comments:{} }, selectedBlogId: null, showMembersPanel: true, pendingReply: null, membersSearchQuery: '', adminMembersSearchQuery: '', messagePaging: {}, unread:{}, unreadChannels:{}, pendingScroll:{}, unreadSummary:{ rooms:{} }, _activeConversation: null, dmLastActivity: {} };
  state._users = {};
  state._roomSettingsSynced = {};
  state._roomSettingsSelections = { channels: {}, roles: {} };
  state._typing = {};
  state._roomChannelCache = {};
  applyCustomFontPreference(null);
  closeSpeedDial();
  syncSpeedDialForm({ force: true });
  applyUnreadSummary(null);
  try{ sessionStorage.removeItem('post_login_route'); }catch(e){}
  try{ sessionStorage.removeItem('profile_back'); }catch(e){}
  location.hash = '#login';
  renderRoute();
  refreshFriendInviteIndicator();
}

async function renderRoute(){
  const main = document.getElementById('main');
  try{ closeMessageEditModal(); }catch(e){}
  try{ closeMessageActionModal(); }catch(e){}
  try{ closeFriendActionModal(); }catch(e){}
  closeSpeedDial();
  applySpeedDialTranslations();
  // reset route-scoped classes
  try{ main.classList.remove('myspace-view-scroll'); }catch(e){}
  hideMiniProfile(true);
  const route = (location.hash.replace('#','') || 'rooms');
  const prevRoute = lastRoute;
  lastRoute = route;
  const isChatRoute = (route === 'rooms' || route === 'messages');
  if(!isChatRoute) setActiveConversationFocus(null, null);
  // reset scroll classes before applying route-specific ones
  if(main){ main.classList.remove('myspace-view-scroll','myspace-edit-scroll'); }
  // hide topbar on login/register pages
  const hideTop = (route === 'login' || route === 'register');
  document.getElementById('topbar').classList.toggle('hidden', hideTop);
  const mobileBottomBar = document.getElementById('mobile-bottom-bar');
  if(mobileBottomBar) mobileBottomBar.classList.toggle('hidden', hideTop || !state.user);
  // show language footer only on login/register pages
  const langFooter = document.getElementById('lang-select-footer');
  if(langFooter) langFooter.classList.toggle('hidden', !hideTop);
  // center auth window when on auth pages
  const mainEl = document.getElementById('main');
  if(mainEl) mainEl.classList.toggle('auth-center', hideTop);
  if(main) applyRoomBackground(main, null);

  if(route === 'login') return renderLogin(main);
  if(route === 'register') return renderRegister(main);

  // require auth for main pages
  if(!state.user){
    // if user not authenticated, remember the intended route so we can return after login
    try{ sessionStorage.setItem('post_login_route', '#'+route); }catch(e){}
    // redirect to login
    location.hash = '#login';
    return renderLogin(main);
  }

  if(route==='rooms'){
    if(prevRoute === 'messages' && state.lastRoomBeforeMessages){
      state.activeRoomId = state.lastRoomBeforeMessages;
    }
    return renderRooms(main);
  }
    updateTopUserCenter();
  if(route==='room-settings') return renderRoomSettings(main);
  if(route==='room-new') return renderRoomNew(main);
  if(route==='messages') return renderMessages(main);
  if(route==='dm-settings') return renderDMSettings(main);
  if(route==='blogs') return renderBlogs(main);
  if(route==='blog-new') return renderBlogNew(main);
  if(route==='myspace'){ if(main){ main.classList.remove('myspace-edit-scroll'); main.classList.add('myspace-view-scroll'); } updateMobileBottomBarVisibility(); return renderMySpace(main); }
  if(route==='myspace-edit'){ if(main){ main.classList.remove('myspace-view-scroll'); main.classList.add('myspace-edit-scroll'); } return renderMySpaceEdit(main); }
  if(route==='myspace-edit') return renderMySpaceEdit(main);
  if(route==='friends') return renderFriends(main);
  if(route.startsWith('user-')){ const uid = route.slice('user-'.length); updateMobileBottomBarVisibility(); return renderUserProfile(main, decodeURIComponent(uid)); }
  if(route==='settings') return renderSettings(main);
  renderRooms(main);
  // after rendering default fallback, update top menu active highlighting
  updateTopMenuActive();
  updateMobileBottomBarVisibility();
}

// highlight current route in top menu
function updateTopMenuActive(){
  try{
    const current = (location.hash || '').replace('#','') || 'rooms';
    getRouteButtons().forEach(btn=>{
      const route = (btn.dataset.route || '').replace('#','');
      if(route === current) btn.classList.add('active'); else btn.classList.remove('active');
    });
  }catch(e){}
}

function connectSocket(token){
  try{
    if(window.io){
      const query = Object.assign({ token }, getClientTimezoneQueryParams());
      socket = io({ query });
  socket.on('connect', ()=>{ console.log('socket connected', socket.id); });
  socket.on('connect', async ()=>{ 
    // Join the active room
    if(state.activeRoomId){ 
      try{ socket.emit('join', state.activeRoomId); }catch(e){} 
    }
    
    // Join all rooms the user is a member of to receive notifications
    try{
  const roomsRes = await api('/rooms', 'GET');
  const allRooms = roomsRes.rooms || [];
  updateRoomChannelCacheFromRooms(allRooms);
      for(const room of allRooms){
        if(room.id){
          if(room.id !== state.activeRoomId){
            try{ socket.emit('join', room.id); }catch(e){}
          }
          // Fetch settings for all rooms to ensure notifications work
          if(!state._roomSettingsSynced[room.id]){
            try{ await fetchRoomSettingsFromServer(room.id); }catch(e){}
          }
        }
      }
      
      // Also join all DM rooms
      const friendsRes = await api('/friends', 'GET');
      const dmContacts = getDmConversationUuids(friendsRes.friends || []);
      for(const friendUuid of dmContacts){
        if(friendUuid && state.user?.uuid){
          const dmRoomId = dmKey(state.user.uuid, friendUuid);
          if(dmRoomId){
            if(dmRoomId !== state.activeRoomId){
              try{ socket.emit('join', dmRoomId); }catch(e){}
            }
            // Fetch settings for all DM rooms to ensure notifications work
            if(!state._roomSettingsSynced[dmRoomId]){
              try{ await fetchRoomSettingsFromServer(dmRoomId); }catch(e){}
            }
          }
        }
      }
    }catch(e){
      console.warn('Failed to join all rooms on connect:', e);
    }
    reemitActiveConversationFocus();
  });
  socket.on('history', (history)=>{
    state.messagePaging = {};
    state.messages = normalizeMessages(history || []);
    rebuildDmLastActivity();
    scheduleRecentMessagesCachePersist();
    renderRoute();
  });
        socket.on('unread:summary', (payload)=>{
          try{ applyUnreadSummary(payload); }catch(e){ console.warn('failed to apply unread summary', e); }
        });
        bindMobileNotificationHandlers();
        // update user profile info (lastCountry/lastTimezone) pushed from server on socket connect
        socket.on('profile:update', (data) => {
          try{
            if(!state.user) return;
            if(data && typeof data === 'object'){
              if(typeof data.lastCountry !== 'undefined') state.user.lastCountry = data.lastCountry;
              if(typeof data.lastTimezone !== 'undefined') state.user.lastTimezone = data.lastTimezone;
              updateTopUserCenter();
              try{ initLiveTzUpdater(); }catch(e){}
            }
          }catch(e){}
        });
        socket.on('profile:refresh', (payload={})=>{
          const targetUuid = payload.uuid;
          if(!targetUuid) return;
          refreshUserProfileData(targetUuid).then((updatedUser)=>{
            if(!updatedUser) return;
            let shouldRerender = false;
            const currentRoute = (location.hash || '').replace('#','');
            if(state.user && state.user.uuid === targetUuid && currentRoute === 'myspace') shouldRerender = true;
            if(currentRoute.startsWith('user-')){
              const routeUuid = decodeURIComponent(currentRoute.slice('user-'.length));
              if(routeUuid === targetUuid) shouldRerender = true;
            }
            if(shouldRerender){ try{ renderRoute(); }catch(e){} }
          });
        });
      // presence updates from server: list of { uuid, color, lastActivity, dnd }
      socket.on('presence:update', (list)=>{
        try{
          state._presence = {};
          (list||[]).forEach(p=>{ state._presence[p.uuid] = p; });
          updatePresenceIndicators();
        }catch(e){ /* ignore presence errors */ }
      });
      socket.on('reaction:update', (payload)=>{
        try{ applyReactionUpdateLocal(payload); }catch(err){ console.warn('failed to apply reaction update', err); }
      });
      socket.on('message', async (msg) => {
        const routeName = (location.hash || '').replace('#','') || 'rooms';
        const isRoomsRoute = routeName === 'rooms';
        const isMessagesRoute = routeName === 'messages';
        const sameRoom = (msg.roomId === state.activeRoomId);
        const sameChannel = sameRoom && (
          (isRoomsRoute && msg.channel === state.activeChannel) ||
          (isMessagesRoute && msg.channel === 'dm')
        );
    const chatSelector = isMessagesRoute ? '#dm-chat' : '#chat';
    const chatElBefore = sameChannel ? document.querySelector(chatSelector) : null;
    const wasNear = chatElBefore ? isNearBottom(chatElBefore) : true;
    const normalizedMsg = normalizeMessage(msg);
    if(normalizedMsg){
      insertMessagesToState([normalizedMsg]);
      scheduleRecentMessagesCachePersist();
    }
  const appliedMsg = normalizedMsg || msg;
  msg = appliedMsg;

        let didFullRender = false;
        const ensureFullRender = ()=>{
          if(!didFullRender){ renderRoute(); didFullRender = true; }
        };

        if(sameChannel){
          const appended = await appendMessageToActiveChat(appliedMsg, { wasNearBottom: wasNear });
          if(!appended){ ensureFullRender(); }
        }
        // For different room or channel, don't re-render - just update badges below

        handleDmRecencyAfterMessage(appliedMsg);

        try{
          if(sameChannel){
            if(getAutoScroll() && wasNear){
              clearPendingScroll(msg.roomId);
            }else{
              incrementPendingScroll(msg.roomId);
            }
          }
        }catch(e){ console.warn('active channel unread indicator failed', e); }
      });
      socket.on('message:update', (msg)=>{
        try{
          const result = applyMessageUpdateLocal(msg);
          scheduleRecentMessagesCachePersist();
          if(result && typeof result.then === 'function'){
            result.catch(err=>console.warn('apply message update failed', err));
          }
        }catch(e){ console.warn('apply message update failed', e); }
      });
      bindTypingTelemetry();
    }
  }catch(e){ console.warn('socket connect failed', e); }
}
function isUuidOnline(uuid){
  if(!uuid) return false;
  const entry = state._presence ? state._presence[uuid] : null;
  return presenceEntryIsOnline(entry);
}

function updateMembersPanelGrouping(){
  const onlineContainer = document.getElementById('members-online-list');
  const offlineContainer = document.getElementById('members-offline-list');
  if(!onlineContainer || !offlineContainer) return;
  const queryRaw = state.membersSearchQuery || '';
  const query = queryRaw.trim().toLowerCase();
  const queryActive = query.length > 0;
  const elements = Array.from(document.querySelectorAll('#members-side .friend[data-uuid]'));
  let onlineCount = 0;
  let offlineCount = 0;
  elements.forEach(el=>{
    const uuid = el.dataset.uuid || '';
    if(!uuid) return;
    const displayName = (el.dataset.displayName || '').toLowerCase();
    const matches = !queryActive || uuid.toLowerCase().includes(query) || displayName.includes(query);
    el.dataset.memberHidden = matches ? '0' : '1';
    el.style.display = matches ? '' : 'none';
    const isOnline = isUuidOnline(uuid);
    const targetContainer = isOnline ? onlineContainer : offlineContainer;
    targetContainer.appendChild(el);
    if(matches){
      if(isOnline) onlineCount++;
      else offlineCount++;
    }
  });
  const onlineLabel = document.getElementById('members-online-label');
  const offlineLabel = document.getElementById('members-offline-label');
  if(onlineLabel) onlineLabel.textContent = `Online : ${onlineCount}`;
  if(offlineLabel) offlineLabel.textContent = `Offline : ${offlineCount}`;
  const placeholders = Array.from(offlineContainer.querySelectorAll('.members-group-empty'));
  const totalVisible = onlineCount + offlineCount;
  const emptyTextDefault = t('room_members_empty') || 'No members yet';
  const emptyTextSearch = t('members_search_empty') || 'No members match your search';
  placeholders.forEach(ph=>{
    if(totalVisible === 0){
      ph.style.display = '';
      ph.textContent = queryActive ? emptyTextSearch : emptyTextDefault;
    }else{
      ph.style.display = 'none';
      ph.textContent = emptyTextDefault;
    }
  });
}

function isNearBottom(el, threshold=150){
  if(!el) return true;
  const distance = el.scrollHeight - (el.scrollTop + el.clientHeight);
  return distance <= threshold;
}

// Simple square cropper modal: allows dragging and zoom, returns resized dataURL via callback
function openImageCropper(file, opts, cb){
  // opts: { size: 128 }
  const size = (opts && opts.size) || 128;
  const overlay = document.createElement('div');
  overlay.style.position='fixed'; overlay.style.left=0; overlay.style.top=0; overlay.style.right=0; overlay.style.bottom=0;
  overlay.style.background='rgba(0,0,0,0.6)'; overlay.style.display='flex'; overlay.style.alignItems='center'; overlay.style.justifyContent='center'; overlay.style.zIndex=9999;
  const box = document.createElement('div'); box.style.background='#fff'; box.style.padding='12px'; box.style.borderRadius='0'; box.style.maxWidth='90%'; box.style.maxHeight='90%'; box.style.display='flex'; box.style.flexDirection='column'; box.style.alignItems='center';
  const canvas = document.createElement('canvas'); const previewSize = Math.min(512, Math.max(256, size*4)); canvas.width = previewSize; canvas.height = previewSize; canvas.style.background='#eee'; canvas.style.cursor='grab'; canvas.style.touchAction='none';
  box.appendChild(canvas);
  const controls = document.createElement('div'); controls.style.marginTop='8px'; controls.style.display='flex'; controls.style.gap='8px';
  const zoomLabel = document.createElement('label'); zoomLabel.textContent = t('zoom_label') || 'Zoom:'; const zoomInput = document.createElement('input'); zoomInput.type='range'; zoomInput.min=0.2; zoomInput.max=4; zoomInput.step=0.01; zoomInput.value=1;
  const btnApply = document.createElement('button'); btnApply.className='btn'; btnApply.textContent = t('crop_and_upload') || 'Crop & Upload';
  const btnCancel = document.createElement('button'); btnCancel.className='btn'; btnCancel.textContent = t('cancel') || 'Cancel';
  const btnUploadDefault = document.createElement('button'); btnUploadDefault.className='btn'; btnUploadDefault.textContent = t('upload_default') || 'Upload default';
  controls.appendChild(zoomLabel); controls.appendChild(zoomInput); controls.appendChild(btnApply); controls.appendChild(btnCancel);

  // place the default-upload button before apply
  controls.insertBefore(btnUploadDefault, btnApply);
  box.appendChild(controls); overlay.appendChild(box); document.body.appendChild(overlay);

  const ctx = canvas.getContext('2d');
  const img = new Image();
  const reader = new FileReader();
  reader.onload = (e)=>{ img.src = e.target.result; };
  reader.readAsDataURL(file);

  const cropMargin = Math.round(previewSize * 0.12);
  const cropRect = {
    x: cropMargin,
    y: cropMargin,
    size: previewSize - (cropMargin * 2)
  };
  let baseScale = 1;
  let zoom = 1;
  let imgX = 0;
  let imgY = 0;
  let dragging = false;
  let activePointerId = null;
  let last = { x: 0, y: 0 };

  function getScale(){
    return baseScale * zoom;
  }

  function clampImagePosition(){
    if(!img.width) return;
    const scaledWidth = img.width * getScale();
    const scaledHeight = img.height * getScale();
    const minX = cropRect.x + cropRect.size - scaledWidth;
    const minY = cropRect.y + cropRect.size - scaledHeight;
    const maxX = cropRect.x;
    const maxY = cropRect.y;
    imgX = Math.min(maxX, Math.max(minX, imgX));
    imgY = Math.min(maxY, Math.max(minY, imgY));
  }

  function centerImage(){
    const scaledWidth = img.width * getScale();
    const scaledHeight = img.height * getScale();
    imgX = cropRect.x + ((cropRect.size - scaledWidth) / 2);
    imgY = cropRect.y + ((cropRect.size - scaledHeight) / 2);
    clampImagePosition();
  }

  zoomInput.addEventListener('input', ()=>{
    const previousScale = getScale();
    zoom = parseFloat(zoomInput.value);
    const cropCenterX = cropRect.x + (cropRect.size / 2);
    const cropCenterY = cropRect.y + (cropRect.size / 2);
    const anchorX = (cropCenterX - imgX) / previousScale;
    const anchorY = (cropCenterY - imgY) / previousScale;
    const nextScale = getScale();
    imgX = cropCenterX - (anchorX * nextScale);
    imgY = cropCenterY - (anchorY * nextScale);
    clampImagePosition();
    draw();
  });

  canvas.addEventListener('pointerdown', (ev)=>{
    if(activePointerId !== null) return;
    dragging = true;
    activePointerId = ev.pointerId;
    last = { x: ev.clientX, y: ev.clientY };
    canvas.style.cursor = 'grabbing';
    try{ canvas.setPointerCapture(ev.pointerId); }catch(e){}
  });
  canvas.addEventListener('pointermove', (ev)=>{
    if(!dragging || ev.pointerId !== activePointerId) return;
    const dx = ev.clientX - last.x;
    const dy = ev.clientY - last.y;
    imgX += dx;
    imgY += dy;
    last = { x: ev.clientX, y: ev.clientY };
    clampImagePosition();
    draw();
  });
  const stopDragging = (ev)=>{
    if(ev && activePointerId !== null && ev.pointerId !== activePointerId) return;
    dragging = false;
    if(ev && activePointerId !== null){
      try{ canvas.releasePointerCapture(activePointerId); }catch(e){}
    }
    activePointerId = null;
    canvas.style.cursor = 'grab';
  };
  canvas.addEventListener('pointerup', stopDragging);
  canvas.addEventListener('pointercancel', stopDragging);
  canvas.addEventListener('wheel', (ev)=>{
    ev.preventDefault();
    const previousScale = getScale();
    const delta = ev.deltaY > 0 ? -0.05 : 0.05;
    zoom = Math.max(parseFloat(zoomInput.min || '1'), Math.min(4, zoom + delta));
    zoomInput.value = String(zoom);
    const cropCenterX = cropRect.x + (cropRect.size / 2);
    const cropCenterY = cropRect.y + (cropRect.size / 2);
    const anchorX = (cropCenterX - imgX) / previousScale;
    const anchorY = (cropCenterY - imgY) / previousScale;
    const nextScale = getScale();
    imgX = cropCenterX - (anchorX * nextScale);
    imgY = cropCenterY - (anchorY * nextScale);
    clampImagePosition();
    draw();
  }, { passive:false });

  img.onload = ()=>{ // center image
    baseScale = Math.max(cropRect.size / img.width, cropRect.size / img.height) || 1;
    zoom = 1;
    zoomInput.min = '1';
    zoomInput.max = '4';
    zoomInput.value = '1';
    centerImage();
    draw();
  };

  function draw(){
    ctx.clearRect(0,0,canvas.width,canvas.height);
    if(!img.width) return;
    const scaledWidth = img.width * getScale();
    const scaledHeight = img.height * getScale();
    ctx.drawImage(img, imgX, imgY, scaledWidth, scaledHeight);
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.48)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.clearRect(cropRect.x, cropRect.y, cropRect.size, cropRect.size);
    ctx.drawImage(img, imgX, imgY, scaledWidth, scaledHeight);
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,255,255,0.96)';
    ctx.lineWidth = 3;
    ctx.strokeRect(cropRect.x, cropRect.y, cropRect.size, cropRect.size);
    ctx.beginPath();
    ctx.moveTo(cropRect.x + (cropRect.size / 3), cropRect.y);
    ctx.lineTo(cropRect.x + (cropRect.size / 3), cropRect.y + cropRect.size);
    ctx.moveTo(cropRect.x + ((cropRect.size / 3) * 2), cropRect.y);
    ctx.lineTo(cropRect.x + ((cropRect.size / 3) * 2), cropRect.y + cropRect.size);
    ctx.moveTo(cropRect.x, cropRect.y + (cropRect.size / 3));
    ctx.lineTo(cropRect.x + cropRect.size, cropRect.y + (cropRect.size / 3));
    ctx.moveTo(cropRect.x, cropRect.y + ((cropRect.size / 3) * 2));
    ctx.lineTo(cropRect.x + cropRect.size, cropRect.y + ((cropRect.size / 3) * 2));
    ctx.strokeStyle = 'rgba(255,255,255,0.24)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  btnCancel.addEventListener('click', ()=>{ overlay.remove(); });
  btnUploadDefault.addEventListener('click', ()=>{
    // Upload default as a centered cover (crop overflow) so there are no white bars
    try{
      const outCanvas = document.createElement('canvas'); outCanvas.width = size; outCanvas.height = size; const outCtx = outCanvas.getContext('2d');
      outCtx.fillStyle='#fff'; outCtx.fillRect(0,0,size,size);
      // compute scale to cover the square (may crop excess)
      const scaleOut = Math.max(size / img.width, size / img.height);
      const drawW = img.width * scaleOut; const drawH = img.height * scaleOut;
      const dx = (size - drawW) / 2; const dy = (size - drawH) / 2;
      outCtx.drawImage(img, 0, 0, img.width, img.height, dx, dy, drawW, drawH);
      const dataUrl = outCanvas.toDataURL('image/jpeg', 0.9);
      overlay.remove();
      cb(null, dataUrl);
    }catch(e){ overlay.remove(); cb(e); }
  });
  btnApply.addEventListener('click', ()=>{
    try{
      const outCanvas = document.createElement('canvas'); outCanvas.width = size; outCanvas.height = size; const outCtx = outCanvas.getContext('2d');
      outCtx.fillStyle='#fff'; outCtx.fillRect(0,0,size,size);
      const scale = getScale();
      const sx = (cropRect.x - imgX) / scale;
      const sy = (cropRect.y - imgY) / scale;
      const sSize = cropRect.size / scale;
      outCtx.drawImage(img, sx, sy, sSize, sSize, 0, 0, size, size);
      const dataUrl = outCanvas.toDataURL('image/jpeg', 0.9);
      overlay.remove();
      cb(null, dataUrl);
    }catch(e){ overlay.remove(); cb(e); }
  });
}

// per-room settings stored in localStorage per-user under key `room:settings:{userUuid}:{roomId}`
function roomSettingsKey(roomId){
  const uid = (state.user && state.user.uuid) ? state.user.uuid : 'anon';
  return `room:settings:${uid}:${roomId}`;
}
function isDMRoomId(roomId){
  if(!roomId || typeof roomId !== 'string') return false;
  if(!state.user || !state.user.uuid) return false;
  const parts = roomId.split(':');
  if(parts.length !== 2) return false;
  if(!parts.includes(state.user.uuid)) return false;
  try{ return roomId === dmKey(parts[0], parts[1]); }catch(e){ return false; }
}
async function renderRoomSettings(el){
  if(!state.user) return el.innerHTML = `<p>${escapeHtml(t('please_login') || 'Please login')}</p>`;
  const roomId = state.activeRoomId;
  if(!roomId) return el.innerHTML = `<div class="window"><p>${escapeHtml(t('no_room_selected') || 'No room selected.')}</p></div>`;
  // try to find room display name and object from server
  let roomName = roomId;
  let roomObj = null;
  let rooms = [];
  try{
    const res = await api('/rooms','GET');
    rooms = res.rooms||[];
    updateRoomChannelCacheFromRooms(rooms);
  updateRoomRoleCacheFromRooms(rooms);
    roomObj = rooms.find(rr=>rr.id===roomId) || null;
    if(roomObj) roomName = roomObj.name||roomName;
  }catch(e){}
  const isAdmin = !!(roomObj && roomObj.admins && roomObj.admins.includes(state.user.uuid));
  const bannerSrc = roomObj?.banner || '/import/defaultRoomBanner.jpg';
  const iconSrc = roomObj?.icon || '/import/defaultProfile.jpg';
  const channelRecords = roomObj ? updateSingleRoomChannelCache(roomObj).slice() : getRoomChannels(roomId);
  const members = Array.isArray(roomObj?.members) ? roomObj.members.slice() : [];
  const roles = Array.isArray(roomObj?.roles) ? roomObj.roles.slice() : [];
  let roleColors = (roomObj && roomObj.roleColors && typeof roomObj.roleColors === 'object') ? Object.assign({}, roomObj.roleColors) : {};
  const assignmentsRaw = (roomObj && roomObj.roleAssignments && typeof roomObj.roleAssignments === 'object') ? roomObj.roleAssignments : {};
  const roleAssignments = {};
  Object.entries(assignmentsRaw).forEach(([memberId, value])=>{
    if(!Array.isArray(value)) return;
    const filtered = value.filter(roleName=> roles.includes(roleName));
    if(filtered.length) roleAssignments[memberId] = filtered;
  });
  Object.keys(roleColors).forEach(roleName=>{ if(!roles.includes(roleName)) delete roleColors[roleName]; });
  const selectionState = state._roomSettingsSelections || (state._roomSettingsSelections = { channels: {}, roles: {} });
  if(!selectionState.channels) selectionState.channels = {};
  if(!selectionState.roles) selectionState.roles = {};
  let selectedChannelId = selectionState.channels[roomId] || '';
  if(selectedChannelId){
    selectedChannelId = resolveChannelId(roomId, selectedChannelId) || '';
  }
  if(!selectedChannelId && channelRecords.length){
    selectedChannelId = channelRecords[0].id;
  }
  if(selectedChannelId) selectionState.channels[roomId] = selectedChannelId;
  else delete selectionState.channels[roomId];
  let selectedRole = selectionState.roles[roomId] || '';
  if(selectedRole && !roles.includes(selectedRole)) selectedRole = '';
  if(!selectedRole && roles.length) selectedRole = roles[0];
  if(selectedRole) selectionState.roles[roomId] = selectedRole;
  else delete selectionState.roles[roomId];
  const memberEntries = members.length ? await Promise.all(members.map(async memberId=>{
    try{
      const user = await getUser(memberId);
      return [memberId, user || { uuid: memberId, name: memberId, profile: {} }];
    }catch(e){
      return [memberId, { uuid: memberId, name: memberId, profile: {} }];
    }
  })) : [];
  const memberDetailMap = new Map(memberEntries);
  const roomAttr = escapeHtmlAttr(roomId);
  const channelItemsHtml = channelRecords.length ? channelRecords.map(record=>{
    const channelId = record.id;
    const channelName = record.name;
    const recordType = record.type === 'voice' ? 'voice' : 'text';
    const icon = recordType === 'voice' ? '🔊' : '#';
    const activeClass = (selectedChannelId && selectedChannelId === channelId) ? ' is-active' : '';
    const typeClass = recordType === 'voice' ? ' voice-channel' : '';
    return `<li class="room-channel-item${activeClass}${typeClass}" data-type="${recordType}" data-channel="${escapeHtmlAttr(channelId)}"><button type="button" class="room-channel-select" data-type="${recordType}" data-channel="${escapeHtmlAttr(channelId)}">${icon} ${escapeHtml(channelName)}</button></li>`;
  }).join('') : `<li class="room-channel-empty">${escapeHtml(t('room_channels_empty') || 'No channels yet')}</li>`;
  const roleItemsHtml = roles.length ? roles.map(role=>{
    const safeRole = escapeHtml(role);
    const roleAttr = escapeHtmlAttr(role);
    const activeClass = (selectedRole && selectedRole === role) ? ' is-active' : '';
    return `<li class="room-role-item${activeClass}" data-role="${roleAttr}"><button type="button" class="room-role-select" data-role="${roleAttr}">${safeRole}</button></li>`;
  }).join('') : `<li class="room-role-empty">${escapeHtml(t('room_roles_empty') || 'No roles yet')}</li>`;
  const memberRowsHtml = members.length ? members.map(memberId=>{
    const assigned = roleAssignments[memberId] || [];
    const memberAttr = escapeHtmlAttr(memberId);
    const isSelf = state.user && state.user.uuid === memberId;
  const user = memberDetailMap.get(memberId) || { uuid: memberId, name: memberId, profile: {} };
  const rawDisplayName = user?.name || memberId;
  const displayName = rawDisplayName;
  const photoSrc = user?.profile?.photo || '/import/defaultProfile.jpg';
  const safeDisplayName = escapeHtml(isSelf ? `${displayName} (${t('you_label') || 'you'})` : displayName);
  const displayAttr = escapeHtmlAttr(rawDisplayName);
    const safeUuid = escapeHtml(memberId);
    const chipHtml = assigned.length ? assigned.map(roleName=>{
      const safeRole = escapeHtml(roleName);
      const roleAttr = escapeHtmlAttr(roleName);
      const removeTitle = escapeHtmlAttr(t('remove_role') || 'Remove role');
      const style = buildRoleStyleAttr(roleColors[roleName]);
      const styleAttr = style ? ` style="${escapeHtmlAttr(style)}"` : '';
      return `<button type="button" class="member-role-chip" data-member="${memberAttr}" data-role="${roleAttr}" title="${removeTitle}"${styleAttr}>${safeRole}<span class="member-role-chip-x">×</span></button>`;
    }).join('') : `<span class="member-role-chip is-placeholder">${escapeHtml(t('no_roles_assigned') || 'No roles yet')}</span>`;
    const availableRoles = roles.filter(roleName=> !assigned.includes(roleName));
    const optionsHtml = availableRoles.map(roleName=> `<option value="${escapeHtmlAttr(roleName)}">${escapeHtml(roleName)}</option>`).join('');
    const selectDisabled = availableRoles.length ? '' : ' disabled';
    const addDisabled = availableRoles.length ? '' : ' disabled';
    const selectLabel = escapeHtmlAttr(t('select_role') || 'Select a role');
    const addLabel = escapeHtml(t('add_role') || 'Add role');
    const kickLabel = escapeHtml(t('kick_user') || 'Kick user');
    return `
  <div class="room-member-row" data-member="${memberAttr}" data-display-name="${displayAttr}">
        <div class="room-member-avatar-wrap"><img src="${escapeHtmlAttr(photoSrc)}" alt="${escapeHtmlAttr(displayName)}" class="room-member-avatar" data-uuid="${memberAttr}" data-room-id="${roomAttr}"/></div>
        <div class="room-member-main">
          <div class="room-member-name-line">
            <div class="room-member-name-block">
              <strong class="room-member-name" data-uuid="${memberAttr}" data-room-id="${roomAttr}">${safeDisplayName}</strong>
              <span class="room-member-sub">${safeUuid}</span>
            </div>
            <button class="btn btn-danger member-kick" data-member="${memberAttr}">${kickLabel}</button>
          </div>
          <div class="room-member-roles">${chipHtml}</div>
          <div class="room-member-role-controls">
            <select class="member-role-select amethyst-input" data-member="${memberAttr}" aria-label="${selectLabel}"${selectDisabled}>
              <option value="">${escapeHtml(t('select_role') || 'Select a role')}</option>
              ${optionsHtml}
            </select>
            <button class="btn member-role-add" data-member="${memberAttr}"${addDisabled}>${addLabel}</button>
          </div>
        </div>
      </div>
    `;
  }).join('') : `<div class="room-member-empty">${escapeHtml(t('room_members_empty') || 'No members yet')}</div>`;
  const adminSearchPlaceholder = escapeHtmlAttr(t('members_search_placeholder') || 'Search members');
  const adminSearchEmpty = escapeHtml(t('members_search_empty') || 'No members match your search');
  const adminSearchValue = escapeHtmlAttr(state.adminMembersSearchQuery || '');
  const adminSearchDisabled = members.length ? '' : ' disabled';
  const adminPanels = !isAdmin ? '' : `
      <div id="panel-room-admin" class="window room-admin-panel">
        <h3 style="margin:0 0 8px 0">${t('room_admin')}</h3>
        <div style="margin-top:6px;display:flex;align-items:center;gap:8px">
          <label style="width:120px">${t('room_name')}</label>
          <input id="admin-room-name" class="amethyst-input" style="flex:1" value="${escapeHtml(roomName)}" />
        </div>
        <div style="margin-top:8px;display:flex;align-items:center">
          <label style="width:120px">${t('banner_image')}</label>
          <img id="admin-room-banner" src="${bannerSrc}" style="height:64px;flex:1;object-fit:cover;border:1px solid #ccc;margin-right:8px"/>
          <input id="admin-banner-input" type="file" accept="image/*" style="display:none"/>
          <button id="admin-banner-btn" class="btn">${t('change_banner')||'Change banner'}</button>
        </div>
        <div style="margin-top:8px;display:flex;align-items:center">
          <label style="width:120px">${t('icon')}</label>
          <img id="admin-room-icon" src="${iconSrc}" style="width:48px;height:48px;object-fit:cover;border:1px solid #ccc;margin-right:8px"/>
          <input id="admin-icon-input" type="file" accept="image/*" style="display:none"/>
          <button id="admin-icon-btn" class="btn">${t('change_icon')}</button>
        </div>
        <div style="margin-top:8px;display:flex;align-items:center">
          <label style="width:120px">${t('room_background')}</label>
          <img id="admin-room-background" src="${roomObj?.background||'/import/defaultRoomBanner.jpg'}" style="height:64px;flex:1;object-fit:cover;border:1px solid #ccc;margin-right:8px"/>
          <input id="admin-background-input" type="file" accept="image/*" style="display:none"/>
          <button id="admin-background-btn" class="btn">${t('change_background')}</button>
          <button id="admin-background-clear" class="btn">${t('clear_background')}</button>
        </div>
        <div style="margin-top:12px;display:flex;align-items:center;gap:8px">
          <div class="room-member-invite" style="flex:1;display:flex;align-items:center;gap:8px">
            <label for="admin-invite-uuid" style="min-width:70px">${t('invite_label') || 'Invite'}</label>
            <input id="admin-invite-uuid" class="amethyst-input" placeholder="${escapeHtml(t('invite_label_placeholder') || 'User UUID')}" />
            <button id="admin-invite-send" class="btn">${t('send_invite')}</button>
          </div>
        </div>
        <div style="margin-top:12px;display:flex;align-items:center;gap:8px">
          <button id="admin-save" class="btn btn-save">${t('save')}</button>
          <button id="admin-delete" class="btn" style="margin-left:auto;background:#c33;color:#fff;border-color:#900">${t('delete_room')}</button>
        </div>
      </div>
        <div id="panel-room-channels" class="window room-admin-panel room-admin-split">
        <h3 style="margin:0 0 8px 0">${t('channels_label') || 'Channels'}</h3>
          <div class="room-admin-split-columns">
            <div class="room-admin-primary">
              <div class="room-channel-add">
                <input id="admin-channel-input" class="amethyst-input" placeholder="${escapeHtml(t('add_channel_placeholder') || 'New channel name')}"/>
                <button id="admin-channel-add" class="btn">${escapeHtml(t('add') || 'Add')}</button>
                <button id="admin-channel-add-voice" class="btn btn-muted">${escapeHtml(t('voice_channel_button') || 'Voice')}</button>
              </div>
              <ul id="admin-channel-list" class="room-channel-list">${channelItemsHtml}</ul>
            </div>
            <div id="admin-channel-detail" class="room-admin-detail"></div>
          </div>
      </div>
        <div id="panel-room-roles" class="window room-admin-panel room-admin-split">
        <h3 style="margin:0 0 8px 0">${t('roles_label') || 'Roles'}</h3>
          <div class="room-admin-split-columns">
            <div class="room-admin-primary">
              <div class="room-role-create">
                <input id="admin-role-input" class="amethyst-input" placeholder="${escapeHtml(t('create_role_placeholder') || 'New role name')}"/>
                <button id="admin-role-create" class="btn">${escapeHtml(t('create_role') || 'Create role')}</button>
              </div>
              <ul id="admin-role-list" class="room-role-list">${roleItemsHtml}</ul>
            </div>
            <div id="admin-role-detail" class="room-admin-detail"></div>
          </div>
      </div>
      <div id="panel-room-members" class="window room-admin-panel">
        <h3 style="margin:0 0 8px 0">${t('members_label') || 'Members'}</h3>
        <div class="members-search-row">
          <input id="admin-member-search" class="amethyst-input" placeholder="${adminSearchPlaceholder}" value="${adminSearchValue}"${adminSearchDisabled} />
        </div>
        <div id="admin-member-list" class="room-member-list">
          ${memberRowsHtml}
        </div>
        <div id="admin-member-empty" class="room-member-empty" style="display:none">${adminSearchEmpty}</div>
      </div>
  `;
  // sync latest per-room settings from server before rendering checkboxes
  try{ await fetchRoomSettingsFromServer(roomId); }catch(e){}
  const settings = getRoomSettings(roomId) || { notifySound: true, notifyBrowser: true };
  const roomSettingsHeader = `${t('room_settings')} — ${roomName}`;
  const generalPanel = `
    <div id="panel-room-general" class="window room-settings-panel">
      <h3>${escapeHtml(t('notifications')||'Notifications')}</h3>
      <div style="margin-top:8px">${renderToggleButton('room-notify', t('play_sound_room')||'Play notification sound for this room', !!settings.notifySound)}</div>
      <div style="margin-top:4px">${renderToggleButton('room-notify-browser', t('banner_notifications_room')||'Banner notifications for this room', (settings.notifyBrowser!==false))}</div>
  <div style="margin-top:8px"><button id="play-sample" class="btn">${t('play_sample')}</button> <button id="save-room-settings" class="btn btn-save">${t('save') || 'Save'}</button></div>
    </div>
  `;
  const themePreviewSrc = settings.customBackground || roomObj?.background || '/import/defaultRoomBanner.jpg';
  const themePanel = `
    <div id="panel-room-theme" class="window room-settings-panel">
      <h3>${t('theme_personal') || 'Theme (personal)'}</h3>
      <div style="margin-top:8px;display:flex;align-items:center;gap:8px">
        <img id="room-theme-preview" src="${themePreviewSrc}" style="height:64px;flex:1;object-fit:cover;border:1px solid #ccc;margin-right:8px"/>
        <input id="room-theme-input" type="file" accept="image/*" style="display:none"/>
        <button id="room-theme-btn" class="btn">${t('change_background')}</button>
        <button id="room-theme-clear" class="btn">${t('clear_background')}</button>
      </div>
  <div style="margin-top:8px">${renderToggleButton('room-theme-enable', t('enable_room_background')||'Enable room background', settings.disableBackgrounds!==true)}</div>
    </div>
  `;
  const navItems = [];
  navItems.push({ id: 'panel-room-general', label: t('notifications') || 'Notifications' });
  navItems.push({ id: 'panel-room-theme', label: t('theme_personal') || 'Theme (personal)' });
  if(isAdmin){
    navItems.push({ id: 'panel-room-admin', label: t('room_admin') });
    navItems.push({ id: 'panel-room-channels', label: t('channels_label') || 'Channels' });
    navItems.push({ id: 'panel-room-roles', label: t('roles_label') || 'Roles' });
    navItems.push({ id: 'panel-room-members', label: t('members_label') || 'Members' });
  }
  const navButtons = navItems.map(item=>`<button class="btn room-settings-nav-btn" data-target="${item.id}">${escapeHtml(item.label)}</button>`).join('');
  const activeRoomSettingsTarget = navItems.some(item=> item.id === mobileUiState.roomSettingsTarget) ? mobileUiState.roomSettingsTarget : navItems[0].id;
  mobileUiState.roomSettingsTarget = activeRoomSettingsTarget;
  el.innerHTML = `
    <div class="room-settings-layout mobile-settings-layout" data-mobile-panel="room-settings" data-mobile-view="${mobileUiState.roomSettingsView}">
      <div class="mobile-panel-track">
        <div class="mobile-panel-pane mobile-settings-list-pane">
          <div class="room-settings-nav">
            <div class="room-settings-nav-header">
              <span>${escapeHtml(roomSettingsHeader)}</span>
              <div><button id="back-to-room" class="btn">${t('back')}</button></div>
            </div>
            <div class="room-settings-nav-list">
              ${navButtons}
            </div>
          </div>
        </div>
        <div class="mobile-panel-pane mobile-settings-detail-pane">
          <div class="room-settings-content">
            <div class="mobile-settings-header">
              <div class="mobile-settings-header-left">
                <button id="mobile-room-settings-back" class="btn mobile-nav-btn" type="button" aria-label="Back">&lt;</button>
                <span id="mobile-room-settings-panel-title" class="settings-panel-title"></span>
              </div>
            </div>
            <div class="mobile-settings-panel-host mobile-room-settings-panel-host">
              ${generalPanel}
              ${themePanel}
              ${adminPanels || ''}
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
  initializeToggleButtons(el);
  setMobileRoomSettingsView(mobileUiState.roomSettingsView, activeRoomSettingsTarget);
  qs('#play-sample').addEventListener('click', async ()=>{
    try{
      // play sample sound immediately
      try{ await playNotificationSound().catch(()=>{}); }catch(e){}
      // show browser notification if available
      if(typeof Notification !== 'undefined'){
        try{
          if(Notification.permission === 'granted'){
            new Notification(t('play_sample') || 'Test notification', { body: t('notification_test_body') || 'This is a test notification', icon: (typeof iconSrc !== 'undefined' ? iconSrc : '/import/defaultRoomBanner.jpg') });
          }else if(Notification.permission !== 'denied'){
            const perm = await Notification.requestPermission();
            if(perm === 'granted'){
              new Notification(t('play_sample') || 'Test notification', { body: t('notification_test_body') || 'This is a test notification', icon: (typeof iconSrc !== 'undefined' ? iconSrc : '/import/defaultRoomBanner.jpg') });
            }else{
              try{ alert(t('notification_permission_denied') || 'Notification permission denied'); }catch(e){}
            }
          }else{
            try{ alert(t('notification_permission_denied') || 'Notification permission denied'); }catch(e){}
          }
        }catch(e){ /* ignore notification errors */ }
      }else{
        try{ alert(t('notifications_not_supported') || 'Notifications not supported in this browser'); }catch(e){}
      }
    }catch(e){}
  });
  qs('#save-room-settings').addEventListener('click', ()=>{
    const vSound = getToggleState('room-notify');
    const vBrowser = getToggleState('room-notify-browser');
    setRoomSettings(roomId, { notifySound: vSound, notifyBrowser: vBrowser });
  alert(t('saved') || 'Saved');
  });
  const themePreview = qs('#room-theme-preview');
  const themeInput = qs('#room-theme-input');
  const themeBtn = qs('#room-theme-btn');
  const themeClear = qs('#room-theme-clear');
  const themeEnableToggle = qs('#room-theme-enable');
  const updateThemePreview = (url)=>{
    if(themePreview){ themePreview.src = url || roomObj?.background || '/import/defaultRoomBanner.jpg'; }
  };
  themeBtn?.addEventListener('click', ()=> themeInput?.click());
  themeInput?.addEventListener('change', async (ev)=>{
    const file = ev?.target?.files?.[0];
    if(!file) return;
    try{
      const uploaded = await uploadFile(file);
      if(uploaded && uploaded.url){
        setRoomSettings(roomId, { customBackground: uploaded.url });
        updateThemePreview(uploaded.url);
        if(themeInput) themeInput.value = '';
      }
    }catch(e){ console.error && console.error('Theme upload failed', e); }
  });
  themeClear?.addEventListener('click', ()=>{
    setRoomSettings(roomId, { customBackground: '' });
    updateThemePreview(roomObj?.background || '/import/defaultRoomBanner.jpg');
    if(themeInput) themeInput.value = '';
  });
  themeEnableToggle?.addEventListener('togglechange', (ev)=>{
    const enabled = !!(ev.detail && ev.detail.value);
    setRoomSettings(roomId, { disableBackgrounds: !enabled });
    settings.disableBackgrounds = !enabled;
  });
  qs('#back-to-room').addEventListener('click', ()=>{ location.hash = '#rooms'; renderRoute(); });
  qs('#mobile-room-settings-back')?.addEventListener('click', ()=>{ setMobileRoomSettingsView('list'); });
  if(isAdmin){
    const updateErrorMsg = t('update_failed') || 'update failed';
    const applyRoomUpdate = async (payload, extraOpts)=>{
      const options = (typeof extraOpts === 'string') ? { successMessage: extraOpts } : (extraOpts || {});
      const { successMessage=null, selectChannelId=null, selectChannelName=null } = options;
      try{
        const payloadWithColors = Object.assign({}, payload);
        if(roleColors && typeof roleColors === 'object' && payloadWithColors.roleColors === undefined){
          payloadWithColors.roleColors = Object.assign({}, roleColors);
        }
        const res = await api('/rooms/'+encodeURIComponent(roomId)+'/update','POST', payloadWithColors);
        const updatedRoom = res && res.room ? res.room : null;
        if(updatedRoom){
          const normalized = updateSingleRoomChannelCache(updatedRoom);
          updateSingleRoomRoleCache(updatedRoom);
          roleColors = (updatedRoom.roleColors && typeof updatedRoom.roleColors === 'object') ? Object.assign({}, updatedRoom.roleColors) : {};
          Object.keys(roleColors).forEach(roleName=>{ if(!(Array.isArray(updatedRoom.roles) && updatedRoom.roles.includes(roleName))) delete roleColors[roleName]; });
          if(selectChannelId !== null && selectChannelId !== undefined){
            if(typeof selectChannelId === 'string' && selectChannelId.length){
              if(normalized.some(ch=>ch.id === selectChannelId)) selectionState.channels[roomId] = selectChannelId;
            }else{
              delete selectionState.channels[roomId];
            }
          }else if(selectChannelName){
            const lower = String(selectChannelName).toLowerCase();
            const match = normalized.find(ch=> (ch.name || '').toLowerCase() === lower);
            if(match) selectionState.channels[roomId] = match.id;
          }else if(selectionState.channels[roomId]){
            const resolvedSelection = resolveChannelId(roomId, selectionState.channels[roomId]);
            if(resolvedSelection){
              selectionState.channels[roomId] = resolvedSelection;
            }else if(normalized[0]){
              selectionState.channels[roomId] = normalized[0].id;
            }else{
              delete selectionState.channels[roomId];
            }
          }
          if(state.activeRoomId === roomId){
            const resolvedActive = resolveChannelId(roomId, state.activeChannel);
            if(resolvedActive){
              state.activeChannel = resolvedActive;
            }else if(selectionState.channels[roomId]){
              state.activeChannel = selectionState.channels[roomId];
            }else if(normalized[0]){
              state.activeChannel = normalized[0].id;
            }else{
              state.activeChannel = null;
            }
          }
        }
        if(successMessage) alert(successMessage);
        renderRoute();
      }catch(e){ alert((e && e.error) || updateErrorMsg); }
    };

    const inviteBtn = qs('#admin-invite-send');
    if(inviteBtn){
      inviteBtn.addEventListener('click', async ()=>{
        const input = qs('#admin-invite-uuid');
        const u = input ? input.value.trim() : '';
        if(!u) return alert(t('enter_uuid_prompt') || 'Enter user UUID');
        try{
          await api('/rooms/'+encodeURIComponent(roomId)+'/invite','POST',{ uuid: u });
          alert(t('invite_sent') || 'Invite sent');
          if(input) input.value = '';
  }catch(e){ alert(e?.error || t('invite_failed') || 'Invite failed'); }
      });
    }

    const iconBtn = qs('#admin-icon-btn');
    const iconInput = qs('#admin-icon-input');
    const iconImg = qs('#admin-room-icon');
    if(iconBtn && iconInput){
      iconBtn.addEventListener('click', ()=> iconInput.click());
      iconInput.addEventListener('change', (ev)=>{
        const f = ev.target.files && ev.target.files[0]; if(!f) return;
        openImageCropper(f, { size: 256 }, async (err, dataUrl)=>{
          if(err){ alert(t('crop_failed') || 'Crop failed'); return; }
          try{
            if(iconImg) iconImg.src = dataUrl;
            const blob = await (await fetch(dataUrl)).blob();
            const file = new File([blob], 'room-icon.jpg', { type: blob.type || 'image/jpeg' });
            const up = await uploadFile(file);
            if(up && up.url){
              await api('/rooms/'+encodeURIComponent(roomId)+'/update','POST',{ icon: up.url });
              if(iconImg) iconImg.src = up.url;
              alert(t('icon_updated') || 'Icon updated');
              renderRoute();
            }else{
              alert(t('upload_failed') || 'Upload failed');
            }
          }catch(err2){ console.error(err2); alert(err2?.error || t('icon_update_failed') || 'Icon update failed'); }
        });
      });
    }

    const bannerBtn = qs('#admin-banner-btn');
    const bannerInput = qs('#admin-banner-input');
    const bannerImg = qs('#admin-room-banner');
    if(bannerBtn && bannerInput){
      bannerBtn.addEventListener('click', ()=> bannerInput.click());
      bannerInput.addEventListener('change', async (ev)=>{
        const f = ev.target.files && ev.target.files[0]; if(!f) return;
        try{
          const tmp = URL.createObjectURL(f); if(bannerImg) bannerImg.src = tmp;
          const up = await uploadFile(f);
          if(up && up.url){
            await api('/rooms/'+encodeURIComponent(roomId)+'/update','POST',{ banner: up.url });
            if(bannerImg) bannerImg.src = up.url;
            alert(t('banner_updated') || 'Banner updated');
            renderRoute();
          }else{
            alert(t('upload_failed') || 'Upload failed');
          }
          try{ URL.revokeObjectURL(tmp); }catch(e){}
        }catch(e){ console.error(e); alert(t('upload_failed') || 'Upload failed'); }
      });
    }

    const backgroundBtn = qs('#admin-background-btn');
    const backgroundInput = qs('#admin-background-input');
    const backgroundImg = qs('#admin-room-background');
    const backgroundClear = qs('#admin-background-clear');
    if(backgroundBtn && backgroundInput){
      backgroundBtn.addEventListener('click', ()=> backgroundInput.click());
      backgroundInput.addEventListener('change', async (ev)=>{
        const f = ev.target.files && ev.target.files[0]; if(!f) return;
        try{
          const tmp = URL.createObjectURL(f); if(backgroundImg) backgroundImg.src = tmp;
          const up = await uploadFile(f);
          if(up && up.url){
            await api('/rooms/'+encodeURIComponent(roomId)+'/update','POST',{ background: up.url });
            if(backgroundImg) backgroundImg.src = up.url;
            alert(t('background_updated') || 'Background updated');
            renderRoute();
          }else{
            alert(t('upload_failed') || 'Upload failed');
          }
          try{ URL.revokeObjectURL(tmp); }catch(e){}
        }catch(e){ console.error(e); alert(t('upload_failed') || 'Upload failed'); }
      });
    }
    if(backgroundClear){
      backgroundClear.addEventListener('click', async ()=>{
        try{
          await api('/rooms/'+encodeURIComponent(roomId)+'/update','POST',{ background: '' });
          if(backgroundImg) backgroundImg.src = roomObj?.background || '/import/defaultRoomBanner.jpg';
          alert(t('background_cleared') || 'Background cleared');
          renderRoute();
        }catch(e){ console.error(e); alert(t('clear_failed') || 'Clear failed'); }
      });
    }

    const saveBtn = qs('#admin-save');
    if(saveBtn){
      saveBtn.addEventListener('click', async ()=>{
        const newName = qs('#admin-room-name')?.value.trim() || '';
        await applyRoomUpdate({ name: newName || roomName }, t('saved') || 'Saved');
      });
    }

    const channelInput = qs('#admin-channel-input');
    const channelAddBtn = qs('#admin-channel-add');
    const channelAddVoiceBtn = qs('#admin-channel-add-voice');
    const channelListEl = qs('#admin-channel-list');
    const channelDetailEl = qs('#admin-channel-detail');
    let channelOrderSaving = false;
    let currentSelectedChannel = selectedChannelId || '';
    const updateChannelSelectionClasses = (active)=>{
      if(!channelListEl) return;
      qsa('.room-channel-item', channelListEl).forEach(item=>{
        const value = item.dataset.channel || '';
        item.classList.toggle('is-active', !!active && value === active);
      });
    };
    if(channelListEl){
      enableChannelDragSorting(channelListEl, {
        onReorder: async (orderedIds)=>{
          if(channelOrderSaving) return;
          if(!Array.isArray(orderedIds) || orderedIds.length < 2) return;
          if(orderedIds.length !== channelRecords.length) return;
          const isChanged = orderedIds.some((id, idx)=> channelRecords[idx]?.id !== id);
          if(!isChanged) return;
          const recordMap = new Map(channelRecords.map(ch=>[ch.id, ch]));
          const newRecords = orderedIds.map(id=> recordMap.get(id)).filter(Boolean);
          if(newRecords.length !== channelRecords.length) return;
          channelRecords.splice(0, channelRecords.length, ...newRecords);
          const payloadChannels = newRecords.map(ch=> ({ channel: ch.id, name: ch.name, type: ch.type || 'text' }));
          channelOrderSaving = true;
          try{
            await applyRoomUpdate({ channels: payloadChannels }, { selectChannelId: currentSelectedChannel });
          }finally{
            channelOrderSaving = false;
          }
        }
      });
    }
    const renderChannelDetail = (channelId)=>{
      if(!channelDetailEl) return;
      currentSelectedChannel = channelId || '';
      if(currentSelectedChannel) selectionState.channels[roomId] = currentSelectedChannel;
      else delete selectionState.channels[roomId];
      updateChannelSelectionClasses(currentSelectedChannel);
      if(!channelId){
        channelDetailEl.innerHTML = `<div class="room-detail-empty">${escapeHtml(t('select_channel') || 'Select a channel')}</div>`;
        return;
      }
      const record = channelRecords.find(ch=>ch.id === channelId);
      if(!record){
        channelDetailEl.innerHTML = `<div class="room-detail-empty">${escapeHtml(t('channel_not_found') || 'Channel not found')}</div>`;
        return;
      }
      const label = escapeHtml(t('channel_name_label') || 'Channel name');
      const saveLabel = escapeHtml(t('save') || 'Save');
      const deleteLabel = escapeHtml(t('delete') || 'Delete');
      const helpCopy = escapeHtml(t('channel_settings_hint') || 'Renaming a channel updates it for everyone in the room.');
      const typeLabel = escapeHtml(record.type === 'voice' ? (t('voice_channel_label') || 'Voice channel') : (t('text_channel_label') || 'Text channel'));
      channelDetailEl.innerHTML = `
        <div class="room-detail-form">
          <h4 class="room-detail-title">${escapeHtml(t('channel_properties_title') || 'Channel properties')}</h4>
          <div class="room-detail-meta">${typeLabel}</div>
          <label class="room-detail-label" for="admin-channel-name-input">${label}</label>
          <div class="room-detail-inline-row">
            <input id="admin-channel-name-input" class="amethyst-input" value="${escapeHtmlAttr(record.name)}" />
            <button id="admin-channel-delete" type="button" class="btn btn-danger">${deleteLabel}</button>
          </div>
          <div class="room-detail-actions">
            <button id="admin-channel-save" class="btn btn-save">${saveLabel}</button>
          </div>
          <div class="room-detail-help">${helpCopy}</div>
        </div>
      `;
      const nameInput = channelDetailEl.querySelector('#admin-channel-name-input');
      const saveBtn = channelDetailEl.querySelector('#admin-channel-save');
      const deleteBtn = channelDetailEl.querySelector('#admin-channel-delete');
      nameInput?.focus();
      const performSave = async ()=>{
        if(!nameInput) return;
        const nextName = nameInput.value.trim();
        if(!nextName){
          alert(t('channel_name_required') || 'Enter a channel name');
          return;
        }
        if(nextName === record.name) return;
        const lower = nextName.toLowerCase();
        if(channelRecords.some(ch=> ch.id !== record.id && (ch.name || '').toLowerCase() === lower)){
          alert(t('channel_exists') || 'Channel already exists');
          return;
        }
        const payloadChannels = channelRecords.map(ch=> ({ channel: ch.id, name: ch.id === record.id ? nextName : ch.name, type: ch.type || 'text' }));
        selectionState.channels[roomId] = record.id;
        currentSelectedChannel = record.id;
        await applyRoomUpdate({ channels: payloadChannels }, { selectChannelId: record.id });
      };
      saveBtn?.addEventListener('click', performSave);
      nameInput?.addEventListener('keydown', ev=>{
        if(ev.key === 'Enter'){
          ev.preventDefault();
          performSave();
        }
      });
      deleteBtn?.addEventListener('click', async ()=>{
        const confirmLabel = t('remove_channel') || 'Remove channel';
        const displayChannel = record.name.startsWith('#') ? record.name : `#${record.name}`;
        if(!confirm(`${confirmLabel} ${displayChannel}?`)) return;
        const filteredRecords = channelRecords.filter(ch=> ch.id !== record.id);
        const payloadChannels = filteredRecords.map(ch=> ({ channel: ch.id, name: ch.name, type: ch.type || 'text' }));
        const fallback = filteredRecords[0]?.id || '';
        if(fallback) selectionState.channels[roomId] = fallback;
        else delete selectionState.channels[roomId];
        currentSelectedChannel = fallback;
        await applyRoomUpdate({ channels: payloadChannels }, { selectChannelId: fallback });
      });
    };
    renderChannelDetail(currentSelectedChannel);
    const handleAddChannel = async (channelType='text')=>{
      if(!channelInput) return;
      const raw = channelInput.value.trim();
      if(!raw) return;
      const lower = raw.toLowerCase();
      if(channelRecords.some(ch=> (ch.name || '').toLowerCase() === lower)){
        alert(t('channel_exists') || 'Channel already exists');
        return;
      }
      channelInput.value = '';
      const payloadChannels = channelRecords.map(ch=> ({ channel: ch.id, name: ch.name, type: ch.type || 'text' }));
      payloadChannels.push({ name: raw, type: channelType === 'voice' ? 'voice' : 'text' });
      await applyRoomUpdate({ channels: payloadChannels }, { selectChannelName: raw });
    };
    channelAddBtn?.addEventListener('click', async (ev)=>{
      ev.preventDefault();
      await handleAddChannel();
    });
    channelAddVoiceBtn?.addEventListener('click', async (ev)=>{
      ev.preventDefault();
      await handleAddChannel('voice');
    });
    channelInput?.addEventListener('keydown', async (ev)=>{
      if(ev.key === 'Enter'){
        ev.preventDefault();
        await handleAddChannel();
      }
    });
    channelListEl?.addEventListener('click', (ev)=>{
      const btn = ev.target.closest('.room-channel-select');
      if(!btn) return;
      const target = btn.dataset.channel || btn.closest('.room-channel-item')?.dataset.channel || '';
      renderChannelDetail(target);
    });

    const roleInput = qs('#admin-role-input');
    const roleCreateBtn = qs('#admin-role-create');
    const roleListEl = qs('#admin-role-list');
    const roleDetailEl = qs('#admin-role-detail');
    let currentSelectedRole = selectedRole || '';
    const updateRoleSelectionClasses = (active)=>{
      if(!roleListEl) return;
      qsa('.room-role-item', roleListEl).forEach(item=>{
        const value = item.dataset.role || '';
        item.classList.toggle('is-active', !!active && value === active);
      });
    };
    const renderRoleDetail = (roleName)=>{
      if(!roleDetailEl) return;
      currentSelectedRole = roleName || '';
      if(currentSelectedRole) selectionState.roles[roomId] = currentSelectedRole;
      else delete selectionState.roles[roomId];
      updateRoleSelectionClasses(currentSelectedRole);
      if(!roleName){
        roleDetailEl.innerHTML = `<div class="room-detail-empty">${escapeHtml(t('select_role') || 'Select a role')}</div>`;
        return;
      }
      const label = escapeHtml(t('role_name_label') || 'Role name');
      const saveLabel = escapeHtml(t('save') || 'Save');
      const deleteLabel = escapeHtml(t('delete') || 'Delete');
      const colorLabel = escapeHtml(t('role_color_label') || 'Role colour');
      const colorToggleLabel = escapeHtml(t('role_color_toggle') || 'Enable custom colour');
      const clearColorLabel = escapeHtml(t('clear_color') || 'Clear color');
      const helpCopy = escapeHtml(t('role_settings_hint') || 'Update the role name to keep things organised.');
      const currentColor = normalizeRoleColor(roleColors[roleName]);
      const isProtectedRole = roleName === ADMIN_ROLE_NAME;
      const deleteButtonHtml = isProtectedRole ? '' : `<button id="admin-role-delete" type="button" class="btn btn-danger">${deleteLabel}</button>`;
      roleDetailEl.innerHTML = `
        <div class="room-detail-form">
          <h4 class="room-detail-title">${escapeHtml(t('role_properties_title') || 'Role properties')}</h4>
          <label class="room-detail-label" for="admin-role-name-input">${label}</label>
          <div class="room-detail-inline-row">
            <input id="admin-role-name-input" class="amethyst-input" value="${escapeHtmlAttr(roleName)}" />
            ${deleteButtonHtml}
          </div>
          <div class="room-role-color-row">
            <label class="room-detail-label" for="admin-role-color-input">${colorLabel}</label>
            <div class="room-role-color-controls">
              <div class="room-role-color-toggle">${renderToggleButton('admin-role-color-toggle', colorToggleLabel, !!currentColor)}</div>
              <div class="room-role-color-input-wrap">
                <input id="admin-role-color-input" type="color" value="${escapeHtmlAttr(currentColor || DEFAULT_ROLE_COLOR)}" data-has-custom="${currentColor ? '1' : '0'}"${currentColor ? '' : ' disabled'} />
                <button id="admin-role-color-clear" type="button" class="btn btn-muted"${currentColor ? '' : ' disabled'}>${clearColorLabel}</button>
              </div>
            </div>
          </div>
          <div class="room-detail-actions">
            <button id="admin-role-save" class="btn btn-save">${saveLabel}</button>
          </div>
          <div class="room-detail-help">${helpCopy}</div>
        </div>
      `;
      initializeToggleButtons(roleDetailEl);
      const nameInput = roleDetailEl.querySelector('#admin-role-name-input');
      const saveBtn = roleDetailEl.querySelector('#admin-role-save');
      const deleteBtn = roleDetailEl.querySelector('#admin-role-delete');
      const colorToggle = roleDetailEl.querySelector('#admin-role-color-toggle');
      const colorInput = roleDetailEl.querySelector('#admin-role-color-input');
      const colorClearBtn = roleDetailEl.querySelector('#admin-role-color-clear');
      nameInput?.focus();
      const applyColorToggleState = (enabled)=>{
        const isEnabled = !!enabled;
        if(colorInput){
          if(!isEnabled){
            const currentNormalized = normalizeRoleColor(colorInput.value);
            if(currentNormalized) colorInput.dataset.lastColor = currentNormalized;
            colorInput.dataset.hasCustom = '0';
          }else{
            const cached = colorInput.dataset.lastColor;
            if(cached && normalizeRoleColor(cached)){
              colorInput.value = cached;
            }else if(!normalizeRoleColor(colorInput.value)){
              colorInput.value = DEFAULT_ROLE_COLOR;
            }
            colorInput.dataset.hasCustom = '1';
          }
          colorInput.disabled = !isEnabled;
        }
        if(colorClearBtn){
          colorClearBtn.disabled = !isEnabled;
        }
      };
      const initialColorEnabled = !!currentColor;
      applyColorToggleState(initialColorEnabled);
      if(colorToggle){
        colorToggle.addEventListener('togglechange', ev=>{
          const enabled = !!(ev.detail && ev.detail.value);
          if(enabled && colorInput && !normalizeRoleColor(colorInput.value)){
            colorInput.value = DEFAULT_ROLE_COLOR;
          }
          applyColorToggleState(enabled);
        });
      }
      if(colorInput){
        colorInput.dataset.lastColor = currentColor || '';
        if(colorInput.dataset.hasCustom !== '1' && initialColorEnabled){
          colorInput.dataset.hasCustom = '1';
        }
        colorInput.addEventListener('input', ()=>{
          colorInput.dataset.hasCustom = '1';
          const normalized = normalizeRoleColor(colorInput.value);
          colorInput.dataset.lastColor = normalized || '';
          if(colorToggle) setToggleState('admin-role-color-toggle', true);
          applyColorToggleState(true);
        });
      }
      colorClearBtn?.addEventListener('click', ev=>{
        ev.preventDefault();
        if(colorInput){
          colorInput.dataset.hasCustom = '0';
          colorInput.value = DEFAULT_ROLE_COLOR;
          colorInput.dataset.lastColor = '';
        }
        if(colorToggle){
          setToggleState('admin-role-color-toggle', false);
        }
        applyColorToggleState(false);
      });
      const performSave = async ()=>{
        if(!nameInput) return;
        const nextName = nameInput.value.trim();
        if(!nextName){
          alert(t('enter_role_name') || 'Enter a role name');
          return;
        }
        if(nextName !== roleName && roles.includes(nextName)){
          alert(t('role_exists') || 'Role already exists');
          return;
        }
        const useCustomColor = colorToggle ? getToggleState('admin-role-color-toggle') : (colorInput ? colorInput.dataset.hasCustom === '1' : false);
        const hasCustomColor = useCustomColor && colorInput ? colorInput.dataset.hasCustom === '1' : false;
        const selectedColor = hasCustomColor && colorInput ? normalizeRoleColor(colorInput.value) : '';
        const currentColorValue = normalizeRoleColor(roleColors[roleName]);
        const colorChanged = (selectedColor !== currentColorValue) || (!hasCustomColor && !!currentColorValue);
        const payload = {};
        const nextRoleColors = Object.assign({}, roleColors);
        let updatedRoles = roles;
        let updatedAssignments = null;
        const renamed = nextName !== roleName;
        if(renamed){
          updatedRoles = roles.map(r=> r === roleName ? nextName : r);
          updatedAssignments = {};
          Object.entries(roleAssignments).forEach(([memberId, list])=>{
            const nextList = list.map(r=> r === roleName ? nextName : r);
            if(nextList.length) updatedAssignments[memberId] = nextList;
          });
          payload.roles = updatedRoles;
          if(updatedAssignments) payload.roleAssignments = updatedAssignments;
          delete nextRoleColors[roleName];
          if(selectedColor){
            nextRoleColors[nextName] = selectedColor;
          }else if(currentColorValue){
            nextRoleColors[nextName] = currentColorValue;
          }
        }else if(colorChanged){
          if(selectedColor){
            nextRoleColors[roleName] = selectedColor;
          }else{
            delete nextRoleColors[roleName];
          }
        }
        if(renamed || colorChanged){
          payload.roleColors = nextRoleColors;
        }
        if(!Object.keys(payload).length) return;
        if(renamed){
          selectionState.roles[roomId] = nextName;
          currentSelectedRole = nextName;
          const idx = roles.indexOf(roleName);
          if(idx !== -1) roles.splice(idx, 1, nextName);
          if(updatedAssignments){
            Object.keys(roleAssignments).forEach(key=>{ delete roleAssignments[key]; });
            Object.entries(updatedAssignments).forEach(([memberId, list])=>{ roleAssignments[memberId] = list.slice(); });
          }
        }
        roleColors = nextRoleColors;
        await applyRoomUpdate(payload);
      };
      saveBtn?.addEventListener('click', performSave);
      nameInput?.addEventListener('keydown', ev=>{
        if(ev.key === 'Enter'){
          ev.preventDefault();
          performSave();
        }
      });
      deleteBtn?.addEventListener('click', async ()=>{
        const confirmLabel = t('delete_role') || 'Delete role';
        if(!confirm(`${confirmLabel} ${roleName}?`)) return;
        const updatedRoles = roles.filter(r=> r !== roleName);
        const updatedAssignments = {};
        Object.entries(roleAssignments).forEach(([memberId, list])=>{
          const filtered = list.filter(r=> r !== roleName);
          if(filtered.length) updatedAssignments[memberId] = filtered;
        });
        const fallback = updatedRoles[0] || '';
        if(fallback) selectionState.roles[roomId] = fallback;
        else delete selectionState.roles[roomId];
        currentSelectedRole = fallback;
        const nextRoleColors = Object.assign({}, roleColors);
        delete nextRoleColors[roleName];
        roleColors = nextRoleColors;
        const idx = roles.indexOf(roleName);
        if(idx !== -1) roles.splice(idx, 1);
        Object.keys(roleAssignments).forEach(key=>{
          const filtered = (roleAssignments[key] || []).filter(r=> r !== roleName);
          if(filtered.length) roleAssignments[key] = filtered;
          else delete roleAssignments[key];
        });
        await applyRoomUpdate({ roles: updatedRoles, roleAssignments: updatedAssignments, roleColors: nextRoleColors });
      });
    };
    renderRoleDetail(currentSelectedRole);
    const handleCreateRole = async ()=>{
      if(!roleInput) return;
      const raw = roleInput.value.trim();
      if(!raw) return;
      if(roles.includes(raw)){
        alert(t('role_exists') || 'Role already exists');
        return;
      }
      roleInput.value = '';
      selectionState.roles[roomId] = raw;
      currentSelectedRole = raw;
      roles.push(raw);
      await applyRoomUpdate({ roles: roles.slice() });
    };
    roleCreateBtn?.addEventListener('click', async (ev)=>{
      ev.preventDefault();
      await handleCreateRole();
    });
    roleInput?.addEventListener('keydown', async (ev)=>{
      if(ev.key === 'Enter'){
        ev.preventDefault();
        await handleCreateRole();
      }
    });
    roleListEl?.addEventListener('click', (ev)=>{
      const btn = ev.target.closest('.room-role-select');
      if(!btn) return;
      const roleName = btn.dataset.role || btn.closest('.room-role-item')?.dataset.role || '';
      renderRoleDetail(roleName);
    });

    const memberListEl = qs('#admin-member-list');
    const adminMemberSearchInput = qs('#admin-member-search');
    const adminMemberEmpty = qs('#admin-member-empty');
    const applyAdminMembersFilter = (value)=>{
      state.adminMembersSearchQuery = value;
      const query = (value || '').trim().toLowerCase();
      const rows = Array.from(memberListEl?.querySelectorAll('.room-member-row') || []);
      let visibleCount = 0;
      rows.forEach(row=>{
        const uuid = (row.dataset.member || '').toLowerCase();
        const name = (row.dataset.displayName || '').toLowerCase();
        const matches = !query || uuid.includes(query) || name.includes(query);
        row.style.display = matches ? '' : 'none';
        if(matches) visibleCount++;
      });
      if(adminMemberEmpty){
        if(!rows.length){
          adminMemberEmpty.style.display = 'none';
        }else if(visibleCount === 0){
          const queryActive = query.length > 0;
          adminMemberEmpty.textContent = queryActive ? (t('members_search_empty') || 'No members match your search') : (t('room_members_empty') || 'No members yet');
          adminMemberEmpty.style.display = '';
        }else{
          adminMemberEmpty.style.display = 'none';
        }
      }
    };
    if(adminMemberSearchInput){
      adminMemberSearchInput.value = state.adminMembersSearchQuery || '';
      let adminSearchTimer = null;
      adminMemberSearchInput.addEventListener('input', ()=>{
        const value = adminMemberSearchInput.value;
        if(adminSearchTimer) clearTimeout(adminSearchTimer);
        adminSearchTimer = setTimeout(()=> applyAdminMembersFilter(value), 500);
      });
      applyAdminMembersFilter(adminMemberSearchInput.value);
    }else{
      state.adminMembersSearchQuery = '';
    }
    const cloneAssignments = ()=>{
      const copy = {};
      Object.entries(roleAssignments).forEach(([memberId, list])=>{
        copy[memberId] = list.slice();
      });
      return copy;
    };
    memberListEl?.addEventListener('click', async (ev)=>{
      const kickBtn = ev.target.closest('.member-kick');
      if(kickBtn){
        const memberId = kickBtn.dataset.member;
        if(!memberId) return;
        const confirmMessage = t('confirm_kick_user') || 'Kick user';
        if(!confirm(`${confirmMessage} ${memberId}?`)) return;
        const updatedMembers = members.filter(m=> m !== memberId);
        const updatedAssignments = cloneAssignments();
        delete updatedAssignments[memberId];
        await applyRoomUpdate({ members: updatedMembers, roleAssignments: updatedAssignments });
        return;
      }
      const addBtn = ev.target.closest('.member-role-add');
      if(addBtn){
        const memberId = addBtn.dataset.member;
        if(!memberId) return;
        const select = addBtn.closest('.room-member-role-controls')?.querySelector('.member-role-select');
        if(!select) return;
        const roleValue = select.value.trim();
        if(!roleValue){
          alert(t('select_role_first') || 'Select a role first');
          return;
        }
        const updatedAssignments = cloneAssignments();
        const current = updatedAssignments[memberId] || [];
        if(current.includes(roleValue)){
          alert(t('role_already_assigned') || 'Role already assigned');
          return;
        }
        current.push(roleValue);
        updatedAssignments[memberId] = current;
        select.value = '';
        await applyRoomUpdate({ roleAssignments: updatedAssignments });
        return;
      }
      const chip = ev.target.closest('.member-role-chip');
      if(chip && !chip.classList.contains('is-placeholder')){
        const memberId = chip.dataset.member;
        const roleName = chip.dataset.role;
        if(!memberId || !roleName) return;
        const updatedAssignments = cloneAssignments();
        const updatedList = (updatedAssignments[memberId] || []).filter(role=> role !== roleName);
        if(updatedList.length) updatedAssignments[memberId] = updatedList;
        else delete updatedAssignments[memberId];
        await applyRoomUpdate({ roleAssignments: updatedAssignments });
      }
    });

    qsa('.room-member-avatar[data-uuid]', el).forEach(img=>{
      if(img.dataset.uuid) attachMiniProfileHover(img, img.dataset.uuid);
    });
    qsa('.room-member-name[data-uuid]', el).forEach(nameEl=>{
      if(nameEl.dataset.uuid) attachMiniProfileHover(nameEl, nameEl.dataset.uuid);
    });

    const delBtn = qs('#admin-delete');
    if(delBtn){
      delBtn.addEventListener('click', async ()=>{
        if(!confirm(t('confirm_delete_room'))) return;
        try{
          await api('/rooms/'+encodeURIComponent(roomId),'DELETE');
          try{
            state.messages = (state.messages||[]).filter(m=>m.roomId !== roomId);
            rebuildDmLastActivity();
            if(state.activeRoomId === roomId){ state.activeRoomId = null; state.activeChannel = null; }
          }catch(e){}
          alert(t('deleted'));
          location.hash = '#rooms';
          renderRoute();
        }catch(e){ alert(e.error||t('delete_failed')); }
      });
    }
  }
  qsa('.room-settings-nav-btn').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      const targetId = btn.dataset.target;
      if(!targetId) return;
      setMobileRoomSettingsView('detail', targetId);
    });
  });
}

async function renderDMSettings(el){
  if(!state.user) return el.innerHTML = '<p>Please login</p>';
  const targetUuid = state.dmSettingsTarget || (function(){ try{ return sessionStorage.getItem('dmSettingsTarget'); }catch(e){ return null; } })();
  if(!targetUuid){
    el.innerHTML = `<div class="window"><p>${t('select_friend')}</p><div style="margin-top:8px"><button id="dm-settings-back" class="btn">${t('back')}</button></div></div>`;
    qs('#dm-settings-back')?.addEventListener('click', ()=>{ location.hash = '#messages'; renderRoute(); });
    return;
  }
  const dmRoomId = dmKey(state.user.uuid, targetUuid);
  if(!dmRoomId){
    el.innerHTML = `<div class="window"><p>${t('messages')}</p><div style="margin-top:8px"><button id="dm-settings-back" class="btn">${t('back')}</button></div></div>`;
    qs('#dm-settings-back')?.addEventListener('click', ()=>{ location.hash = '#messages'; renderRoute(); });
    return;
  }
  state.activeRoomId = dmRoomId;
  try{ await fetchRoomSettingsFromServer(dmRoomId); }catch(e){}
  const settings = getRoomSettings(dmRoomId);
  let friend = null;
  try{ friend = await getUser(targetUuid); }catch(e){ friend = { uuid: targetUuid, name: targetUuid, profile: {} }; }
  const friendName = escapeHtml(friend?.name || friend?.uuid || targetUuid);
  const headerTitle = `${t('messages')} — ${friendName}`;
  const themePreviewSrc = settings.customBackground || friend?.profile?.banner || '/import/defaultRoomBanner.jpg';
  const navPanel = `
    <div class="room-settings-nav">
      <div class="room-settings-nav-header">
        <span>${headerTitle}</span>
        <div><button id="dm-settings-back" class="btn">${t('back')}</button></div>
      </div>
      <div class="room-settings-nav-list">
        <button class="btn room-settings-nav-btn" data-target="panel-dm-theme">${t('theme_personal') || 'Theme (personal)'}</button>
      </div>
    </div>
  `;
  const themePanel = `
    <div id="panel-dm-theme" class="window room-settings-panel">
      <h3>${t('theme_personal') || 'Theme (personal)'}</h3>
      <div style="margin-top:8px;display:flex;align-items:center;gap:8px">
        <img id="dm-theme-preview" src="${themePreviewSrc}" style="height:64px;flex:1;object-fit:cover;border:1px solid #ccc;margin-right:8px"/>
        <input id="dm-theme-input" type="file" accept="image/*" style="display:none"/>
        <button id="dm-theme-btn" class="btn">${t('change_background')}</button>
        <button id="dm-theme-clear" class="btn">${t('clear_background')}</button>
      </div>
  <div style="margin-top:8px">${renderToggleButton('dm-theme-enable', t('enable_chat_background') || 'Enable chat background', !settings.disableBackgrounds)}</div>
    </div>
  `;
  el.innerHTML = `
    <div class="room-settings-layout">
      ${navPanel}
      <div class="room-settings-content">
        ${themePanel}
      </div>
    </div>
  `;
  initializeToggleButtons(el);
  const backBtn = qs('#dm-settings-back');
  backBtn?.addEventListener('click', ()=>{ location.hash = '#messages'; renderRoute(); });
  qsa('.room-settings-nav-btn').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      const targetId = btn.dataset.target;
      if(!targetId) return;
      document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
  const preview = qs('#dm-theme-preview');
  const input = qs('#dm-theme-input');
  const btn = qs('#dm-theme-btn');
  const clearBtn = qs('#dm-theme-clear');
  const updatePreview = (url)=>{
    if(preview) preview.src = url || friend?.profile?.banner || '/import/defaultRoomBanner.jpg';
  };
  btn?.addEventListener('click', ()=> input?.click());
  input?.addEventListener('change', async (ev)=>{
    const file = ev?.target?.files?.[0];
    if(!file) return;
    try{
      const uploaded = await uploadFile(file);
      if(uploaded && uploaded.url){
        setRoomSettings(dmRoomId, { customBackground: uploaded.url });
        updatePreview(uploaded.url);
        input.value = '';
        settings.customBackground = uploaded.url;
      }
    }catch(e){ console.error('DM theme upload failed', e); }
  });
  clearBtn?.addEventListener('click', ()=>{
    setRoomSettings(dmRoomId, { customBackground: '' });
    updatePreview(friend?.profile?.banner || '/import/defaultRoomBanner.jpg');
    if(input) input.value = '';
    settings.customBackground = '';
  });
  const applyPreviewForToggle = ()=>{
    if(settings.disableBackgrounds){ updatePreview(''); }
    else { updatePreview(settings.customBackground || friend?.profile?.banner || '/import/defaultRoomBanner.jpg'); }
  };
  applyPreviewForToggle();
  const dmThemeToggle = qs('#dm-theme-enable');
  dmThemeToggle?.addEventListener('togglechange', (ev)=>{
    const enabled = !!(ev.detail && ev.detail.value);
    setRoomSettings(dmRoomId, { disableBackgrounds: !enabled });
    settings.disableBackgrounds = !enabled;
    applyPreviewForToggle();
  });
}

function incrementPendingScroll(roomId){
  if(!roomId) return;
  state.pendingScroll[roomId] = (state.pendingScroll[roomId] || 0) + 1;
  renderUnreadIndicator(roomId);
}


function buildAttachmentHtml(attachments){
  if(!attachments || !attachments.length) return '';
  return attachments.map(a=>{
    const name = a && a.name ? String(a.name) : '';
    const src = a && (a.url || a.data) ? String(a.url || a.data) : '';
    const type = a && a.type ? String(a.type) : '';
    const lowerName = name.toLowerCase();
    const lowerSrc = src.toLowerCase();
    const isVid = (type && type.startsWith('video')) || lowerSrc.startsWith('data:video') || /\.(mp4|webm|ogg)(\?.*)?$/.test(lowerName) || /\.(mp4|webm|ogg)(\?.*)?$/.test(lowerSrc);
    const isImg = (type && type.startsWith('image')) || lowerSrc.startsWith('data:image') || /\.(png|jpg|jpeg|gif|webp|bmp|svg)(\?.*)?$/.test(lowerName) || /\.(png|jpg|jpeg|gif|webp|bmp|svg)(\?.*)?$/.test(lowerSrc);
    const safeSrc = escapeHtmlAttr(src);
    const safeNameAttr = escapeHtmlAttr(name);
    if(isVid){
      return `<div class="message-attach"><video controls preload="metadata" src="${safeSrc}" title="${safeNameAttr}"></video></div>`;
    }
    if(isImg){
      return `<div class="message-attach"><a href="${safeSrc}" target="_blank"><img src="${safeSrc}" alt="${safeNameAttr}"/></a></div>`;
    }
    const label = name || (src.split('/').pop() || 'download');
    return `<div class="message-attach"><a class="file-link" href="${safeSrc}" download="${escapeHtmlAttr(label)}">${escapeHtml(label)}</a></div>`;
  }).join('');
}

function cacheMessageReactions(msg){
  if(!msg || !msg.id) return;
  if(msg.deleted){
    messageReactionsCache[msg.id] = {};
    return;
  }
  const reactions = msg.reactions && typeof msg.reactions === 'object' ? msg.reactions : {};
  const copy = {};
  Object.keys(reactions).forEach(key=>{
    const arr = Array.isArray(reactions[key]) ? reactions[key].slice() : [];
    if(arr.length) copy[key] = arr;
  });
  messageReactionsCache[msg.id] = copy;
}

function storeMessageRecord(msg, user){
  if(!msg || !msg.id) return;
  const record = Object.assign({}, msg);
  if(user){
    record.authorDisplay = (user && (user.name || user.uuid)) || msg.author || 'user';
  }else if(!record.authorDisplay){
    record.authorDisplay = msg.author || 'user';
  }
  messageStore[msg.id] = record;
}

function getMessageRecord(messageId){
  if(!messageId) return null;
  return messageStore[messageId] || null;
}

function formatReplyPreviewSnippet(text=''){
  try{
    const stripped = stripMarkdown(text || '').replace(/\s+/g,' ').trim();
    if(!stripped) return '';
    return stripped.length > 80 ? stripped.slice(0,77) + '…' : stripped;
  }catch(e){ return ''; }
}

function startReplyToMessage(messageId){
  if(!messageId) return;
  const msg = getMessageRecord(messageId);
  const routeName = (location.hash || '').replace('#','') || 'rooms';
  const fallbackRoomId = (msg && msg.roomId) || state.activeRoomId;
  const fallbackChannel = (msg && msg.channel) || (routeName === 'messages' ? 'dm' : state.activeChannel);
  if(!fallbackRoomId || !fallbackChannel){
    alert(t('select_channel') || 'Select a channel first');
    return;
  }
  const snippet = msg ? formatReplyPreviewSnippet(msg.text || '') : '';
  const authorName = msg?.authorDisplay || msg?.author || (t('unknown_user') || 'Unknown user');
  state.pendingReply = {
    messageId,
    roomId: fallbackRoomId,
    channel: fallbackChannel,
    authorName,
    snippet
  };
  updateReplyPreviewUI();
  closeReactionTooltip();
  closeEmojiPicker();
  const inputEl = routeName === 'messages' ? document.getElementById('dm-input') : document.getElementById('msg-input');
  try{ inputEl?.focus(); }catch(e){}
}

function clearPendingReply(opts={}){
  if(!state.pendingReply) return;
  const { force=false, roomId=null, channel=null } = opts;
  if(!force){
    if(roomId && state.pendingReply.roomId !== roomId) return;
    if(channel && state.pendingReply.channel !== channel) return;
  }
  state.pendingReply = null;
  updateReplyPreviewUI();
}

function updateReplyPreviewUI(){
  const preview = state.pendingReply;
  const routeName = (location.hash || '').replace('#','') || 'rooms';
  const roomPreviewEl = document.getElementById('room-reply-preview');
  if(roomPreviewEl){
    const shouldShowRoom = !!(preview && routeName === 'rooms' && preview.roomId === state.activeRoomId && (!preview.channel || preview.channel === state.activeChannel));
    renderReplyPreview(roomPreviewEl, shouldShowRoom ? preview : null);
  }
  const dmPreviewEl = document.getElementById('dm-reply-preview');
  if(dmPreviewEl){
    const selected = getRenderMessagesSelected();
    const dmRoomId = (state.user && selected) ? dmKey(state.user.uuid, selected) : null;
    const shouldShowDm = !!(preview && routeName === 'messages' && dmRoomId && preview.roomId === dmRoomId);
    renderReplyPreview(dmPreviewEl, shouldShowDm ? preview : null);
  }
}

function renderReplyPreview(container, data){
  if(!container){ return; }
  if(!data){
    container.hidden = true;
    container.innerHTML = '';
    return;
  }
  const prefix = t('replying_to') || 'Replying to';
  const safeAuthor = escapeHtml(data.authorName || '');
  const safeSnippet = escapeHtml(data.snippet || '');
  const snippetHtml = safeSnippet ? `<div class="reply-preview-snippet">${safeSnippet}</div>` : '';
  container.innerHTML = `
    <div class="reply-preview-text">
      <span class="reply-preview-prefix">${prefix}</span>
      <strong>${safeAuthor}</strong>
    </div>
    ${snippetHtml}
    <button type="button" class="reply-preview-cancel" aria-label="Cancel reply">×</button>
  `;
  container.hidden = false;
  const cancelBtn = container.querySelector('.reply-preview-cancel');
  cancelBtn?.addEventListener('click', ()=> clearPendingReply({ force:true }));
}

function handleReplyLinkClick(ev){
  const link = ev.target.closest('.msg-reply-link');
  if(!link) return;
  ev.preventDefault();
  const targetId = link.dataset.targetMessage;
  if(targetId) scrollMessageIntoView(targetId);
}

function scrollMessageIntoView(messageId){
  if(!messageId) return;
  const selector = `.message[data-message-id="${CSS.escape(messageId)}"]`;
  const target = document.querySelector(selector);
  if(!target){
    alert(t('original_message_missing') || 'Original message is not loaded yet.');
    return;
  }
  try{ target.scrollIntoView({ behavior:'smooth', block:'center' }); }catch(e){ target.scrollIntoView(); }
  target.classList.add('reply-highlight');
  setTimeout(()=> target.classList.remove('reply-highlight'), 1800);
}

function buildReactionListMarkup(msg){
  const cache = messageReactionsCache[msg.id] || {};
  const entries = Object.entries(cache).filter(([,users])=>Array.isArray(users) && users.length);
  if(!entries.length) return '';
  return entries.map(([emoji, users])=>{
    const safeEmoji = escapeHtml(emoji);
    return `<button class="reaction-pill" data-message-id="${escapeHtmlAttr(msg.id)}" data-emoji="${safeEmoji}" title="${safeEmoji}">${safeEmoji} <span>${users.length}</span></button>`;
  }).join('');
}

function buildReplyLinkMarkup(msg){
  if(!msg || !msg.replyTo) return '';
  const target = getMessageRecord(msg.replyTo);
  const labelText = target?.authorDisplay || target?.author || (t('unknown_user') || 'Unknown user');
  const snippet = target ? formatReplyPreviewSnippet(target.text || '') : '';
  const prefixRaw = t('replying_to_short') || t('replying_to') || 'Replying to';
  const safePrefix = escapeHtml(prefixRaw);
  const safeLabel = escapeHtml(labelText);
  const ariaLabel = `${prefixRaw} ${labelText}`.trim();
  const titleAttr = snippet ? ` title="${escapeHtmlAttr(snippet)}"` : '';
  const ariaAttr = ` aria-label="${escapeHtmlAttr(ariaLabel)}"`;
  return `<button type="button" class="msg-reply-link" data-target-message="${escapeHtmlAttr(msg.replyTo)}"${titleAttr}${ariaAttr}>↩ ${safePrefix} ${safeLabel}</button>`;
}

function shouldGroupMessages(prevMsg, nextMsg){
  if(!prevMsg || !nextMsg) return false;
  if(prevMsg.deleted || nextMsg.deleted) return false;
  if(!prevMsg.author || !nextMsg.author) return false;
  if(prevMsg.author !== nextMsg.author) return false;
  if((prevMsg.roomId || '') !== (nextMsg.roomId || '')) return false;
  if((prevMsg.channel || '') !== (nextMsg.channel || '')) return false;
  const prevTs = Number(prevMsg.ts || 0);
  const nextTs = Number(nextMsg.ts || 0);
  if(!Number.isFinite(prevTs) || !Number.isFinite(nextTs)) return false;
  return Math.abs(nextTs - prevTs) <= MESSAGE_GROUP_WINDOW_MS;
}

function groupMessagesForRender(list){
  const messages = Array.isArray(list) ? list : [];
  const groups = [];
  let current = null;
  for(const msg of messages){
    if(!msg) continue;
    if(!current){
      current = { author: msg.author || '', roomId: msg.roomId || '', channel: msg.channel || '', messages: [msg] };
      groups.push(current);
      continue;
    }
    const last = current.messages[current.messages.length - 1];
    if(shouldGroupMessages(last, msg)){
      current.messages.push(msg);
    }else{
      current = { author: msg.author || '', roomId: msg.roomId || '', channel: msg.channel || '', messages: [msg] };
      groups.push(current);
    }
  }
  return groups;
}

function buildMessageFragmentHtml(msg, user, opts={}){
  const isFirst = !!opts.isFirst;
  cacheMessageReactions(msg);
  storeMessageRecord(msg, user);
  const safeId = escapeHtmlAttr(msg.id || '');
  const safeRoom = escapeHtmlAttr(msg.roomId || '');
  const rawDisplayName = (user && (user.name || user.uuid)) || msg.author || 'user';
  const displayName = escapeHtml(rawDisplayName);
  const timeStr = escapeHtml(formatTimestamp(msg.ts) || '');
  if(msg.deleted){
    const template = t('message_deleted_trace');
    let traceText = '';
    if(template && template.includes('{sender}')){
      traceText = template.replace(/\{sender\}/g, rawDisplayName);
    }else if(template){
      traceText = `${rawDisplayName} ${template}`.trim();
    }else{
      traceText = `${rawDisplayName} deleted a message`;
    }
    return `
      <div class="message message-fragment message-deleted" data-message-id="${safeId}" data-room-id="${safeRoom}">
        <div class="message-deleted-trace">${escapeHtml(traceText)}</div>
      </div>`;
  }
  const attachments = buildAttachmentHtml(msg.attachments);
  const reactionList = buildReactionListMarkup(msg);
  const addReactionLabel = t('add_reaction') || 'Add reaction';
  const replyActionLabel = t('reply') || 'Reply';
  const editActionLabel = t('edit_message') || 'Edit message';
  const deleteActionLabel = t('delete_message') || 'Delete message';
  const replyLink = buildReplyLinkMarkup(msg);
  const replyLinkWrap = replyLink ? `<div class="msg-reply-link-wrap">${replyLink}</div>` : '';
  const canEdit = !!(state.user && msg && state.user.uuid === msg.author);
  const canDelete = canEdit;
  const editedTitle = msg.editedTs ? formatTimestamp(msg.editedTs) : '';
  const editedLabelText = t('edited_label') || '(edited)';
  const editedLabel = msg.edited ? `<span class="msg-edited-label" title="${escapeHtmlAttr(editedTitle || editedLabelText)}">${escapeHtml(editedLabelText)}</span>` : '';
  const actionButtons = [];
  if(canEdit){
    actionButtons.push(`<button class="edit-trigger" data-message-id="${safeId}" title="${escapeHtmlAttr(editActionLabel)}" type="button">✎</button>`);
  }
  if(canDelete){
    actionButtons.push(`<button class="delete-trigger" data-message-id="${safeId}" title="${escapeHtmlAttr(deleteActionLabel)}" type="button">🗑</button>`);
  }
  actionButtons.push(`<button class="reply-trigger" data-message-id="${safeId}" title="${replyActionLabel}" type="button">↩</button>`);
  actionButtons.push(`<button class="reaction-trigger" data-message-id="${safeId}" title="${addReactionLabel}" type="button">ツ</button>`);
  const buttons = actionButtons.join('');
  const metaRight = `<div class="msg-meta-right">
              <div class="msg-action-panel">
                ${buttons}
              </div>
              <div class="msg-time">${timeStr}${editedLabel}</div>
            </div>`;
  const reactionsWrap = `<div class="message-reactions message-reactions-inline" data-message-id="${safeId}">${reactionList}</div>`;
  const messageBody = `<div class="msg-text">${renderMarkdown(msg.text || '')}</div>`;
  if(isFirst){
    const photo = (user && user.profile && user.profile.photo) ? user.profile.photo : '/import/defaultProfile.jpg';
    const safePhoto = escapeHtmlAttr(photo || '/import/defaultProfile.jpg');
    const safeAuthorAttr = escapeHtmlAttr(msg.author || '');
    const safeAlt = escapeHtmlAttr(rawDisplayName);
    return `
      <div class="message message-fragment" data-message-id="${safeId}" data-room-id="${safeRoom}">
        <div class="msg-meta">
          <img class="avatar message-author-avatar" data-uuid="${safeAuthorAttr}" data-room-id="${safeRoom}" src="${safePhoto}" alt="${safeAlt}" onerror="this.style.display='none'"/>
          <div class="msg-author" data-uuid="${safeAuthorAttr}" data-room-id="${safeRoom}">${displayName}</div>
          ${replyLinkWrap}
          ${metaRight}
        </div>
        ${reactionsWrap}
        ${messageBody}
        ${attachments}
      </div>`;
  }
  return `
      <div class="message message-fragment message-continuation" data-message-id="${safeId}" data-room-id="${safeRoom}">
        <div class="msg-meta msg-meta-continuation">
          <div class="msg-continuation-spacer"></div>
          ${replyLinkWrap}
          ${metaRight}
        </div>
        ${reactionsWrap}
        ${messageBody}
        ${attachments}
      </div>`;
}

function buildMessageGroupHtml(messages, user){
  if(!Array.isArray(messages) || !messages.length) return '';
  const first = messages[0];
  const last = messages[messages.length - 1];
  const safeAuthor = escapeHtmlAttr(first.author || '');
  const safeRoom = escapeHtmlAttr(first.roomId || '');
  const safeChannel = escapeHtmlAttr(first.channel || '');
  const safeFirstTs = escapeHtmlAttr(String(first.ts || ''));
  const safeLastTs = escapeHtmlAttr(String(last.ts || ''));
  const safeLastId = escapeHtmlAttr(last.id || '');
  const groupIdSource = first.id || `${first.roomId || 'group'}:${first.channel || ''}:${first.ts || Date.now()}`;
  const safeGroupId = escapeHtmlAttr(groupIdSource);
  const fragments = messages.map((message, idx)=> buildMessageFragmentHtml(message, user, { isFirst: idx === 0 })).join('');
  return `<div class="message-group" data-group-id="${safeGroupId}" data-author="${safeAuthor}" data-room-id="${safeRoom}" data-channel="${safeChannel}" data-first-ts="${safeFirstTs}" data-last-ts="${safeLastTs}" data-last-message-id="${safeLastId}">${fragments}</div>`;
}

function updateChannelWelcomeHeader(chatEl, roomId, channelId, displayName){
  if(!chatEl || !roomId || !channelId) return;
  const paging = ensurePagingEntry(roomId, channelId);
  const existing = chatEl.querySelector('.channel-welcome-header');
  const shouldShow = paging && (paging.hasMore || !paging.hasMore);
  if(!shouldShow){
    if(existing) existing.remove();
    return;
  }
  const loading = !!(paging && paging.hasMore);
  let text = '';
  const isDm = channelId === 'dm';
  const label = displayName || getChannelDisplayName(roomId, channelId) || channelId;
  if(loading){
    text = t('loading_more_messages') || 'loading more messages';
  }else{
    // for DM conversations we do not render a welcome message when fully loaded
    if(!isDm){
      const tmpl = t('welcome_to_channel') || 'Welcome to # {channel}!';
      text = tmpl.replace('{channel}', label);
    }
  }
  if(!text){ if(existing) existing.remove(); return; }
  if(existing){
    existing.classList.toggle('loading', loading);
    existing.innerHTML = `<h2>${escapeHtml(text)}</h2>`;
    return;
  }
  const header = document.createElement('div');
  header.className = 'channel-welcome-header';
  if(loading) header.classList.add('loading');
  header.innerHTML = `<h2>${escapeHtml(text)}</h2>`;
  chatEl.insertAdjacentElement('afterbegin', header);
}

async function renderMessageGroups(containerEl, messages){
  if(!containerEl) return;
  containerEl.innerHTML = '';
  const groups = groupMessagesForRender(messages);
  for(const group of groups){
    let userObj = null;
    try{ if(group.author) userObj = await getUser(group.author); }catch(e){ userObj = null; }
    const html = buildMessageGroupHtml(group.messages, userObj);
    if(html) containerEl.insertAdjacentHTML('beforeend', html);
  }
  attachMiniProfilesBySelector(containerEl, '.message .avatar[data-uuid]');
  attachMiniProfilesBySelector(containerEl, '.msg-author[data-uuid]');
  ensureReactionEventHandlers();
}

async function appendMessageToActiveChat(msg, opts={}){
  const routeName = (location.hash || '').replace('#','') || 'rooms';
  const isDmRoute = routeName === 'messages';
  const chatSelector = isDmRoute ? '#dm-chat' : '#chat';
  const chatEl = document.querySelector(chatSelector);
  if(!chatEl) return false;
  const wasNear = (typeof opts.wasNearBottom === 'boolean') ? opts.wasNearBottom : isNearBottom(chatEl);
  let userObj = null;
  try{ if(msg.author) userObj = await getUser(msg.author); }catch(e){ userObj = null; }
  const lastGroup = chatEl.querySelector('.message-group:last-of-type');
  const tsNum = Number(msg.ts || 0);
  let appended = false;
  if(lastGroup && !msg.deleted){
    const lastGroupLastId = lastGroup.dataset.lastMessageId || '';
    const lastGroupRecord = lastGroupLastId ? getMessageRecord(lastGroupLastId) : null;
    if(lastGroupRecord && lastGroupRecord.deleted){
      // skip appending to a group whose most recent message has been deleted
    }else{
    const lastAuthor = lastGroup.dataset.author || '';
    const lastRoom = lastGroup.dataset.roomId || '';
    const lastChannel = lastGroup.dataset.channel || '';
    const lastTs = Number(lastGroup.dataset.lastTs || '0');
    if(lastAuthor === (msg.author || '') && lastRoom === (msg.roomId || '') && lastChannel === (msg.channel || '') && Number.isFinite(tsNum) && Number.isFinite(lastTs) && Math.abs(tsNum - lastTs) <= MESSAGE_GROUP_WINDOW_MS){
      const fragmentHtml = buildMessageFragmentHtml(msg, userObj, { isFirst: false });
      if(fragmentHtml){
        const temp = document.createElement('div');
        temp.innerHTML = fragmentHtml.trim();
        const fragmentEl = temp.firstElementChild;
        if(fragmentEl){
          lastGroup.appendChild(fragmentEl);
          lastGroup.dataset.lastTs = String(tsNum);
          lastGroup.dataset.lastMessageId = msg.id || '';
          appended = true;
        }
      }
    }
    }
  }
  if(!appended){
    const groupHtml = buildMessageGroupHtml([msg], userObj);
    if(groupHtml){ chatEl.insertAdjacentHTML('beforeend', groupHtml); }
  }
  if(getAutoScroll() && wasNear){ maybeScroll(chatEl); }
  ensureReactionEventHandlers();
  attachMiniProfilesBySelector(chatEl, '.message .avatar[data-uuid]');
  attachMiniProfilesBySelector(chatEl, '.msg-author[data-uuid]');
  return true;
}

function ensureReactionEventHandlers(){
  if(reactionHandlersBound) return;
  document.addEventListener('click', handleReactionDocumentClick);
  document.addEventListener('click', handleReplyLinkClick);
  window.addEventListener('scroll', (ev)=>{
    if(activeEmojiPicker && activeEmojiPicker.contains(ev.target)) return;
    if(activeReactionTooltip && activeReactionTooltip.contains(ev.target)) return;
    closeEmojiPicker();
    closeReactionTooltip();
  }, true);
  window.addEventListener('resize', ()=>{ closeEmojiPicker(); closeReactionTooltip(); });
  reactionHandlersBound = true;
}

function handleReactionDocumentClick(ev){
  const editAction = ev.target.closest('.edit-trigger');
  if(editAction){
    ev.preventDefault();
    closeEmojiPicker();
    closeReactionTooltip();
    const messageId = editAction.dataset.messageId;
    if(messageId) openMessageEditModal(messageId);
    return;
  }
  const deleteAction = ev.target.closest('.delete-trigger');
  if(deleteAction){
    ev.preventDefault();
    closeEmojiPicker();
    closeReactionTooltip();
    const messageId = deleteAction.dataset.messageId;
    if(messageId) openMessageDeleteModal(messageId);
    return;
  }
  const replyAction = ev.target.closest('.reply-trigger');
  if(replyAction){
    ev.preventDefault();
    const messageId = replyAction.dataset.messageId;
    if(messageId) startReplyToMessage(messageId);
    return;
  }
  const trigger = ev.target.closest('.reaction-trigger');
  if(trigger){
    ev.preventDefault();
    const messageId = trigger.dataset.messageId;
    if(messageId) openEmojiPickerForMessage(messageId, trigger);
    return;
  }
  const pill = ev.target.closest('.reaction-pill');
  if(pill){
    ev.preventDefault();
    const messageId = pill.dataset.messageId;
    const emoji = pill.dataset.emoji;
    if(messageId && emoji) openReactionTooltip(messageId, emoji, pill);
    return;
  }
  if(activeEmojiPicker && !activeEmojiPicker.contains(ev.target)){ closeEmojiPicker(); }
  if(activeReactionTooltip && !activeReactionTooltip.contains(ev.target)){ closeReactionTooltip(); }
}

function closeMessageEditModal(){
  popupCloseMessageEditModal();
}

function closeMessageActionModal(){
  popupCloseMessageActionModal();
}

function closeFriendActionModal(){
  popupCloseFriendActionModal();
}

function openFriendActionModal(friendUuid){
  popupOpenFriendActionModal(friendUuid);
}

function openMessageActionModal(messageId){
  popupOpenMessageActionModal(messageId);
}

function openMessageEditModal(messageId){
  popupOpenMessageEditModal(messageId);
}

function closeMessageDeleteModal(){
  popupCloseMessageDeleteModal();
}

function openMessageDeleteModal(messageId){
  popupOpenMessageDeleteModal(messageId);
}

function getActiveRouteName(){
  return (location.hash || '').replace('#','') || 'rooms';
}

function conversationAcceptsFileDrop(){
  if(!state.user) return false;
  const routeName = getActiveRouteName();
  if(routeName === 'rooms'){
    return !!(state.activeRoomId && state.activeChannel);
  }
  if(routeName === 'messages'){
    return !!getRenderMessagesSelected();
  }
  return false;
}

function setupGlobalFileDrop(){
  if(fileDropHandlersBound) return;
  window.addEventListener('dragover', handleGlobalDragOver);
  window.addEventListener('drop', handleGlobalDrop);
  fileDropHandlersBound = true;
}

function handleGlobalDragOver(ev){
  const types = Array.from(ev?.dataTransfer?.types || []);
  if(!types.includes('Files')) return;
  if(!conversationAcceptsFileDrop()) return;
  ev.preventDefault();
  ev.dataTransfer.dropEffect = 'copy';
}

async function handleGlobalDrop(ev){
  if(!conversationAcceptsFileDrop()) return;
  const dt = ev.dataTransfer;
  if(!dt) return;
  const files = Array.from(dt.files || []);
  if(!files.length) return;
  const file = files[0];
  if(!file) return;
  ev.preventDefault();
  ev.stopPropagation();
  const routeName = getActiveRouteName();
  try{
    if(routeName === 'rooms'){
      await handleRoomFileUpload(file);
    }else if(routeName === 'messages'){
      await handleDmFileUpload(file);
    }
  }catch(e){
    console.warn('file drop failed', e);
  }
}

async function handleRoomFileUpload(file, textareaEl){
  if(!file) return;
  if(!state.activeRoomId || !state.activeChannel) return;
  try{
    const uploaded = await uploadFile(file);
    if(!uploaded || !uploaded.url) throw new Error('upload failed');
    const url = uploaded.url || '';
    const name = file.name || uploaded.name || 'file';
    const type = uploaded.type || file.type || '';
    const isVid = /^(video\/)/.test(type) || /\.(mp4|webm|ogg)(\?.*)?$/i.test(name);
    const isImg = /^(image\/)/.test(type) || /\.(png|jpe?g|gif|webp|bmp|svg)(\?.*)?$/i.test(name);
    const ta = textareaEl || document.getElementById('msg-input');
    if(ta){
      if(isImg || isVid){
        insertAtCursor(ta, `\n![${escapeHtml(name)}](${url})\n`);
      }else{
        insertAtCursor(ta, `\n[${escapeHtml(name)}](${url})\n`);
      }
      ta.focus();
    }
  }catch(err){
    alert('upload failed');
  }
}

async function applyMessageUpdateLocal(msg){
  if(!msg || !msg.id) return;
  if(popupIsMessageDeleteModalOpenFor(msg.id)){
    closeMessageDeleteModal();
  }
  if(popupIsMessageActionModalOpenFor(msg.id)){
    closeMessageActionModal();
  }
  if(!msg.reactions || typeof msg.reactions !== 'object') msg.reactions = {};
  if(!Array.isArray(state.messages)) state.messages = [];
  let updated = false;
  state.messages = state.messages.map(existing=>{
    if(existing && existing.id === msg.id){
      updated = true;
      return Object.assign({}, existing, msg);
    }
    return existing;
  });
  if(!updated){
    state.messages = state.messages.concat([msg]);
  }
  let user = null;
  try{ if(msg.author) user = await getUser(msg.author); }catch(e){ user = null; }
  cacheMessageReactions(msg);
  storeMessageRecord(msg, user);
  await rerenderMessageInDom(msg, user);
}

async function rerenderMessageInDom(msg, user){
  if(!msg || !msg.id) return;
  try{
    const selector = `.message-fragment[data-message-id="${CSS.escape(msg.id)}"]`;
    const existing = document.querySelector(selector);
    if(!existing) return;
    const groupEl = existing.closest('.message-group');
    const isFirst = !!(groupEl && existing === groupEl.querySelector('.message-fragment'));
    const html = buildMessageFragmentHtml(msg, user, { isFirst });
    const temp = document.createElement('div');
    temp.innerHTML = html.trim();
    const next = temp.firstElementChild;
    if(next){
      existing.replaceWith(next);
      if(groupEl){
        const fragments = Array.from(groupEl.querySelectorAll('.message-fragment'));
        if(fragments.length){
          const firstFragment = fragments[0];
          const lastFragment = fragments[fragments.length - 1];
          if(firstFragment){
            const firstMsg = getMessageRecord(firstFragment.dataset.messageId);
            if(firstMsg){
              groupEl.dataset.author = firstMsg.author || '';
              groupEl.dataset.roomId = firstMsg.roomId || '';
              groupEl.dataset.channel = firstMsg.channel || '';
              groupEl.dataset.firstTs = String(firstMsg.ts || '');
            }
          }
          if(lastFragment){
            const lastMsg = getMessageRecord(lastFragment.dataset.messageId);
            if(lastMsg){
              groupEl.dataset.lastTs = String(lastMsg.ts || '');
              groupEl.dataset.lastMessageId = lastMsg.id || '';
            }
          }
        }
      }
    }
  }catch(e){ console.warn('rerender message failed', e); }
}

function closeEmojiPicker(){
  if(activeEmojiPicker){ activeEmojiPicker.remove(); activeEmojiPicker = null; }
}

// Recent emojis support for the emoji picker
const EMOJI_RECENTS_KEY = 'emoji_recents_v1';
const EMOJI_RECENTS_MAX = 24; // fits 4 rows in 6-column grid

function getRecentEmojis(){
  try{
    const raw = localStorage.getItem(EMOJI_RECENTS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter(e=>typeof e === 'string') : [];
  }catch{ return []; }
}

function addRecentEmoji(emoji){
  if(typeof emoji !== 'string' || !emoji) return;
  try{
    const list = getRecentEmojis();
    const next = [emoji, ...list.filter(e=>e !== emoji)].slice(0, EMOJI_RECENTS_MAX);
    localStorage.setItem(EMOJI_RECENTS_KEY, JSON.stringify(next));
  }catch{/* ignore */}
}

function getEmojiCategoriesWithRecents(){
  const recents = getRecentEmojis();
  // Always include Recents at the top; render empty state if none
  const recentsCat = { id: 'recents', label: 'Recents', emojis: recents };
  return [recentsCat, ...EMOJI_CATEGORIES];
}

function openEmojiPickerForMessage(messageId, anchorEl){
  if(!messageId || !anchorEl) return;
  if(activeEmojiPicker && activeEmojiPicker.dataset.messageId === messageId){
    closeEmojiPicker();
    return;
  }
  closeEmojiPicker();
  closeReactionTooltip();
  const panel = document.createElement('div');
  panel.className = 'emoji-picker-panel';
  panel.dataset.messageId = messageId;
  const categoriesCol = document.createElement('div');
  categoriesCol.className = 'emoji-picker-categories';
  const cats = getEmojiCategoriesWithRecents();
  // Default to Recents if available
  if(getRecentEmojis().length > 0) activeEmojiPickerCategory = 'recents';
  cats.forEach(cat=>{
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'emoji-cat-btn' + (cat.id === activeEmojiPickerCategory ? ' active' : '');
    btn.dataset.cat = cat.id;
    // Localise category label if translation exists, fallback to provided label
    const labelKey = `emoji_category_${cat.id}`;
    btn.textContent = (typeof t === 'function' && t(labelKey)) ? t(labelKey) : cat.label;
    categoriesCol.appendChild(btn);
  });
  const grid = document.createElement('div');
  grid.className = 'emoji-picker-grid';
  panel.appendChild(categoriesCol);
  panel.appendChild(grid);
  panel.addEventListener('click', (ev)=>{
    ev.stopPropagation();
    const catBtn = ev.target.closest('.emoji-cat-btn');
    if(catBtn){
      setEmojiPickerCategory(panel, grid, catBtn.dataset.cat);
      return;
    }
    const emojiBtn = ev.target.closest('.emoji-btn');
    if(emojiBtn){
      handleEmojiSelection(messageId, emojiBtn.dataset.emoji);
    }
  });
  document.body.appendChild(panel);
  renderEmojiGrid(grid, activeEmojiPickerCategory);
  positionFloatingPanel(panel, anchorEl, 'below-right');
  activeEmojiPicker = panel;
}

function setEmojiPickerCategory(panel, grid, categoryId){
  const valid = categoryId === 'recents' || EMOJI_CATEGORIES.some(cat=>cat.id===categoryId);
  activeEmojiPickerCategory = valid ? categoryId : EMOJI_CATEGORIES[0].id;
  panel.querySelectorAll('.emoji-cat-btn').forEach(btn=>{
    btn.classList.toggle('active', btn.dataset.cat === activeEmojiPickerCategory);
  });
  renderEmojiGrid(grid, activeEmojiPickerCategory);
}

function renderEmojiGrid(grid, categoryId){
  if(categoryId === 'recents'){
    const recents = getRecentEmojis();
    if(!recents.length){
      const empty = (typeof t === 'function' && t('emoji_recents_empty')) ? t('emoji_recents_empty') : 'No recent emojis yet';
      grid.innerHTML = `<div class="reaction-tooltip-empty">${escapeHtml(empty)}</div>`;
    }else{
      grid.innerHTML = recents.map(emoji=>`<button type="button" class="emoji-btn" data-emoji="${escapeHtmlAttr(emoji)}">${emoji}</button>`).join('');
    }
    return;
  }
  const category = EMOJI_CATEGORIES.find(cat=>cat.id===categoryId) || EMOJI_CATEGORIES[0];
  grid.innerHTML = category.emojis.map(emoji=>`<button type="button" class="emoji-btn" data-emoji="${escapeHtmlAttr(emoji)}">${emoji}</button>`).join('');
}

function handleEmojiSelection(messageId, emoji){
  if(!messageId || !emoji || !state.user) return;
  // track as recent emoji selection
  addRecentEmoji(emoji);
  const current = messageReactionsCache[messageId] && messageReactionsCache[messageId][emoji] ? messageReactionsCache[messageId][emoji] : [];
  const already = current.includes(state.user.uuid);
  sendReactionUpdate(messageId, emoji, already ? 'remove' : 'add');
  closeEmojiPicker();
  if(popupIsMessageActionModalOpenFor(messageId)){
    closeMessageActionModal();
  }
}

async function sendReactionUpdate(messageId, emoji, action){
  try{
    if(socket && socket.connected){
      socket.emit('reaction', { messageId, emoji, action });
    }else{
      const res = await api(`/messages/${encodeURIComponent(messageId)}/reactions`, 'POST', { emoji, action });
      if(res && res.reaction){ applyReactionUpdateLocal(res.reaction); }
    }
  }catch(e){ alert((t('reaction_failed') || 'Reaction update failed')); }
}

function closeReactionTooltip(){
  if(activeReactionTooltip){ activeReactionTooltip.remove(); activeReactionTooltip = null; }
}

function openReactionTooltip(messageId, emoji, anchorEl){
  if(!messageId || !emoji || !anchorEl) return;
  if(activeReactionTooltip && activeReactionTooltip.dataset.messageId === messageId && activeReactionTooltip.dataset.emoji === emoji){
    closeReactionTooltip();
    return;
  }
  closeReactionTooltip();
  closeEmojiPicker();
  const tooltip = document.createElement('div');
  tooltip.className = 'reaction-tooltip';
  tooltip.dataset.messageId = messageId;
  tooltip.dataset.emoji = emoji;
  tooltip.textContent = t('loading') || 'Loading...';
  document.body.appendChild(tooltip);
  positionFloatingPanel(tooltip, anchorEl, 'above-center');
  tooltip.addEventListener('click', (ev)=>{
    const replyBtn = ev.target.closest('.reaction-reply-btn');
    if(replyBtn){ ev.preventDefault(); startReplyToMessage(messageId); }
  });
  activeReactionTooltip = tooltip;
  refreshReactionTooltipContent(tooltip, messageId, emoji);
}

async function refreshReactionTooltipContent(tooltipEl, messageId, emoji){
  if(!tooltipEl) return;
  const users = (messageReactionsCache[messageId] && messageReactionsCache[messageId][emoji]) || [];
  const replyLabel = t('reply') || 'Reply';
  const actionsHtml = `<div class="reaction-tooltip-actions"><button type="button" class="reaction-reply-btn">${replyLabel}</button></div>`;
  if(!users.length){
    tooltipEl.innerHTML = `<div class="reaction-tooltip-header">${emoji}</div><div class="reaction-tooltip-empty">${t('no_reactions') || 'No reactions yet'}</div>${actionsHtml}`;
    return;
  }
  const records = await Promise.all(users.map(async uid=>{
    try{
      const u = await getUser(uid);
      const name = escapeHtml((u && (u.name || u.uuid)) || uid);
      const photo = escapeHtmlAttr((u && u.profile && u.profile.photo) ? u.profile.photo : '/import/defaultProfile.jpg');
      return { name, photo };
    }catch(e){
      return { name: escapeHtml(uid), photo: escapeHtmlAttr('/import/defaultProfile.jpg') };
    }
  }));
  tooltipEl.innerHTML = `<div class="reaction-tooltip-header">${emoji}</div><ul class="reaction-tooltip-list">${records.map(record=>`<li><img src="${record.photo}" alt="${record.name}"/><span>${record.name}</span></li>`).join('')}</ul>${actionsHtml}`;
}

function positionFloatingPanel(panel, anchorEl, placement){
  if(!panel || !anchorEl) return;
  panel.style.position = 'absolute';
  panel.style.zIndex = 9999;
  const rect = anchorEl.getBoundingClientRect();
  const panelRect = panel.getBoundingClientRect();
  let top;
  let left;
  if(placement === 'above-center'){
    top = window.scrollY + rect.top - panelRect.height - 8;
    left = window.scrollX + rect.left + (rect.width/2) - (panelRect.width/2);
  }else{
    top = window.scrollY + rect.bottom + 8;
    left = window.scrollX + rect.right - panelRect.width;
  }
  const maxLeft = window.scrollX + document.documentElement.clientWidth - panelRect.width - 8;
  left = Math.min(Math.max(window.scrollX + 8, left), maxLeft);
  if(placement === 'above-center' && top < window.scrollY + 8){
    top = window.scrollY + rect.bottom + 8;
  }
  const maxTop = window.scrollY + document.documentElement.clientHeight - panelRect.height - 8;
  top = Math.min(Math.max(window.scrollY + 8, top), maxTop);
  panel.style.left = `${left}px`;
  panel.style.top = `${top}px`;
}

function applyReactionUpdateLocal(data){
  if(!data || !data.messageId) return;
  const { messageId, emoji, users = [] } = data;
  if(!messageReactionsCache[messageId]) messageReactionsCache[messageId] = {};
  if(users.length){ messageReactionsCache[messageId][emoji] = users.slice(); }
  else { delete messageReactionsCache[messageId][emoji]; }
  const msg = (state.messages || []).find(m=>m.id === messageId);
  if(msg){
    msg.reactions = msg.reactions || {};
    if(users.length) msg.reactions[emoji] = users.slice();
    else delete msg.reactions[emoji];
  }
  const cached = getMessageRecord(messageId);
  if(cached){
    cached.reactions = cached.reactions || {};
    if(users.length) cached.reactions[emoji] = users.slice();
    else delete cached.reactions[emoji];
  }
  updateReactionDisplay(messageId);
  if(activeReactionTooltip && activeReactionTooltip.dataset && activeReactionTooltip.dataset.messageId === messageId && activeReactionTooltip.dataset.emoji === emoji){
    refreshReactionTooltipContent(activeReactionTooltip, messageId, emoji);
  }
}

function updateReactionDisplay(messageId){
  const selector = `.message[data-message-id="${CSS.escape(messageId)}"]`;
  const messageEl = document.querySelector(selector);
  if(!messageEl) return;
  const container = messageEl.querySelector('.message-reactions');
  if(!container) return;
  const tmp = { id: messageId, reactions: messageReactionsCache[messageId] || {} };
  container.innerHTML = buildReactionListMarkup(tmp);
}


function updateRoomBadge(roomId){
  if(!roomId) return;
  const count = state.unread[roomId]||0;
  // find room element in left panel and update/create badge
  const roomEl = document.querySelector(`.room[data-id="${roomId}"]`);
  if(!roomEl) return;
  let badge = roomEl.querySelector('.room-unread');
  if(count <= 0){ if(badge) badge.remove(); return; }
  if(!badge){ badge = document.createElement('span'); badge.className = 'room-unread'; roomEl.appendChild(badge); }
  badge.textContent = String(count);
}

function updateChannelBadges(roomId){
  // Update channel list unread indicators without full re-render
  if(!roomId) return;
  const channelElements = document.querySelectorAll('.channel[data-channel]');
  channelElements.forEach(chEl => {
    const channelId = chEl.dataset.channel;
    if(!channelId) return;
    const key = roomId + '::' + channelId;
    const hasUnread = (state.unreadChannels[key]||0) > 0;
    const label = getChannelDisplayName(roomId, channelId) || channelId;
    if(hasUnread){
      chEl.classList.add('unread');
      chEl.textContent = `- ${label} -`;
    }else{
      chEl.classList.remove('unread');
      chEl.textContent = `# ${label}`;
    }
  });
}

// helper to create a deterministic DM room identifier (used for finding DM rooms)
function dmKey(a,b){
  if(!a||!b) return null;
  return [a,b].sort().join(':');
}

// Messages page: left friends list, right chat area. Reuses rooms/messages APIs.
async function renderMessages(el){
  return renderMessagesPage(el);
}

async function renderLogin(el){
  el.innerHTML = `
    <div class="window">
      <h3>${t('login')}</h3>
      <div style="margin-top:6px"><label>${t('uuid')}</label></div>
  <div><input id="login-uuid" class="amethyst-input"/></div>
      <div style="margin-top:8px"><label>${t('password')}</label></div>
  <div><input id="login-pass" class="amethyst-input" type="password"/></div>
      <div style="margin-top:8px"><button id="do-login" class="btn">${t('login')}</button> <button id="to-register" class="btn">${t('create_account')}</button></div>
      <div id="login-msg" class="msg"></div>
    </div>
  `;
  // insert language selector directly under the auth window (right aligned)
  const langHtml = `<div style="text-align:right;margin-top:8px"><select id="page-lang" class="amethyst-input"><option value=\"en\">🇨🇦 English</option><option value=\"ja\">🇯🇵 日本語</option><option value=\"zh\">🇨🇳 简体中文</option><option value=\"tl\">🇵🇭 Tagalog</option></select></div>`;
  el.insertAdjacentHTML('beforeend', langHtml);
  const pageLangEl = qs('#page-lang'); if(pageLangEl){ pageLangEl.value = getLang(); pageLangEl.addEventListener('change', (e)=>{ setLang(e.target.value); initI18n().then(()=>renderRoute()); }); }
  document.getElementById('do-login').addEventListener('click', async ()=>{
    const uuid = qs('#login-uuid').value.trim();
    const pass = qs('#login-pass').value;
    const lang = qs('#page-lang').value;
    setLang(lang);
    try{
      // optional pre-check to give clearer message before password attempt
      try{
        if(uuid){
          const chk = await fetch('/api/uuid-exists/'+encodeURIComponent(uuid));
          if(chk.ok){
            const data = await chk.json();
            if(!data.exists){ qs('#login-msg').textContent = 'UUID not found'; return; }
          }
        }
      }catch(e){ /* ignore pre-check errors */ }
  const tzPayloadForLogin = getClientTimezonePayload();
  const r = await api('/login','POST', Object.assign({ uuid, password: pass, lang }, tzPayloadForLogin));
  state.token = r.token;
  cacheOwnProfile(r.user);
  try{ updateTopUserCenter(); }catch(e){}
  state.messagePaging = {};
  state.messages = normalizeMessages(r.messages || []);
  rebuildDmLastActivity();
  scheduleRecentMessagesCachePersist();
  applyUnreadSummary(r.unread);
  // persist token for autologin
  try{ localStorage.setItem('sessionToken', r.token); }catch(e){}
      // apply theme: prefer local choice to avoid overriding newly selected themes (e.g., pico/lavender)
  const allowedThemes = new Set(['light','dark','forest','pico','lavender','cheeto','tropical'/*,'deep-ocean'*/,'crimson','haxx0r','lesbian','mlm']);
      const localTheme = getTheme();
      const serverTheme = (r.user && r.user.theme) ? r.user.theme : null;
  let themeChoice = (localTheme && allowedThemes.has(localTheme)) ? localTheme
        : (serverTheme && allowedThemes.has(serverTheme)) ? serverTheme
        : (localTheme || serverTheme || 'lavender');
      setTheme(themeChoice); applyTheme(themeChoice);
      // if server has a different theme saved, update it asynchronously to match local preference
      if(serverTheme !== themeChoice && allowedThemes.has(themeChoice)){
        try{ api('/settings','POST',{ theme: themeChoice }); }catch(e){}
      }
      // initialize members panel preference after login (use per-user key)
      try{ state.showMembersPanel = getMembersPanelPref(); }catch(e){}
      // establish websocket connection and then go to rooms
      connectSocket(state.token);
      // report client timezone to server so others can see it
      try{
        const tzPayloadForSettings = getClientTimezonePayload();
        if(Object.keys(tzPayloadForSettings).length){ api('/settings','POST', tzPayloadForSettings).catch(()=>{}); }
      }catch(e){}
      // after successful login, go to stored post-login route (if any) or default to rooms
      const post = (function(){ try{ return sessionStorage.getItem('post_login_route'); }catch(e){ return null; } })();
      try{ sessionStorage.removeItem('post_login_route'); }catch(e){}
      location.hash = post || '#rooms';
      renderRoute();
      refreshFriendInviteIndicator();
    }catch(e){
      const msg = e && e.error ? e.error : t('incorrect_login');
      // map backend error codes to clearer messages
      const map = {
        'uuid not found': 'UUID not found',
        'incorrect password': 'Incorrect password',
        'missing uuid/password': 'Enter UUID and password',
        'login failed': 'Login failed (server error)'
      };
      qs('#login-msg').textContent = map[msg] || msg;
    }
  });
  document.getElementById('to-register').addEventListener('click', ()=>{ location.hash = '#register'; renderRoute(); });
}

async function renderRegister(el){
  el.innerHTML = `
    <div class="window">
      <h3>${t('create_account')}</h3>
      <div style="display:flex;justify-content:space-between;align-items:center">
        <label>${t('uuid')}</label>
        <div class="input-hint">${t('hint_uuid')}</div>
      </div>
  <div><input id="reg-uuid" class="amethyst-input"/></div>

      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px">
        <label>Username</label>
        <div class="input-hint">${t('hint_username')}</div>
      </div>
  <div><input id="reg-name" class="amethyst-input"/></div>

      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px">
        <label>${t('password')}</label>
        <div class="input-hint">${t('hint_password')}</div>
      </div>
  <div><input id="reg-pass" class="amethyst-input" type="password"/></div>

      <div style="margin-top:8px"><button id="do-register" class="btn">${t('create')}</button> <button id="to-login" class="btn">${t('login')}</button></div>
      <div id="reg-msg" class="msg"></div>
    </div>
  `;
  // insert language selector directly under the auth window (right aligned)
  const langHtml = `<div style="text-align:right;margin-top:8px"><select id="page-lang" class="amethyst-input"><option value=\"en\">🇨🇦 English</option><option value=\"ja\">🇯🇵 日本語</option><option value=\"zh\">🇨🇳 简体中文</option><option value=\"tl\">🇵🇭 Tagalog</option></select></div>`;
  el.insertAdjacentHTML('beforeend', langHtml);
  const pageLangEl = qs('#page-lang'); if(pageLangEl){ pageLangEl.value = getLang(); pageLangEl.addEventListener('change', (e)=>{ setLang(e.target.value); initI18n().then(()=>renderRoute()); }); }
  document.getElementById('do-register').addEventListener('click', async ()=>{
    const name = qs('#reg-name').value; const uuid = qs('#reg-uuid').value; const pass = qs('#reg-pass').value; const lang = qs('#page-lang').value;
    setLang(lang);
  // client-side validation: password must be at least 1 character
  if(!pass || pass.length < 1){ qs('#reg-msg').textContent = t('password_too_short'); return; }
    try{ await api('/register','POST',{ name, uuid, password: pass, lang }); qs('#reg-msg').textContent=t('created'); location.hash = '#login'; setTimeout(()=>renderRoute(),800);
  }catch(e){ qs('#reg-msg').textContent = (e && e.error) ? t(e.error) : (e && e.error) || 'error'; }
  });
  document.getElementById('to-login').addEventListener('click', ()=>{ location.hash = '#login'; renderRoute(); });
}

async function renderRooms(el){
  return renderRoomsPage(el);
}

async function renderBlogs(el){
  return renderBlogsPage(el);
}

// Blog creation page with title, markdown text, and inline image upload (inserts image markdown with data URL)
async function renderBlogNew(el){
  return renderBlogNewPage(el);
}

// helper to insert text at cursor position in a textarea/input
function insertAtCursor(el, text){
  try{
    const start = el.selectionStart || 0; const end = el.selectionEnd || 0; const val = el.value || '';
    el.value = val.slice(0,start) + text + val.slice(end);
    const pos = start + text.length; el.selectionStart = el.selectionEnd = pos; el.focus();
  }catch(e){ el.value += text; }
}

async function renderMySpace(el){
  return renderMySpacePage(el);
}

async function renderMySpaceEdit(el){
  return renderMySpaceEditPage(el);
}

async function renderFriends(el){
  return renderFriendsPage(el);
}

// Read-only MySpace-like profile page for arbitrary user UUID
async function renderUserProfile(el, userUuid){
  if(!state.user) return el.innerHTML = '<p>Please login</p>';
  try{
    // make profile page scrollable
    try{ document.getElementById('main').classList.add('myspace-view-scroll'); }catch(e){}
    const u = await getUser(userUuid);
    let profileRoomContext = '';
    try{
      const backTo = sessionStorage.getItem('profile_back') || '';
      profileRoomContext = backTo === '#rooms' ? (sessionStorage.getItem('profile_room_context') || '') : '';
    }catch(e){ profileRoomContext = ''; }
    const targetFriends = Array.isArray(u.friends) ? u.friends.slice() : [];
    let myFriends = Array.isArray(state.user?.friends) ? state.user.friends.slice() : [];
    try{
      const fr = await api('/friends','GET');
      myFriends = fr?.friends || [];
    }catch(e){}
    const isOwnProfile = u.uuid === state.user?.uuid;
    const isFriend = myFriends.includes(u.uuid);
    const profileActionLabel = isFriend ? escapeHtml(t('message_button') || 'Message') : escapeHtml(t('send_request') || 'Send Friend Request');
    el.innerHTML = renderMobileProfilePage(u, {
      actionMarkup: `<button id="back-from-user" class="btn myspace-back-float">${escapeHtml(t('back'))}</button>`,
      profileActionMarkup: !isOwnProfile ? `<button id="user-profile-primary-action" class="btn" type="button">${profileActionLabel}</button>` : '',
      rolesPanelMarkup: renderMobileProfileRolesPanel(u, profileRoomContext),
      friendsListId: 'user-profile-friends-list',
      friendsCount: targetFriends.length
    });
    wireMobileProfileFriendsPanel(el);
    // ensure live updater is running
    initLiveTzUpdater();
    const backBtn = document.getElementById('back-from-user');
    if(backBtn){
      backBtn.addEventListener('click', ()=>{
        const backTo = (function(){ try{ return sessionStorage.getItem('profile_back') || '#rooms'; }catch(e){ return '#rooms'; }})();
        try{ sessionStorage.removeItem('profile_back'); }catch(e){}
        try{ sessionStorage.removeItem('profile_room_context'); }catch(e){}
        location.hash = backTo;
        renderRoute();
      });
    }
    const profileActionBtn = document.getElementById('user-profile-primary-action');
    if(profileActionBtn){
      profileActionBtn.addEventListener('click', async ()=>{
        if(isFriend){
          setRenderMessagesSelected(u.uuid);
          setMobileMessagesView('chat');
          location.hash = '#messages';
          renderRoute();
          return;
        }
        profileActionBtn.disabled = true;
        try{
          await api('/friends/request','POST',{ to: u.uuid });
          await refreshFriendInviteIndicator();
        }catch(e){
          profileActionBtn.disabled = false;
          alert(e?.error || 'failed');
        }
      });
    }
    try{ updateProfilePresenceDisplays(); }catch(e){}
    populateFriendPreviewList('#user-profile-friends-list', targetFriends, Math.max(targetFriends.length, 6));
  }catch(e){ el.innerHTML = '<div class="window"><p>Failed to load profile.</p></div>'; }
}

function normalizeFriendId(entry){
  if(!entry) return null;
  if(typeof entry === 'string') return entry;
  if(typeof entry === 'object'){
    if(entry.uuid) return entry.uuid;
    if(entry.id) return entry.id;
  }
  return null;
}

function populateFriendPreviewList(selector, friendUuids, limit=6){
  const listEl = typeof selector === 'string' ? document.querySelector(selector) : selector;
  if(!listEl) return;
  const entries = Array.isArray(friendUuids) ? friendUuids.map(normalizeFriendId).filter(Boolean) : [];
  if(!entries.length){
    listEl.innerHTML = `<div class="myspace-friend-pill-empty">${escapeHtml(t('no_friends') || 'No friends yet')}</div>`;
    return;
  }
  const trimmed = entries.slice(0, limit);
  listEl.innerHTML = trimmed.map(uuid=>`
    <div class="friend myspace-friend-preview" data-uuid="${escapeHtml(uuid)}">
      <img class="avatar" src="/import/defaultProfile.jpg" alt="avatar"/>
      <div class="friend-meta">
        <span class="friend-name">${escapeHtml(uuid)}</span>
        <span class="friend-status"></span>
      </div>
    </div>
  `).join('');
  listEl.querySelectorAll('.myspace-friend-preview').forEach(item => {
    const uuid = item.dataset.uuid;
    if(!uuid) return;
    attachMiniProfileHover(item, uuid);
    (async ()=>{
      try{
        const user = await getUser(uuid);
        const img = item.querySelector('.avatar'); if(img) img.src = user.profile?.photo || '/import/defaultProfile.jpg';
        const nameEl = item.querySelector('.friend-name'); if(nameEl) nameEl.textContent = user.name || user.uuid;
        const statusEl = item.querySelector('.friend-status'); if(statusEl) setFriendStatusText(statusEl, user.status || '');
        applyFriendNameplate(item, user);
      }catch(e){ /* ignore individual friend fetch errors */ }
    })();
  });
}

async function renderSettings(el){
  return renderSettingsPage(el);
}

window.addEventListener('load', init);

// Create Room page with name/channels/admins and a Create button
async function renderRoomNew(el){
  if(!state.user) return el.innerHTML = '<p>Please login</p>';
  el.innerHTML = `
    <div class="window">
      <h3>${t('create_room')}</h3>
      <div class="row" style="margin-top:8px">
        <label style="display:block;margin-bottom:4px">${t('room_name')}</label>
  <input id="new-room-name" class="amethyst-input" style="width:100%" placeholder="${t('room_name')}" />
      </div>
      <div class="row" style="margin-top:8px">
        <label style="display:block;margin-bottom:4px">${t('channels_label')}</label>
  <input id="new-room-channels" class="amethyst-input" style="width:100%" placeholder="general,memes" />
        <div class="input-hint">${t('hint_channels')||''}</div>
      </div>
      <div style="margin-top:12px;display:flex;gap:8px">
        <button id="new-room-create" class="btn">${t('create')}</button>
        <button id="new-room-back" class="btn">${t('back')}</button>
      </div>
    </div>
  `;
  const btnCreate = qs('#new-room-create');
  const btnBack = qs('#new-room-back');
  btnBack?.addEventListener('click', ()=>{ location.hash = '#rooms'; renderRoute(); });
  btnCreate?.addEventListener('click', async ()=>{
    const name = (qs('#new-room-name')?.value||'').trim();
    const chStr = (qs('#new-room-channels')?.value||'').trim();
    if(!name){ alert(t('room_name')); return; }
    const channels = chStr ? chStr.split(',').map(s=>s.trim()).filter(Boolean) : [];
    // validate: no spaces in channel names
    const hasSpace = channels.some(c=>/\s/.test(c));
    if(hasSpace){ alert(t('hint_channels')); return; }
    try{
      await api('/rooms','POST',{ name, channels });
      location.hash = '#rooms';
      renderRoute();
    }catch(e){ alert(e.error||'err'); }
  });
}
