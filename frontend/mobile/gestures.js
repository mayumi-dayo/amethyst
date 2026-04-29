import { setMobileMessagesView } from '/mobile/animationcontroller.mobile.js';

const SWIPE_MIN_DISTANCE_PX = 60;
const SWIPE_MAX_OFF_AXIS_PX = 50;
const PROFILE_PULL_DISMISS_MIN_DISTANCE_PX = 70;

let gesturesBound = false;
let touchStartX = 0;
let touchStartY = 0;
let touchActive = false;
let touchStartTarget = null;
let profilePullDismissEligible = false;

function isRoomsRouteActive(){
	return (location.hash || '#rooms') === '#rooms';
}

function getRoomsRoot(){
	return document.querySelector('[data-mobile-panel="rooms"]');
}

function isMessagesRouteActive(){
	return (location.hash || '#rooms') === '#messages';
}

function getMessagesRoot(){
	return document.querySelector('[data-mobile-panel="messages"]');
}

function isBlogsRouteActive(){
	return (location.hash || '#rooms') === '#blogs';
}

function getBlogsRoot(){
	return document.querySelector('[data-mobile-panel="blogs"]');
}

function isSettingsRouteActive(){
	return (location.hash || '#rooms') === '#settings';
}

function isUserProfileRouteActive(){
	return ((location.hash || '#rooms').replace('#','') || 'rooms').startsWith('user-') || !!document.querySelector('.mobile-profile-popup-window');
}

function getSettingsRoot(){
	return document.querySelector('[data-mobile-panel="settings"]');
}

function getProfileRoot(){
	return document.querySelector('.mobile-profile-popup-scroll') || document.querySelector('.mobile-profile-page');
}

function isEditableTarget(target){
	if(!(target instanceof Element)) return false;
	return !!target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]');
}

function isImageViewerActive(){
	return !!document.body?.classList.contains('image-viewer-open');
}

function isCodeBlockTarget(target){
	if(!(target instanceof Element)) return false;
	const codeRoot = target.closest('pre, code');
	return !!(codeRoot && (codeRoot.tagName === 'PRE' || codeRoot.closest('pre')));
}

function isImagePreviewTarget(target){
	if(!(target instanceof Element)) return false;
	return !!target.closest('.image-link-preview-list, .image-link-preview-item');
}

function shouldIgnorePanelSwipe(target){
	return isImageViewerActive() || isCodeBlockTarget(target) || isImagePreviewTarget(target);
}

function clickElement(el){
	if(!el || typeof el.click !== 'function') return false;
	if('disabled' in el && el.disabled) return false;
	el.click();
	return true;
}

function triggerActiveRoomsChannel(){
	const activeChannel = document.querySelector('.channels-list .channel.active[data-type="text"]')
		|| document.querySelector('.channels-list .channel[data-type="text"]');
	return clickElement(activeChannel);
}

function triggerCurrentMessagesChat(){
	const selectedConversation = document.querySelector('.messages-side .friend.active[data-room-id]');
	if(selectedConversation) return clickElement(selectedConversation);
	const header = document.getElementById('dm-header');
	const selectedRoomId = header?.dataset?.roomId || '';
	if(!selectedRoomId) return false;
	const selectedItem = document.querySelector(`.messages-side .friend[data-room-id="${CSS.escape(selectedRoomId)}"]`);
	return clickElement(selectedItem);
}

function handleMessagesSwipe(direction){
	if(!isMessagesRouteActive()) return false;
	const root = getMessagesRoot();
	if(!root) return false;
	const view = root.dataset.mobileView || 'list';
	const isGroupChat = !!document.querySelector('#dm-header.group-chat-header');
	if(view === 'list' && direction === 'left'){
		return triggerCurrentMessagesChat();
	}
	if(view === 'chat' && direction === 'left' && isGroupChat){
		setMobileMessagesView('members');
		return true;
	}
	if(view === 'chat' && direction === 'right'){
		return clickElement(document.getElementById('dm-mobile-back'));
	}
	if(view === 'members' && direction === 'right'){
		return clickElement(document.getElementById('dm-members-back'));
	}
	return false;
}

function handleRoomsSwipe(direction){
	if(!isRoomsRouteActive()) return false;
	const root = getRoomsRoot();
	if(!root) return false;
	const view = root.dataset.mobileView || 'list';
	if(view === 'list' && direction === 'left'){
		return triggerActiveRoomsChannel();
	}
	if(view === 'chat' && direction === 'left'){
		return clickElement(document.getElementById('room-members-btn'));
	}
	if(view === 'chat' && direction === 'right'){
		return clickElement(document.getElementById('mobile-room-list-back'));
	}
	if(view === 'members' && direction === 'right'){
		return clickElement(document.getElementById('mobile-members-back'));
	}
	return false;
}

function handleSettingsSwipe(direction){
	if(!isSettingsRouteActive()) return false;
	if(direction !== 'right') return false;
	const root = getSettingsRoot();
	if(!root) return false;
	const view = root.dataset.mobileView || 'list';
	if(view !== 'detail') return false;
	return clickElement(document.getElementById('mobile-settings-back'));
}

function handleBlogsSwipe(direction, target){
	if(!isBlogsRouteActive()) return false;
	const root = getBlogsRoot();
	if(!root) return false;
	const view = root.dataset.mobileView || 'list';
	if(view === 'list' && direction === 'left'){
		if(!(target instanceof Element)) return false;
		const entry = target.closest('.blog-entry[data-blog-id]');
		if(!entry) return false;
		return clickElement(entry.querySelector('.blog-comments-open-btn'));
	}
	if(direction !== 'right') return false;
	if(view !== 'comments') return false;
	return clickElement(document.getElementById('blog-comments-back'));
}

function getProfileScrollContainer(){
	const popupScroll = document.querySelector('.mobile-profile-popup-scroll');
	if(popupScroll) return popupScroll;
	const main = document.getElementById('main');
	if(main) return main;
	return getProfileRoot();
}

function canDismissProfileByPull(target){
	if(!isUserProfileRouteActive()) return false;
	if(!(target instanceof Element)) return false;
	const profileRoot = getProfileRoot();
	if(!profileRoot || !profileRoot.contains(target)) return false;
	const scrollContainer = getProfileScrollContainer();
	if(!scrollContainer) return false;
	return (scrollContainer.scrollTop || 0) <= 0;
}

function handleProfilePullDown(dx, dy){
	if(!profilePullDismissEligible) return false;
	if(dy < PROFILE_PULL_DISMISS_MIN_DISTANCE_PX) return false;
	if(Math.abs(dx) > SWIPE_MAX_OFF_AXIS_PX) return false;
	if(Math.abs(dy) <= Math.abs(dx)) return false;
	const scrollContainer = getProfileScrollContainer();
	if(scrollContainer && (scrollContainer.scrollTop || 0) > 0) return false;
	return clickElement(document.getElementById('back-from-user'));
}

function onTouchStart(ev){
	if(ev.touches.length !== 1) return;
	if(isEditableTarget(ev.target)) return;
	if(shouldIgnorePanelSwipe(ev.target)) return;
	const touch = ev.touches[0];
	touchStartX = touch.clientX;
	touchStartY = touch.clientY;
	touchStartTarget = ev.target instanceof Element ? ev.target : null;
	profilePullDismissEligible = canDismissProfileByPull(ev.target);
	touchActive = true;
}

function onTouchEnd(ev){
	if(!touchActive) return;
	if(shouldIgnorePanelSwipe(ev.target)){
		touchActive = false;
		touchStartTarget = null;
		profilePullDismissEligible = false;
		return;
	}
	touchActive = false;
	const swipeTarget = touchStartTarget;
	touchStartTarget = null;
	const touch = ev.changedTouches && ev.changedTouches[0];
	if(!touch) return;
	const dx = touch.clientX - touchStartX;
	const dy = touch.clientY - touchStartY;
	const profileHandled = handleProfilePullDown(dx, dy);
	profilePullDismissEligible = false;
	if(profileHandled){
		ev.preventDefault();
		return;
	}
	if(Math.abs(dx) < SWIPE_MIN_DISTANCE_PX) return;
	if(Math.abs(dy) > SWIPE_MAX_OFF_AXIS_PX) return;
	if(Math.abs(dx) <= Math.abs(dy)) return;
	const direction = dx < 0 ? 'left' : 'right';
	const handled = handleRoomsSwipe(direction)
		|| handleSettingsSwipe(direction)
		|| handleMessagesSwipe(direction)
		|| handleBlogsSwipe(direction, swipeTarget);
	if(handled){
		ev.preventDefault();
	}
}

function onTouchCancel(){
	touchActive = false;
	touchStartTarget = null;
	profilePullDismissEligible = false;
}

export function initMobileGestures(){
	if(gesturesBound) return;
	gesturesBound = true;
	document.addEventListener('touchstart', onTouchStart, { passive: true });
	document.addEventListener('touchend', onTouchEnd, { passive: false });
	document.addEventListener('touchcancel', onTouchCancel, { passive: true });
}
