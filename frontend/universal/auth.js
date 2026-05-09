const AUTH_LANGUAGE_OPTIONS = [
	{ value: 'en', label: '🇨🇦 English' },
	{ value: 'fr', label: '🇫🇷 Français' },
	{ value: 'fr-CA', label: '🇨🇦 Français (Québec)' },
	{ value: 'ja', label: '🇯🇵 日本語' },
	{ value: 'zh', label: '🇨🇳 简体中文' },
	{ value: 'tl', label: '🇵🇭 Tagalog' }
];

const ALLOWED_THEMES = new Set(['light', 'dark', 'forest', 'pico', 'lavender', 'cheeto', 'tropical', 'crimson', 'haxx0r', 'lesbian', 'mlm']);

const authDeps = {
	t: null,
	setLang: null,
	getLang: null,
	initI18n: null,
	qs: null,
	getState: null,
	api: null,
	cacheOwnProfile: null,
	updateTopUserCenter: null,
	normalizeMessages: null,
	rebuildDmLastActivity: null,
	scheduleRecentMessagesCachePersist: null,
	applyUnreadSummary: null,
	getTheme: null,
	setTheme: null,
	applyTheme: null,
	getMembersPanelPref: null,
	connectSocket: null,
	getClientTimezonePayload: null,
	renderRoute: null,
	refreshFriendInviteIndicator: null,
	hydrateRecentMessagesFromCache: null,
	requestBrowserNotificationPermissionOnLogin: null
};

function t(key){
	return authDeps.t ? authDeps.t(key) : (key || '');
}

function qs(sel, el=document){
	return authDeps.qs ? authDeps.qs(sel, el) : el.querySelector(sel);
}

function getState(){
	return authDeps.getState ? authDeps.getState() : null;
}

function buildLanguageSelectorHtml(options={}){
	const showLegalButton = !!options.showLegalButton;
	const languageOptionsHtml = AUTH_LANGUAGE_OPTIONS.map(option=> `<option value="${option.value}">${option.label}</option>`).join('');
	const legalButtonHtml = showLegalButton ? `<button id="open-eula" class="btn" type="button">Terms of Service &amp; Privacy Policy</button>` : '';
	return `<div style="display:flex;justify-content:flex-end;align-items:center;gap:8px;margin-top:8px"><select id="page-lang" class="amethyst-input">${languageOptionsHtml}</select>${legalButtonHtml}</div>`;
}

function bindLanguageSelector(root, options={}){
	const pageLangEl = qs('#page-lang', root);
	if(!pageLangEl) return;
	pageLangEl.value = authDeps.getLang ? authDeps.getLang() : 'en';
	pageLangEl.addEventListener('change', ev=>{
		authDeps.setLang?.(ev.target.value);
		Promise.resolve(authDeps.initI18n?.()).then(()=>{
			authDeps.renderRoute?.();
		});
	});
	if(options.showLegalButton){
		qs('#open-eula', root)?.addEventListener('click', ()=>{
			try{ sessionStorage.setItem('about_back_route', '#register'); }catch(e){}
			location.hash = '#eula';
			authDeps.renderRoute?.();
		});
	}
}

function mapLoginErrorMessage(error){
	const rawMessage = error && error.error ? error.error : t('incorrect_login');
	const messageMap = {
		'uuid not found': 'UUID not found',
		'incorrect password': 'Incorrect password',
		'missing uuid/password': 'Enter UUID and password',
		'login failed': 'Login failed (server error)'
	};
	return messageMap[rawMessage] || rawMessage;
}


function getAllowedLanguageChoice(lang){
	const normalized = typeof lang === 'string' ? lang.trim() : '';
	return AUTH_LANGUAGE_OPTIONS.some(option=> option.value === normalized) ? normalized : '';
}

async function applyUserSessionPreferences(user){
	const localTheme = authDeps.getTheme ? authDeps.getTheme() : null;
	const serverTheme = user && user.theme ? user.theme : null;
	const themeChoice = (serverTheme && ALLOWED_THEMES.has(serverTheme)) ? serverTheme
		: (localTheme && ALLOWED_THEMES.has(localTheme)) ? localTheme
		: (serverTheme || localTheme || 'lavender');
	if(themeChoice){
		authDeps.setTheme?.(themeChoice);
		authDeps.applyTheme?.(themeChoice);
	}
	const languageChoice = getAllowedLanguageChoice(user && user.lang);
	if(languageChoice && authDeps.getLang?.() !== languageChoice){
		authDeps.setLang?.(languageChoice);
		await Promise.resolve(authDeps.initI18n?.());
	}
}

function reportClientTimezone(){
	try{
		const tzPayload = authDeps.getClientTimezonePayload ? authDeps.getClientTimezonePayload() : {};
		if(Object.keys(tzPayload).length){
			authDeps.api?.('/settings', 'POST', tzPayload).catch(()=>{});
		}
	}catch(e){}
}

export function configureUniversalAuth(config={}){
	Object.assign(authDeps, config);
}

export function clearStoredSessionToken(){
	try{ localStorage.removeItem('sessionToken'); }catch(e){}
}

export async function attemptAutoLogin(){
	const state = getState();
	if(!state || !authDeps.api) return false;
	try{
		try{
			const me = await authDeps.api('/me', 'GET');
			if(me && me.user){
				state.token = null;
				authDeps.cacheOwnProfile?.(me.user);
				await applyUserSessionPreferences(me.user);
				authDeps.applyUnreadSummary?.(me.unread);
				if(authDeps.hydrateRecentMessagesFromCache){
					await authDeps.hydrateRecentMessagesFromCache();
				}
				try{ authDeps.updateTopUserCenter?.(); }catch(e){}
				authDeps.connectSocket?.();
				return true;
			}
		}catch(e){}
		clearStoredSessionToken();
		state.token = null;
		state.user = null;
		authDeps.applyUnreadSummary?.(null);
	}catch(e){}
	return false;
}

export async function renderLoginView(el){
	el.innerHTML = `
		<div class="auth-login-shell">
			<div class="auth-login-brand">Amethyst</div>
			<div class="window auth-login-window">
				<h3>${t('login')}</h3>
				<div style="margin-top:6px"><label>${t('uuid')}</label></div>
				<div><input id="login-uuid" class="amethyst-input"/></div>
				<div style="margin-top:8px"><label>${t('password')}</label></div>
				<div><input id="login-pass" class="amethyst-input" type="password"/></div>
				<div style="margin-top:8px"><button id="do-login" class="btn">${t('login')}</button> <button id="to-register" class="btn">${t('create_account')}</button></div>
				<div id="login-msg" class="msg"></div>
			</div>
		</div>
	`;
	el.insertAdjacentHTML('beforeend', buildLanguageSelectorHtml());
	bindLanguageSelector(el);
	document.getElementById('do-login')?.addEventListener('click', async ()=>{
		const state = getState();
		if(!state) return;
		const uuid = qs('#login-uuid', el)?.value.trim();
		const pass = qs('#login-pass', el)?.value;
		const lang = qs('#page-lang', el)?.value || (authDeps.getLang ? authDeps.getLang() : 'en');
		authDeps.setLang?.(lang);
		try{
			try{
				if(uuid){
					const chk = await fetch('/api/uuid-exists/' + encodeURIComponent(uuid));
					if(chk.ok){
						const data = await chk.json();
						if(!data.exists){
							const msgEl = qs('#login-msg', el);
							if(msgEl) msgEl.textContent = 'UUID not found';
							return;
						}
					}
				}
			}catch(e){}
			const tzPayloadForLogin = authDeps.getClientTimezonePayload ? authDeps.getClientTimezonePayload() : {};
			const response = await authDeps.api('/login', 'POST', Object.assign({ uuid, password: pass, lang }, tzPayloadForLogin));
			state.token = null;
			clearStoredSessionToken();
			authDeps.cacheOwnProfile?.(response.user);
			try{ authDeps.updateTopUserCenter?.(); }catch(e){}
			state.messagePaging = {};
			state.messages = authDeps.normalizeMessages ? authDeps.normalizeMessages(response.messages || []) : (response.messages || []);
			authDeps.rebuildDmLastActivity?.();
			authDeps.scheduleRecentMessagesCachePersist?.();
			authDeps.applyUnreadSummary?.(response.unread);
			await applyUserSessionPreferences(response.user);
			try{ state.showMembersPanel = authDeps.getMembersPanelPref ? authDeps.getMembersPanelPref() : true; }catch(e){}
			authDeps.connectSocket?.();
			await Promise.resolve(authDeps.requestBrowserNotificationPermissionOnLogin?.());
			reportClientTimezone();
			const post = (function(){ try{ return sessionStorage.getItem('post_login_route'); }catch(e){ return null; } })();
			try{ sessionStorage.removeItem('post_login_route'); }catch(e){}
			location.hash = post || '#rooms';
			authDeps.renderRoute?.();
			authDeps.refreshFriendInviteIndicator?.();
		}catch(e){
			const msgEl = qs('#login-msg', el);
			if(msgEl) msgEl.textContent = mapLoginErrorMessage(e);
		}
	});
	document.getElementById('to-register')?.addEventListener('click', ()=>{
		location.hash = '#register';
		authDeps.renderRoute?.();
	});
}

export async function renderRegisterView(el){
	el.innerHTML = `
		<div class="auth-login-shell">
			<div class="auth-login-brand">Amethyst</div>
			<div class="window auth-login-window">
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
		</div>
	`;
	el.insertAdjacentHTML('beforeend', buildLanguageSelectorHtml({ showLegalButton: true }));
	bindLanguageSelector(el, { showLegalButton: true });
	document.getElementById('do-register')?.addEventListener('click', async ()=>{
		const name = qs('#reg-name', el)?.value;
		const uuid = qs('#reg-uuid', el)?.value;
		const pass = qs('#reg-pass', el)?.value;
		const lang = qs('#page-lang', el)?.value || (authDeps.getLang ? authDeps.getLang() : 'en');
		authDeps.setLang?.(lang);
		if(!pass || pass.length < 1){
			const msgEl = qs('#reg-msg', el);
			if(msgEl) msgEl.textContent = t('password_too_short');
			return;
		}
		try{
			await authDeps.api('/register', 'POST', { name, uuid, password: pass, lang });
			const msgEl = qs('#reg-msg', el);
			if(msgEl) msgEl.textContent = t('created');
			location.hash = '#login';
			setTimeout(()=> authDeps.renderRoute?.(), 800);
		}catch(e){
			const msgEl = qs('#reg-msg', el);
			if(msgEl) msgEl.textContent = (e && e.error) ? t(e.error) : ((e && e.error) || 'error');
		}
	});
	document.getElementById('to-login')?.addEventListener('click', ()=>{
		location.hash = '#login';
		authDeps.renderRoute?.();
	});
}
