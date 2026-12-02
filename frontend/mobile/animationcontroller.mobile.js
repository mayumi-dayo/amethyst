let animationControllerContext = null;

const MOBILE_PANEL_TRANSITION_MS = 300;
let mobileMessagesTransitionTimer = null;
let mobileRoomsTransitionTimer = null;
let mobileProfilePopupAnimation = null;

export function configureMobileAnimationController(context){
	animationControllerContext = context;
}

function getAnimationControllerContext(){
	if(!animationControllerContext){
		throw new Error('Mobile animation controller has not been configured.');
	}
	return animationControllerContext;
}

function clearMobileProfilePopupAnimation(){
	if(mobileProfilePopupAnimation){
		try{ mobileProfilePopupAnimation.cancel(); }catch(e){}
		mobileProfilePopupAnimation = null;
	}
}

export async function transitionMobileBottomSheetIntoView(backdrop, popupWindow){
	clearMobileProfilePopupAnimation();
	const animations = [];
	if(backdrop?.animate){
		const backdropColor = getComputedStyle(backdrop).backgroundColor || 'rgba(0, 0, 0, 0.55)';
		animations.push(backdrop.animate([
			{ backgroundColor: 'rgba(0, 0, 0, 0)' },
			{ backgroundColor: backdropColor }
		], {
			duration: MOBILE_PANEL_TRANSITION_MS,
			easing: 'linear',
			fill: 'both'
		}));
	}
	if(popupWindow?.animate){
		animations.push(popupWindow.animate([
			{ transform: 'translate3d(0, 100%, 0)' },
			{ transform: 'translate3d(0, 0, 0)' }
		], {
			duration: MOBILE_PANEL_TRANSITION_MS,
			easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
			fill: 'both'
		}));
	}
	if(!animations.length){
		await new Promise(resolve=> setTimeout(resolve, MOBILE_PANEL_TRANSITION_MS));
		return;
	}
	mobileProfilePopupAnimation = animations[animations.length - 1];
	try{
		await Promise.all(animations.map(animation=> animation.finished.catch(()=>{})));
	}finally{
		clearMobileProfilePopupAnimation();
	}
}

export async function transitionMobileBottomSheetOutOfView(backdrop, popupWindow){
	clearMobileProfilePopupAnimation();
	const animations = [];
	if(backdrop?.animate){
		const backdropColor = getComputedStyle(backdrop).backgroundColor || 'rgba(0, 0, 0, 0.55)';
		animations.push(backdrop.animate([
			{ backgroundColor: backdropColor },
			{ backgroundColor: 'rgba(0, 0, 0, 0)' }
		], {
			duration: MOBILE_PANEL_TRANSITION_MS,
			easing: 'linear',
			fill: 'both'
		}));
	}
	if(popupWindow?.animate){
		animations.push(popupWindow.animate([
			{ transform: 'translate3d(0, 0, 0)' },
			{ transform: 'translate3d(0, 100%, 0)' }
		], {
			duration: MOBILE_PANEL_TRANSITION_MS,
			easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
			fill: 'both'
		}));
	}
	if(!animations.length){
		await new Promise(resolve=> setTimeout(resolve, MOBILE_PANEL_TRANSITION_MS));
		return;
	}
	mobileProfilePopupAnimation = animations[animations.length - 1];
	try{
		await Promise.all(animations.map(animation=> animation.finished.catch(()=>{})));
	}finally{
		clearMobileProfilePopupAnimation();
	}
}

export async function transitionMobileProfilePopupIntoView(backdrop, popupWindow){
	return transitionMobileBottomSheetIntoView(backdrop, popupWindow);
}

export async function transitionMobileProfilePopupOutOfView(backdrop, popupWindow){
	return transitionMobileBottomSheetOutOfView(backdrop, popupWindow);
}
//MESSAGES SLIDING TRANSITIONS
export function setMobileMessagesView(view){
	const { mobileUiState, updateMobileBottomBarVisibility } = getAnimationControllerContext();
	mobileUiState.messagesView = (view === 'chat' || view === 'members') ? view : 'list';
	const root = document.querySelector('[data-mobile-panel="messages"]');
	if(root) root.dataset.mobileView = mobileUiState.messagesView;
	updateMobileBottomBarVisibility();
}

export function clearMobileMessagesTransitionTimer(){
	if(mobileMessagesTransitionTimer !== null){
		clearTimeout(mobileMessagesTransitionTimer);
		mobileMessagesTransitionTimer = null;
	}
}
//ROOMS SLIDING TRANSITIONS
export function clearMobileRoomsTransitionTimer(){
	if(mobileRoomsTransitionTimer !== null){
		clearTimeout(mobileRoomsTransitionTimer);
		mobileRoomsTransitionTimer = null;
	}
}

export function transitionMobileMessagesToChat(renderFn){
	clearMobileMessagesTransitionTimer();
	setMobileMessagesView('chat');
	mobileMessagesTransitionTimer = setTimeout(async ()=>{
		mobileMessagesTransitionTimer = null;
		await renderFn();
	}, MOBILE_PANEL_TRANSITION_MS);
}

export function transitionMobileRoomsToChat(renderFn){
	clearMobileRoomsTransitionTimer();
	setMobileRoomsView('chat');
	mobileRoomsTransitionTimer = setTimeout(async ()=>{
		mobileRoomsTransitionTimer = null;
		await renderFn();
	}, MOBILE_PANEL_TRANSITION_MS);
}

export function setMobileRoomsView(view){
	const { mobileUiState, updateMobileBottomBarVisibility } = getAnimationControllerContext();
	mobileUiState.roomsView = ['chat','members'].includes(view) ? view : 'list';
	const root = document.querySelector('[data-mobile-panel="rooms"]');
	if(root) root.dataset.mobileView = mobileUiState.roomsView;
	updateMobileBottomBarVisibility();
}
//BLOGS SLIDING TRANSITIONS
export function setMobileBlogsView(view){
	const { mobileUiState } = getAnimationControllerContext();
	mobileUiState.blogsView = view === 'comments' ? 'comments' : 'list';
	const root = document.querySelector('[data-mobile-panel="blogs"]');
	if(root) root.dataset.mobileView = mobileUiState.blogsView;
}
//SETTINGS SLIDING TRANSITIONS
export function setMobileSettingsView(view, targetId){
	const { mobileUiState, qsa, t, updateMobileBottomBarVisibility } = getAnimationControllerContext();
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

export function setMobileRoomSettingsView(view, targetId){
	const { mobileUiState, qsa, t, updateMobileBottomBarVisibility } = getAnimationControllerContext();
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

export function setMobileDmSettingsView(view, targetId){
	const { mobileUiState, qsa, t, updateMobileBottomBarVisibility } = getAnimationControllerContext();
	mobileUiState.dmSettingsView = view === 'detail' ? 'detail' : 'list';
	if(targetId) mobileUiState.dmSettingsTarget = targetId;
	const root = document.querySelector('[data-mobile-panel="dm-settings"]');
	if(root) root.dataset.mobileView = mobileUiState.dmSettingsView;
	qsa('.mobile-dm-settings-panel-host > .window').forEach(panel=>{
		panel.classList.toggle('active', panel.id === mobileUiState.dmSettingsTarget);
	});
	const titleEl = document.getElementById('mobile-dm-settings-panel-title');
	const activeNavBtn = document.querySelector(`.room-settings-nav-btn[data-target="${CSS.escape(mobileUiState.dmSettingsTarget)}"]`);
	if(titleEl) titleEl.textContent = activeNavBtn?.textContent || (t('messages') || 'Messages');
	updateMobileBottomBarVisibility();
}
