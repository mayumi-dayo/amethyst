import {
	transitionMobileBottomSheetIntoView,
	transitionMobileBottomSheetOutOfView
} from '/mobile/animationcontroller.mobile.js';

const speedDialUi = {
	button: null,
	popup: null,
	modalBackdrop: null,
	modalWindow: null,
	form: null,
	statusInput: null,
	applyBtn: null,
	feedback: null,
	open: false,
	initialized: false,
	outsideHandler: null,
	modalKeyHandler: null,
	pendingDndValue: undefined,
	dndUpdating: false,
	voiceMuteBtn: null,
	voiceInputBtn: null,
	voiceLabel: null,
	mainPane: null,
	devicePane: null,
	deviceList: null,
	deviceBackBtn: null,
	voiceSection: null,
	navFriendsBtn: null,
	navSettingsBtn: null,
	devicePickerActive: false,
	animationToken: 0
};

const speedDialDeps = {
	t: null,
	qs: null,
	renderToggleButton: null,
	initializeToggleButtons: null,
	getToggleState: null,
	setToggleState: null,
	getState: null,
	getVoiceState: null,
	api: null,
	cacheOwnProfile: null,
	updateTopUserCenter: null,
	toggleVoiceMute: null,
	setPreferredVoiceDevice: null,
	navigateToRoute: null
};

function getState(){
	return speedDialDeps.getState ? speedDialDeps.getState() : null;
}

function getVoiceState(){
	return speedDialDeps.getVoiceState ? speedDialDeps.getVoiceState() : null;
}

function t(key){
	return speedDialDeps.t ? speedDialDeps.t(key) : '';
}

function qs(sel, el=document){
	return speedDialDeps.qs ? speedDialDeps.qs(sel, el) : el.querySelector(sel);
}

export function configureMobileSpeedDial(config={}){
	Object.assign(speedDialDeps, config);
}

function applyTranslatedButtonLabel(button, label){
	if(!button) return;
	const baseLabel = String(label || '').trim();
	if(!baseLabel) return;
	button.dataset.baseLabel = baseLabel;
	button.textContent = button.classList.contains('topbtn-highlight') ? `[ ${baseLabel} ]` : baseLabel;
}

export function applySpeedDialTranslations(){
	const button = speedDialUi.button || qs('#speed-dial-btn');
	const popup = speedDialUi.popup || qs('#speed-dial-popup');
	const buttonLabel = t('speed_dial_button') || 'Menu';
	if(button){
		applyTranslatedButtonLabel(button, buttonLabel);
		button.setAttribute('aria-label', buttonLabel);
	}
	const titleEl = popup ? popup.querySelector('#speed-dial-title') : null;
	if(titleEl){
		if(speedDialUi.devicePickerActive){
			titleEl.textContent = t('voice_device_picker_title') || 'Select input device';
		}else{
			titleEl.textContent = t('speed_dial_title') || buttonLabel;
		}
	}
	const statusLabelEl = popup ? popup.querySelector('.speed-dial-status-row label span') : null;
	if(statusLabelEl){
		statusLabelEl.textContent = t('speed_dial_status_label') || 'Status';
	}
	const voiceLabelEl = speedDialUi.voiceLabel || (popup ? popup.querySelector('#speed-dial-voice-label') : null);
	if(voiceLabelEl){
		voiceLabelEl.textContent = t('voice') || 'Voice';
		if(!speedDialUi.voiceLabel) speedDialUi.voiceLabel = voiceLabelEl;
	}
	const statusInput = speedDialUi.statusInput || (popup ? popup.querySelector('#speed-dial-status') : null);
	if(statusInput){
		statusInput.placeholder = t('speed_dial_status_placeholder') || 'Set a quick status';
	}
	const applyBtn = speedDialUi.applyBtn || (popup ? popup.querySelector('#speed-dial-apply') : null);
	if(applyBtn){
		const applyLabel = t('speed_dial_save_button') || t('save') || 'Save';
		applyBtn.textContent = applyLabel;
		applyBtn.setAttribute('aria-label', applyLabel);
	}
	const friendsBtn = speedDialUi.navFriendsBtn || (popup ? popup.querySelector('#speed-dial-friends') : null);
	if(friendsBtn){
		const friendsLabel = t('friends') || 'Friends';
		applyTranslatedButtonLabel(friendsBtn, friendsLabel);
		friendsBtn.setAttribute('aria-label', friendsLabel);
	}
	const settingsBtn = speedDialUi.navSettingsBtn || (popup ? popup.querySelector('#speed-dial-settings') : null);
	if(settingsBtn){
		const settingsLabel = t('settings') || 'Settings';
		applyTranslatedButtonLabel(settingsBtn, settingsLabel);
		settingsBtn.setAttribute('aria-label', settingsLabel);
	}
}

export function initSpeedDial(){
	applySpeedDialTranslations();
	if(speedDialUi.initialized){
		syncSpeedDialForm({ force: true });
		return;
	}
	const button = qs('#speed-dial-btn');
	const popup = qs('#speed-dial-popup');
	if(!button || !popup) return;
	speedDialUi.button = button;
	speedDialUi.popup = popup;
	speedDialUi.form = popup.querySelector('#speed-dial-form');
	speedDialUi.statusInput = popup.querySelector('#speed-dial-status');
	speedDialUi.applyBtn = popup.querySelector('#speed-dial-apply');
	speedDialUi.feedback = popup.querySelector('#speed-dial-feedback');
	speedDialUi.mainPane = popup.querySelector('#speed-dial-main-pane');
	speedDialUi.devicePane = popup.querySelector('#speed-dial-device-pane');
	speedDialUi.deviceList = popup.querySelector('#speed-dial-device-list');
	speedDialUi.deviceBackBtn = popup.querySelector('#speed-dial-device-back');
	speedDialUi.voiceMuteBtn = popup.querySelector('#speed-dial-voice-mute');
	speedDialUi.voiceInputBtn = popup.querySelector('#speed-dial-input-device-btn');
	speedDialUi.voiceLabel = popup.querySelector('#speed-dial-voice-label');
	speedDialUi.voiceSection = popup.querySelector('#speed-dial-voice-section');
	speedDialUi.navFriendsBtn = popup.querySelector('#speed-dial-friends');
	speedDialUi.navSettingsBtn = popup.querySelector('#speed-dial-settings');
	applySpeedDialTranslations();
	const dndField = popup.querySelector('#speed-dial-dnd-field');
	const state = getState();
	if(dndField){
		dndField.innerHTML = speedDialDeps.renderToggleButton('speed-dial-dnd', t('status_dnd_label') || 'Do not disturb', !!(state && state.user && state.user.dnd));
		speedDialDeps.initializeToggleButtons(dndField);
		const dndToggleEl = dndField.querySelector('#speed-dial-dnd');
		dndToggleEl?.addEventListener('togglechange', handleSpeedDialDndToggle);
	}
	speedDialUi.voiceMuteBtn?.addEventListener('click', handleSpeedDialVoiceMute);
	speedDialUi.voiceInputBtn?.addEventListener('click', ()=> showSpeedDialDevicePicker());
	speedDialUi.deviceBackBtn?.addEventListener('click', ()=> hideSpeedDialDevicePicker());
	speedDialUi.navFriendsBtn?.addEventListener('click', ()=> handleSpeedDialNavigation('#friends'));
	speedDialUi.navSettingsBtn?.addEventListener('click', ()=> handleSpeedDialNavigation('#settings'));
	button.addEventListener('click', toggleSpeedDialPopup);
	popup.addEventListener('click', ev=>ev.stopPropagation());
	popup.addEventListener('keydown', ev=>{ if(ev.key === 'Escape'){ ev.preventDefault(); closeSpeedDial(true); } });
	if(!speedDialUi.outsideHandler){
		speedDialUi.outsideHandler = (ev)=>{
			if(!speedDialUi.open) return;
			if(speedDialUi.popup?.contains(ev.target) || speedDialUi.button?.contains(ev.target)) return;
			closeSpeedDial();
		};
		document.addEventListener('click', speedDialUi.outsideHandler);
	}
	speedDialUi.form?.addEventListener('submit', handleSpeedDialSubmit);
	speedDialUi.initialized = true;
	updateSpeedDialVoiceUi();
	syncSpeedDialForm({ force: true });
}

function toggleSpeedDialPopup(ev){
	ev?.preventDefault();
	ev?.stopPropagation();
	if(speedDialUi.open){
		closeSpeedDial(true);
	}else{
		openSpeedDial();
	}
}

function ensureSpeedDialModal(){
	if(speedDialUi.modalBackdrop && speedDialUi.modalWindow) return true;
	const backdrop = document.createElement('div');
	backdrop.className = 'message-edit-backdrop speed-dial-modal-backdrop';
	backdrop.hidden = true;
	const modal = document.createElement('div');
	modal.className = 'message-edit-modal message-action-modal window speed-dial-mobile-modal';
	backdrop.appendChild(modal);
	backdrop.addEventListener('click', ev=>{
		if(ev.target === backdrop) closeSpeedDial();
	});
	speedDialUi.modalKeyHandler = speedDialUi.modalKeyHandler || (ev=>{
		if(!speedDialUi.open || ev.key !== 'Escape') return;
		ev.preventDefault();
		closeSpeedDial(true);
	});
	document.addEventListener('keydown', speedDialUi.modalKeyHandler);
	document.body.appendChild(backdrop);
	speedDialUi.modalBackdrop = backdrop;
	speedDialUi.modalWindow = modal;
	return true;
}

async function openSpeedDial(){
	if(!speedDialUi.popup || !speedDialUi.button) return;
	const state = getState();
	if(!state?.user){
		setSpeedDialFeedback(t('please_login') || 'Please login to update your status', true);
		return;
	}
	ensureSpeedDialModal();
	if(speedDialUi.modalWindow && speedDialUi.popup.parentNode !== speedDialUi.modalWindow){
		speedDialUi.modalWindow.appendChild(speedDialUi.popup);
	}
	hideSpeedDialDevicePicker({ force:true });
	syncSpeedDialForm({ force: true });
	speedDialUi.modalBackdrop.hidden = false;
	speedDialUi.popup.hidden = false;
	speedDialUi.popup.classList.add('speed-dial-mobile-popup');
	speedDialUi.popup.setAttribute('aria-hidden','false');
	speedDialUi.popup.setAttribute('aria-modal','true');
	speedDialUi.button.setAttribute('aria-expanded','true');
	speedDialUi.open = true;
	const animationToken = ++speedDialUi.animationToken;
	setSpeedDialFeedback('');
	updateSpeedDialVoiceUi();
	await transitionMobileBottomSheetIntoView(speedDialUi.modalBackdrop, speedDialUi.popup);
	if(animationToken !== speedDialUi.animationToken || !speedDialUi.open) return;
}

export async function closeSpeedDial(focusButton=false){
	if(!speedDialUi.popup) return;
	const wasOpen = speedDialUi.open || !speedDialUi.popup.hidden || (speedDialUi.modalBackdrop && !speedDialUi.modalBackdrop.hidden);
	const animationToken = ++speedDialUi.animationToken;
	speedDialUi.open = false;
	if(wasOpen){
		await transitionMobileBottomSheetOutOfView(speedDialUi.modalBackdrop, speedDialUi.popup);
		if(animationToken !== speedDialUi.animationToken) return;
	}
	if(speedDialUi.modalBackdrop) speedDialUi.modalBackdrop.hidden = true;
	speedDialUi.popup.hidden = true;
	speedDialUi.popup.classList.remove('speed-dial-mobile-popup');
	speedDialUi.popup.setAttribute('aria-hidden','true');
	speedDialUi.popup.setAttribute('aria-modal','false');
	speedDialUi.button?.setAttribute('aria-expanded','false');
	if(focusButton) speedDialUi.button?.focus();
	setSpeedDialFeedback('');
	hideSpeedDialDevicePicker({ force:true });
}

export function setSpeedDialFeedback(message='', isError=false){
	const el = speedDialUi.feedback;
	if(!el) return;
	el.textContent = message;
	el.classList.toggle('speed-dial-feedback-error', !!isError);
}

function ensureSpeedDialVoiceRefs(){
	if(!speedDialUi.voiceSection) speedDialUi.voiceSection = document.getElementById('speed-dial-voice-section');
	if(!speedDialUi.voiceMuteBtn) speedDialUi.voiceMuteBtn = document.getElementById('speed-dial-voice-mute');
	if(!speedDialUi.voiceInputBtn) speedDialUi.voiceInputBtn = document.getElementById('speed-dial-input-device-btn');
	if(!speedDialUi.voiceLabel) speedDialUi.voiceLabel = document.getElementById('speed-dial-voice-label');
	if(!speedDialUi.mainPane) speedDialUi.mainPane = document.getElementById('speed-dial-main-pane');
	if(!speedDialUi.devicePane) speedDialUi.devicePane = document.getElementById('speed-dial-device-pane');
	if(!speedDialUi.deviceList) speedDialUi.deviceList = document.getElementById('speed-dial-device-list');
	if(!speedDialUi.deviceBackBtn) speedDialUi.deviceBackBtn = document.getElementById('speed-dial-device-back');
}

function renderVoiceInputButtonLabel(button, preferredInputLabel){
	if(!button) return;
	const labelText = typeof preferredInputLabel === 'string' ? preferredInputLabel.trim() : '';
	button.replaceChildren();
	const prefix = document.createElement('span');
	prefix.className = 'speed-dial-input-device-label';
	prefix.textContent = 'Input device';
	button.appendChild(prefix);
	if(labelText){
		const value = document.createElement('span');
		value.className = 'speed-dial-input-device-name';
		value.textContent = labelText;
		button.appendChild(value);
		button.title = `Input device: ${labelText}`;
	}else{
		button.removeAttribute('title');
	}
}

export function updateSpeedDialVoiceUi(){
	ensureSpeedDialVoiceRefs();
	const voiceState = getVoiceState();
	if(speedDialUi.voiceMuteBtn){
		speedDialUi.voiceMuteBtn.disabled = false;
		speedDialUi.voiceMuteBtn.textContent = voiceState?.muted ? 'Unmute' : 'Mute';
		speedDialUi.voiceMuteBtn.classList.toggle('is-muted', !!voiceState?.muted);
		speedDialUi.voiceMuteBtn.setAttribute('aria-pressed', voiceState?.muted ? 'true' : 'false');
	}
	if(speedDialUi.voiceInputBtn){
		renderVoiceInputButtonLabel(speedDialUi.voiceInputBtn, voiceState?.preferredInputLabel || '');
	}
}

function handleSpeedDialVoiceMute(){
	speedDialDeps.toggleVoiceMute();
}

function showSpeedDialDevicePicker(){
	ensureSpeedDialVoiceRefs();
	if(speedDialUi.devicePickerActive) return;
	speedDialUi.devicePickerActive = true;
	speedDialUi.mainPane?.classList.add('hidden');
	speedDialUi.devicePane?.classList.remove('hidden');
	speedDialUi.deviceBackBtn?.classList.remove('hidden');
	applySpeedDialTranslations();
	populateSpeedDialDeviceList();
}

function hideSpeedDialDevicePicker({ force=false, silent=false }={}){
	ensureSpeedDialVoiceRefs();
	if(!speedDialUi.devicePickerActive && !force) return;
	speedDialUi.devicePickerActive = false;
	speedDialUi.mainPane?.classList.remove('hidden');
	speedDialUi.devicePane?.classList.add('hidden');
	speedDialUi.deviceBackBtn?.classList.add('hidden');
	if(!silent) applySpeedDialTranslations();
}

async function populateSpeedDialDeviceList(){
	ensureSpeedDialVoiceRefs();
	const listEl = speedDialUi.deviceList;
	if(!listEl) return;
	listEl.innerHTML = '<div class="speed-dial-device-message">Loading devices...</div>';
	if(!navigator?.mediaDevices?.enumerateDevices){
		listEl.innerHTML = '<div class="speed-dial-device-message">Device enumeration not supported.</div>';
		return;
	}
	try{
		const devices = await navigator.mediaDevices.enumerateDevices();
		const audioInputs = devices.filter(device => device && device.kind === 'audioinput');
		listEl.innerHTML = '';
		listEl.appendChild(createVoiceDeviceButton(null, 'System default'));
		if(!audioInputs.length){
			const msg = document.createElement('div');
			msg.className = 'speed-dial-device-message';
			msg.textContent = 'No microphones detected.';
			listEl.appendChild(msg);
			return;
		}
		audioInputs.forEach((device, idx)=>{
			const label = device.label || `Microphone ${idx + 1}`;
			listEl.appendChild(createVoiceDeviceButton(device.deviceId || '', label));
		});
	}catch(err){
		console.warn('enumerateDevices failed', err);
		listEl.innerHTML = '<div class="speed-dial-device-message">Unable to list devices. Allow microphone access and try again.</div>';
	}
}

function createVoiceDeviceButton(deviceId, label){
	const btn = document.createElement('button');
	btn.type = 'button';
	btn.className = 'btn speed-dial-device-option';
	const normalized = deviceId ? String(deviceId) : null;
	const voiceState = getVoiceState();
	const isSelected = normalized ? normalized === voiceState?.preferredInputDeviceId : !voiceState?.preferredInputDeviceId;
	if(isSelected) btn.classList.add('is-selected');
	btn.textContent = label;
	btn.addEventListener('click', ()=>{
		speedDialDeps.setPreferredVoiceDevice(normalized, label);
		hideSpeedDialDevicePicker();
	});
	return btn;
}

function updateSpeedDialButtonVisual(){
	const btn = speedDialUi.button;
	if(!btn) return;
	const state = getState();
	const isActive = !!(state?.user && state.user.dnd);
	btn.classList.toggle('speed-dial-dnd-active', isActive);
	btn.setAttribute('data-dnd-active', isActive ? 'true' : 'false');
}

async function handleSpeedDialNavigation(route){
	await closeSpeedDial();
	if(typeof speedDialDeps.navigateToRoute === 'function'){
		speedDialDeps.navigateToRoute(route);
	}
}

export function syncSpeedDialForm({ force=false }={}){
	const state = getState();
	if(speedDialUi.button){
		const disabled = !state?.user;
		speedDialUi.button.disabled = disabled;
		speedDialUi.button.setAttribute('aria-disabled', disabled ? 'true' : 'false');
		speedDialUi.button.title = disabled ? (t('please_login') || 'Please login') : '';
		updateSpeedDialButtonVisual();
	}
	const dndToggleId = 'speed-dial-dnd';
	if(!state?.user){
		if(force){
			if(speedDialUi.statusInput) speedDialUi.statusInput.value = '';
			speedDialDeps.setToggleState(dndToggleId, false);
		}
		return;
	}
	if(force || !speedDialUi.open){
		if(speedDialUi.statusInput) speedDialUi.statusInput.value = state.user.status || '';
		speedDialDeps.setToggleState(dndToggleId, !!state.user.dnd);
	}
}

function handleSpeedDialDndToggle(ev){
	const desired = !!(ev?.detail?.value);
	const state = getState();
	if(!state?.user){
		setSpeedDialFeedback(t('please_login') || 'Please login', true);
		speedDialDeps.setToggleState('speed-dial-dnd', false);
		return;
	}
	speedDialUi.pendingDndValue = desired;
	processSpeedDialDndQueue();
}

async function processSpeedDialDndQueue(){
	if(speedDialUi.dndUpdating) return;
	if(typeof speedDialUi.pendingDndValue === 'undefined') return;
	speedDialUi.dndUpdating = true;
	while(typeof speedDialUi.pendingDndValue !== 'undefined'){
		const targetValue = speedDialUi.pendingDndValue;
		speedDialUi.pendingDndValue = undefined;
		try{
			const updated = await speedDialDeps.api('/settings','POST',{ dnd: targetValue });
			const state = getState();
			if(updated?.user){
				speedDialDeps.cacheOwnProfile(updated.user);
				try{ speedDialDeps.updateTopUserCenter(); }catch(e){}
			}else if(state?.user){
				state.user.dnd = targetValue;
			}
			speedDialDeps.setToggleState('speed-dial-dnd', targetValue);
			updateSpeedDialButtonVisual();
		}catch(err){
			const state = getState();
			setSpeedDialFeedback(err?.error || t('update_failed') || 'Failed to update', true);
			speedDialDeps.setToggleState('speed-dial-dnd', !!(state?.user && state.user.dnd));
			break;
		}
	}
	speedDialUi.dndUpdating = false;
}

async function handleSpeedDialSubmit(ev){
	ev?.preventDefault();
	const state = getState();
	if(!state?.user){
		setSpeedDialFeedback(t('please_login') || 'Please login', true);
		return;
	}
	const statusValue = (speedDialUi.statusInput?.value || '').trim();
	const dndValue = speedDialDeps.getToggleState('speed-dial-dnd');
	const applyBtn = speedDialUi.applyBtn;
	const applyDefaultLabel = t('speed_dial_save_button') || t('save') || 'Save';
	const savingLabel = t('saving_indicator') || 'Saving...';
	if(applyBtn){
		applyBtn.disabled = true;
		applyBtn.textContent = savingLabel;
	}
	setSpeedDialFeedback(savingLabel, false);
	try{
		const payload = { status: statusValue, dnd: dndValue };
		const updated = await speedDialDeps.api('/settings','POST', payload);
		if(updated?.user){
			speedDialDeps.cacheOwnProfile(updated.user);
			try{ speedDialDeps.updateTopUserCenter(); }catch(e){}
		}else if(state.user){
			state.user.status = statusValue;
			state.user.dnd = dndValue;
		}
		setSpeedDialFeedback('');
		closeSpeedDial();
	}catch(err){
		setSpeedDialFeedback(err?.error || t('update_failed') || 'Failed to update', true);
	}finally{
		if(applyBtn){
			applyBtn.disabled = false;
			applyBtn.textContent = applyDefaultLabel;
		}
	}
}
