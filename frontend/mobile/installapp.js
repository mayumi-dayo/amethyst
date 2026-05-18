let deferredInstallPrompt = null;
let installBackdrop = null;
let displayModeMediaQuery = null;
let translate = (key)=> key;

function tr(key, fallback){
	const value = typeof translate === 'function' ? translate(key) : key;
	if(typeof value === 'string' && value && value !== key) return value;
	return fallback;
}

function getInstallButton(){
	return document.getElementById('install-app-button');
}

function isIos(){
	const ua = navigator.userAgent || '';
	const platform = navigator.platform || '';
	return /iPad|iPhone|iPod/.test(ua) || (/Mac/.test(platform) && navigator.maxTouchPoints > 1);
}

function isAndroid(){
	return /Android/i.test(navigator.userAgent || '');
}

function isStandalone(){
	try{
		if(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return true;
	}catch(e){}
	try{
		if(window.navigator.standalone === true) return true;
	}catch(e){}
	return false;
}

function isMobileShell(){
	return Boolean(document.body && document.body.classList.contains('mobile-app'));
}

function shouldShowInstallButton(){
	if(isStandalone()) return false;
	return isMobileShell();
}

function updateInstallButtonVisibility(){
	const button = getInstallButton();
	if(!button) return;
	const label = tr('download_app_button', 'Download App');
	button.textContent = label;
	button.setAttribute('aria-label', label);
	button.classList.toggle('hidden', !shouldShowInstallButton());
}

function closeIosInstallPopup(){
	if(!installBackdrop) return;
	if(typeof installBackdrop._escHandler === 'function'){
		document.removeEventListener('keydown', installBackdrop._escHandler);
	}
	installBackdrop.remove();
	installBackdrop = null;
}

function openIosInstallPopup(){
	closeIosInstallPopup();
	const backdrop = document.createElement('div');
	backdrop.className = 'message-edit-backdrop';
	backdrop.setAttribute('role', 'presentation');

	const popup = document.createElement('div');
	popup.className = 'message-edit-modal message-delete-modal message-action-modal window install-app-ios-popup';
	popup.setAttribute('role', 'dialog');
	popup.setAttribute('aria-modal', 'true');
	popup.setAttribute('aria-labelledby', 'ios-install-popup-title');

	const header = document.createElement('div');
	header.className = 'install-app-ios-header';

	const title = document.createElement('h3');
	title.id = 'ios-install-popup-title';
	title.textContent = tr('download_app_title', 'Install App');

	const instructions = document.createElement('div');
	instructions.className = 'install-app-ios-instructions';

	const stepOne = document.createElement('p');
	stepOne.textContent = tr('download_app_ios_step_1', '1. Tap the share button at the bottom of the screen');

	const stepTwo = document.createElement('p');
	stepTwo.textContent = tr('download_app_ios_step_2', '2. Tap "Add to home screen"');

	const closeButton = document.createElement('button');
	closeButton.type = 'button';
	closeButton.className = 'btn btn-muted install-app-ios-back';
	closeButton.textContent = tr('back', 'Back');
	closeButton.addEventListener('click', closeIosInstallPopup);

	instructions.append(stepOne, stepTwo);
	header.append(title, closeButton);
	popup.append(header, instructions);
	backdrop.appendChild(popup);
	backdrop.addEventListener('click', (ev)=>{
		if(ev.target === backdrop) closeIosInstallPopup();
	});

	const onKeyDown = (ev)=>{
		if(ev.key === 'Escape') closeIosInstallPopup();
	};
	backdrop._escHandler = onKeyDown;
	document.addEventListener('keydown', onKeyDown);
	document.body.appendChild(backdrop);
	installBackdrop = backdrop;
	closeButton.focus();
}

async function handleInstallButtonClick(){
	if(isIos()){
		openIosInstallPopup();
		return;
	}
	if(!isAndroid() || !deferredInstallPrompt) return;
	const promptEvent = deferredInstallPrompt;
	deferredInstallPrompt = null;
	updateInstallButtonVisibility();
	try{
		await promptEvent.prompt();
		await promptEvent.userChoice;
	}catch(e){}
	updateInstallButtonVisibility();
}

function bindInstallPromptEvents(){
	window.addEventListener('beforeinstallprompt', (ev)=>{
		ev.preventDefault();
		deferredInstallPrompt = ev;
		updateInstallButtonVisibility();
	});
	window.addEventListener('appinstalled', ()=>{
		deferredInstallPrompt = null;
		closeIosInstallPopup();
		updateInstallButtonVisibility();
	});
}

function bindStandaloneListener(){
	if(!window.matchMedia) return;
	try{
		displayModeMediaQuery = window.matchMedia('(display-mode: standalone)');
		const handler = ()=> updateInstallButtonVisibility();
		if(typeof displayModeMediaQuery.addEventListener === 'function'){
			displayModeMediaQuery.addEventListener('change', handler);
		}else if(typeof displayModeMediaQuery.addListener === 'function'){
			displayModeMediaQuery.addListener(handler);
		}
	}catch(e){}
}

export function initInstallAppButton(options = {}){
	if(typeof options.t === 'function') translate = options.t;
	const button = getInstallButton();
	if(!button || button.dataset.installAppBound === '1'){
		updateInstallButtonVisibility();
		return;
	}
	button.dataset.installAppBound = '1';
	button.addEventListener('click', ()=>{ void handleInstallButtonClick(); });
	bindInstallPromptEvents();
	bindStandaloneListener();
	updateInstallButtonVisibility();
}
