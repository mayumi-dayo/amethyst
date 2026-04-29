let animationControllerContext = null;

const MOBILE_PANEL_TRANSITION_MS = 300;
let mobileMessagesTransitionTimer = null;
let mobileRoomsTransitionTimer = null;
let mobileProfileTransitionAnimation = null;
let mobileProfileTransitionLayers = [];
let mobileProfileTransitionRestore = null;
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

function getMobileMainElement(){
	return document.getElementById('main');
}

function getViewportRect(el){
	const rect = el?.getBoundingClientRect?.();
	if(!rect) return null;
	if(rect.width <= 0 || rect.height <= 0) return null;
	return rect;
}

function applyViewportLayerStyles(el, rect, zIndex, pointerEvents){
	if(!el || !rect) return;
	Object.assign(el.style, {
		position: 'fixed',
		left: `${Math.round(rect.left)}px`,
		top: `${Math.round(rect.top)}px`,
		width: `${Math.round(rect.width)}px`,
		height: `${Math.round(rect.height)}px`,
		margin: '0',
		overflowX: 'hidden',
		overflowY: 'auto',
		zIndex: String(zIndex),
		pointerEvents,
		willChange: 'transform'
	});
}

function createViewportSnapshotLayer(main, rect, zIndex){
	const layer = document.createElement('div');
	layer.className = `mobile-profile-transition-layer ${main.className || ''}`.trim();
	layer.setAttribute('aria-hidden', 'true');
	Array.from(main.childNodes).forEach(node=>{
		layer.appendChild(node.cloneNode(true));
	});
	applyViewportLayerStyles(layer, rect, zIndex, 'none');
	try{ layer.scrollTop = main.scrollTop || 0; }catch(e){}
	return layer;
}

function rememberMainStyles(main){
	mobileProfileTransitionRestore = {
		element: main,
		position: main.style.position,
		left: main.style.left,
		top: main.style.top,
		width: main.style.width,
		height: main.style.height,
		margin: main.style.margin,
		overflowX: main.style.overflowX,
		overflowY: main.style.overflowY,
		zIndex: main.style.zIndex,
		pointerEvents: main.style.pointerEvents,
		willChange: main.style.willChange,
		visibility: main.style.visibility
	};
}

function restoreMainStyles(){
	const restore = mobileProfileTransitionRestore;
	if(!restore?.element) return;
	const { element } = restore;
	element.style.position = restore.position;
	element.style.left = restore.left;
	element.style.top = restore.top;
	element.style.width = restore.width;
	element.style.height = restore.height;
	element.style.margin = restore.margin;
	element.style.overflowX = restore.overflowX;
	element.style.overflowY = restore.overflowY;
	element.style.zIndex = restore.zIndex;
	element.style.pointerEvents = restore.pointerEvents;
	element.style.willChange = restore.willChange;
	element.style.visibility = restore.visibility;
	mobileProfileTransitionRestore = null;
}

function clearMobileProfileTransitionArtifacts(){
	if(mobileProfileTransitionAnimation){
		try{ mobileProfileTransitionAnimation.cancel(); }catch(e){}
		mobileProfileTransitionAnimation = null;
	}
	mobileProfileTransitionLayers.forEach(layer=>{
		try{ layer.remove(); }catch(e){}
	});
	mobileProfileTransitionLayers = [];
	restoreMainStyles();
}

function clearMobileProfilePopupAnimation(){
	if(mobileProfilePopupAnimation){
		try{ mobileProfilePopupAnimation.cancel(); }catch(e){}
		mobileProfilePopupAnimation = null;
	}
}

async function runProfileTransition(element, keyframes){
	if(!element?.animate){
		await new Promise(resolve=> setTimeout(resolve, MOBILE_PANEL_TRANSITION_MS));
		return;
	}
	const animation = element.animate(keyframes, {
		duration: MOBILE_PANEL_TRANSITION_MS,
		easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
		fill: 'both'
	});
	mobileProfileTransitionAnimation = animation;
	try{
		await animation.finished;
	}catch(e){}
	if(mobileProfileTransitionAnimation === animation){
		mobileProfileTransitionAnimation = null;
	}
}

export async function transitionMobileProfileIntoView(renderFn){
	const main = getMobileMainElement();
	if(!main){
		await renderFn();
		return;
	}
	clearMobileProfileTransitionArtifacts();
	const previousRect = getViewportRect(main);
	if(!previousRect){
		await renderFn();
		return;
	}
	const underlay = createViewportSnapshotLayer(main, previousRect, 900);
	mobileProfileTransitionLayers.push(underlay);
	document.body.appendChild(underlay);
	rememberMainStyles(main);
	main.style.visibility = 'hidden';
	try{
		await renderFn();
		const nextRect = getViewportRect(main) || previousRect;
		applyViewportLayerStyles(main, nextRect, 901, 'auto');
		main.style.visibility = 'visible';
		await runProfileTransition(main, [
			{ transform: 'translate3d(0, 100%, 0)' },
			{ transform: 'translate3d(0, 0, 0)' }
		]);
	}finally{
		clearMobileProfileTransitionArtifacts();
	}
}

export async function transitionMobileProfileOutOfView(renderFn){
	const main = getMobileMainElement();
	if(!main){
		await renderFn();
		return;
	}
	clearMobileProfileTransitionArtifacts();
	const profileRect = getViewportRect(main);
	if(!profileRect){
		await renderFn();
		return;
	}
	const overlay = createViewportSnapshotLayer(main, profileRect, 901);
	mobileProfileTransitionLayers.push(overlay);
	document.body.appendChild(overlay);
	const previousVisibility = main.style.visibility;
	main.style.visibility = 'hidden';
	try{
		await renderFn();
		const nextRect = getViewportRect(main) || profileRect;
		applyViewportLayerStyles(overlay, nextRect, 901, 'none');
		main.style.visibility = previousVisibility;
		await runProfileTransition(overlay, [
			{ transform: 'translate3d(0, 0, 0)' },
			{ transform: 'translate3d(0, 100%, 0)' }
		]);
	}finally{
		main.style.visibility = previousVisibility;
		clearMobileProfileTransitionArtifacts();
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
