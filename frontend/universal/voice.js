import { normalizeVoiceServerAddress } from '/universal/tls.js';

export function initVoice({
	getState,
	api,
	escapeHtml,
	escapeHtmlAttr,
	getUser,
	updateSpeedDialVoiceUi,
	setSpeedDialFeedback,
	fullscreenOnly = false
} = {}){
	const voiceState = {
		url: null,
		token: null,
		expiresAt: 0,
		tokenRoomId: null,
		tokenChannelId: null,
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
		mediaRecorderChunkTimer: null,
		captureSourceNode: null,
		captureProcessorNode: null,
		captureMuteNode: null,
		captureSampleRate: 48000,
		audioContext: null,
		muted: false,
		participants: [],
		popupHidden: true,
		dragInfo: null,
		preferredInputDeviceId: null,
		preferredInputLabel: '',
		fullscreen: false,
		prevPopupStyles: null,
		participantsRenderVersion: 0,
		participantRosterPrimed: false,
		speakingTimers: {},
		pendingVoiceJoinTimer: null,
		popupResizeObserver: null
	};
	const APP_CONF_PATH = '/app.conf';
	let appConfig = null;
	let appConfigPromise = null;
	const voiceChannelParticipants = new Map();
	const VOICE_TOKEN_BUFFER_MS = 5000;
	const VOICE_CHUNK_INTERVAL_MS = 250;
	const DEFAULT_VOICE_RECORDER_AUDIO_BITS_PER_SECOND = 64000;
	const VOICE_PCM_BUFFER_SIZE = 4096;
	const VOICE_PCM_CHANNELS = 1;
	const VOICE_PCM_MIME_TYPE = 'audio/pcm;codec=s16le;rate=48000;channels=1';
	const VOICE_DEVICE_ID_KEY = 'voice:inputDeviceId';
	const VOICE_DEVICE_LABEL_KEY = 'voice:inputDeviceLabel';
	const VOICE_MUTED_KEY = 'voice:muted';
	const VOICE_PLAYBACK_IDLE_MS = 15000;
	const VOICE_PLAYBACK_LEAD_SECONDS = 0.05;
	const VOICE_MAX_BUFFERED_SECONDS = 0.3;
	const VOICE_JOIN_SOUND_URL = '/import/1UP.wav';
	const VOICE_LEAVE_SOUND_URL = '/import/DEFEATED.wav';
	const voicePlaybackEntries = new Map();
	const VOICE_RECORDER_MIME_CANDIDATES = [
		'audio/mp4;codecs=mp4a.40.2',
		'audio/mp4',
		'audio/webm;codecs=opus',
		'audio/webm',
		'audio/ogg;codecs=opus'
	];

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
			}).catch(()=>'')).then(raw=>{
				appConfig = parseAppConfig(raw);
				return appConfig;
			});
		}
		return appConfigPromise;
	}

	function getVoiceRecorderAudioBitsPerSecond(){
		const configuredKbps = Number(appConfig?.max_voicechat_bitrate);
		if(Number.isFinite(configuredKbps) && configuredKbps > 0){
			return Math.round(configuredKbps * 1000);
		}
		return DEFAULT_VOICE_RECORDER_AUDIO_BITS_PER_SECOND;
	}

	function resolveVoiceServerUrl(configuredAddress, fallbackUrl){
		const configured = typeof configuredAddress === 'string' ? configuredAddress.trim() : '';
		const fallback = typeof fallbackUrl === 'string' ? fallbackUrl.trim() : '';
		if(!configured) return normalizeVoiceServerAddress(fallback) || fallback;
		const normalizedConfigured = normalizeVoiceServerAddress(configured);
		if(normalizedConfigured) return normalizedConfigured;
		const bareHostMatch = configured.match(/^([a-z0-9.-]+)(:\d+)?(\/.*)?$/i);
		if(!bareHostMatch) return configured || normalizeVoiceServerAddress(fallback) || fallback;
		const host = bareHostMatch[1] || '';
		const explicitPort = bareHostMatch[2] || '';
		const explicitPath = bareHostMatch[3] || '';
		let inheritedPort = '';
		let inheritedPath = '';
		try{
			const baseUrl = normalizeVoiceServerAddress(fallback) || fallback;
			const parsedBase = baseUrl ? new URL(baseUrl, window.location.href) : null;
			if(parsedBase){
				inheritedPort = parsedBase.port ? `:${parsedBase.port}` : '';
				inheritedPath = parsedBase.pathname && parsedBase.pathname !== '/' ? parsedBase.pathname : '';
			}
		}catch(e){}
		return normalizeVoiceServerAddress(`${host}${explicitPort || inheritedPort}${explicitPath || inheritedPath}`) || configured || fallback;
	}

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
		const state = getState();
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

	function loadVoiceDevicePreference(){
		try{
			voiceState.preferredInputDeviceId = localStorage.getItem(VOICE_DEVICE_ID_KEY) || null;
		}catch(e){ voiceState.preferredInputDeviceId = null; }
		try{
			voiceState.preferredInputLabel = localStorage.getItem(VOICE_DEVICE_LABEL_KEY) || '';
		}catch(e){ voiceState.preferredInputLabel = ''; }
	}

	function loadVoiceMutePreference(){
		try{
			voiceState.muted = localStorage.getItem(VOICE_MUTED_KEY) === 'true';
		}catch(e){ voiceState.muted = false; }
	}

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

	function persistVoiceMutePreference(){
		try{
			localStorage.setItem(VOICE_MUTED_KEY, voiceState.muted ? 'true' : 'false');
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

	function applyVoiceParticipantsUpdate(roomId, channelId, participants){
		setVoiceChannelParticipants(roomId, channelId, participants);
		if(roomId === voiceState.currentRoomId && channelId === voiceState.currentChannelId){
			voiceState.participants = Array.isArray(participants) ? participants.slice() : [];
			updateVoiceParticipantsList(voiceState.participants);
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
		if(fullscreenOnly) setVoicePopupFullscreen(true);
		voiceState.popup.style.display = 'block';
		voiceState.popupHidden = false;
		applyVoicePopupFullscreenState();
		updateVoiceParticipantsGridLayout();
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
		const usePanelBounds = !!(voiceState.fullscreen && getVoicePopupPanelRect());
		voiceState.popup.classList.toggle('voice-popup-fullscreen', !!voiceState.fullscreen && !usePanelBounds);
		voiceState.popup.classList.toggle('voice-popup-panel-fullscreen', !!voiceState.fullscreen && usePanelBounds);
		if(voiceState.ui?.maximizeBtn){
			voiceState.ui.maximizeBtn.setAttribute('aria-pressed', voiceState.fullscreen ? 'true' : 'false');
		}
	}

	function getVoicePopupPanelRect(){
		const main = typeof document !== 'undefined' ? document.getElementById('main') : null;
		if(!main) return null;
		const rect = main.getBoundingClientRect();
		if(!rect || rect.width <= 0 || rect.height <= 0) return null;
		return rect;
	}

	function setVoicePopupFullscreen(enable){
		const nextState = fullscreenOnly ? true : !!enable;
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
			const panelRect = getVoicePopupPanelRect();
			if(panelRect){
				Object.assign(voiceState.popup.style, {
					top: `${Math.round(panelRect.top)}px`,
					left: `${Math.round(panelRect.left)}px`,
					right: 'auto',
					bottom: 'auto',
					width: `${Math.round(panelRect.width)}px`,
					height: `${Math.round(panelRect.height)}px`
				});
			}else{
				Object.assign(voiceState.popup.style, {
					top: '0px',
					left: '0px',
					right: 'auto',
					bottom: 'auto',
					width: '100vw',
					height: '100vh'
				});
			}
		}else{
			restoreVoicePopupInlineStyles(voiceState.prevPopupStyles);
			voiceState.prevPopupStyles = null;
		}
	}

	function toggleVoicePopupFullscreen(){
		if(fullscreenOnly) return;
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
		if(fullscreenOnly) return;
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

	async function ensureVoiceAuthorization(roomId, channelId){
		const targetRoomId = roomId || '';
		const targetChannelId = channelId || '';
		const sameScope = voiceState.tokenRoomId === targetRoomId && voiceState.tokenChannelId === targetChannelId;
		if(sameScope && voiceState.token && voiceState.expiresAt && (voiceState.expiresAt - Date.now()) > VOICE_TOKEN_BUFFER_MS && voiceState.url){
			return;
		}
		const data = await api('/voice/token', 'POST', { roomId: targetRoomId, channelId: targetChannelId });
		voiceState.token = data.token;
		voiceState.expiresAt = data.expiresAt || (Date.now() + 60000);
		voiceState.tokenRoomId = targetRoomId;
		voiceState.tokenChannelId = targetChannelId;
		const config = await loadAppConfig();
		const configuredAddress = config?.voice_server_address || config?.voice_server_url || '';
		voiceState.url = resolveVoiceServerUrl(configuredAddress, data.url);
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
				voiceState.socket = null;
				handleVoiceDisconnect();
				cleanup();
			});
			ws.addEventListener('error', (err)=>{
				voiceState.socket = null;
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
		voiceState.participantRosterPrimed = false;
		voiceState.participants = [];
		setVoiceChannelParticipants(voiceState.currentRoomId, voiceState.currentChannelId, []);
		cleanupAllVoicePlaybackEntries();
		updateVoiceStatus('Voice disconnected');
		refreshVoiceControls();
	}

	function playVoicePresenceSound(url){
		try{
			if(!url) return;
			const audio = new Audio(url);
			audio.volume = 0.8;
			audio.play().catch(()=>{});
		}catch(e){}
	}

	function handleVoiceParticipantDelta(nextParticipants){
		if(!voiceState.joined) return;
		const selfId = getState()?.user?.uuid || '';
		const previousIds = new Set((voiceState.participants || []).map(entry=> normalizeVoiceUserId(entry?.userId)).filter(id=> id && id !== selfId));
		const nextIds = new Set((nextParticipants || []).map(entry=> normalizeVoiceUserId(entry?.userId)).filter(id=> id && id !== selfId));
		if(!voiceState.participantRosterPrimed){
			voiceState.participantRosterPrimed = true;
			return;
		}
		let joinedCount = 0;
		let leftCount = 0;
		nextIds.forEach(id=>{ if(!previousIds.has(id)) joinedCount += 1; });
		previousIds.forEach(id=>{ if(!nextIds.has(id)) leftCount += 1; });
		for(let i = 0; i < joinedCount; i += 1) playVoicePresenceSound(VOICE_JOIN_SOUND_URL);
		for(let i = 0; i < leftCount; i += 1) playVoicePresenceSound(VOICE_LEAVE_SOUND_URL);
	}

	function handleVoicePayload(payload){
		if(!payload || typeof payload !== 'object') return;
		switch(payload.type){
			case 'auth-ok':
				updateVoiceStatus('Voice server connected');
				break;
			case 'join-ack':
				voiceState.joined = true;
				voiceState.participantRosterPrimed = false;
				playVoicePresenceSound(VOICE_JOIN_SOUND_URL);
				updateVoiceStatus('Connected to voice');
				refreshVoiceControls();
				startVoiceRecorder().catch(()=>{ updateVoiceStatus('Microphone access blocked'); });
				updateVoiceMuteButton();
				sendVoiceMuteState();
				break;
			case 'leave-ack':
				voiceState.joined = false;
				voiceState.participantRosterPrimed = false;
				stopVoiceRecorder();
				updateVoiceStatus('Left voice channel');
				refreshVoiceControls();
				break;
			case 'participants':
				handleVoiceParticipantDelta(Array.isArray(payload.participants) ? payload.participants : []);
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
					voiceState.tokenRoomId = null;
					voiceState.tokenChannelId = null;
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
					${fullscreenOnly ? '' : '<button type="button" class="btn voice-popup-maximize" aria-label="Toggle fullscreen">□</button>'}
					${fullscreenOnly ? '' : '<button type="button" class="btn voice-popup-close" aria-label="Close">×</button>'}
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
			if(typeof ResizeObserver !== 'undefined'){
				voiceState.popupResizeObserver = new ResizeObserver(()=> updateVoiceParticipantsGridLayout());
				voiceState.popupResizeObserver.observe(popup);
			}
			if(fullscreenOnly) setVoicePopupFullscreen(true);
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
			voiceState.ui.muteBtn.disabled = false;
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

	function updateVoiceParticipantsGridLayout(participantCount){
		const container = voiceState.ui?.participants;
		if(!container) return;
		const count = Number.isFinite(participantCount)
			? participantCount
			: container.querySelectorAll('.voice-participant-card[data-uuid]').length;
		if(!count){
			container.style.gridTemplateColumns = '';
			container.dataset.gridColumns = '';
			container.dataset.gridRows = '';
			return;
		}
		const popupRect = voiceState.popup?.getBoundingClientRect();
		const isWideLayout = !popupRect || popupRect.width >= popupRect.height;
		let columns = 1;
		let rows = 1;
		if(isWideLayout){
			columns = Math.max(1, Math.ceil(Math.sqrt(count)));
			rows = Math.max(1, Math.ceil(count / columns));
		}else{
			rows = Math.max(1, Math.ceil(Math.sqrt(count)));
			columns = Math.max(1, Math.ceil(count / rows));
		}
		container.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
		container.dataset.gridColumns = String(columns);
		container.dataset.gridRows = String(rows);
	}

	async function renderVoiceParticipants(list, version){
		const state = getState();
		if(!voiceState.ui.participants) return;
		let normalized = Array.isArray(list) ? list.slice() : [];
		if(!voiceState.joined && state.user?.uuid){
			normalized = normalized.filter(entry=> entry?.userId !== state.user.uuid);
		}
		await ensureVoiceParticipantProfiles(normalized);
		if(version !== voiceState.participantsRenderVersion || !voiceState.ui.participants) return;
		if(!normalized.length){
			voiceState.ui.participants.innerHTML = '<div class="voice-participant-empty">No one is here yet.</div>';
			updateVoiceParticipantsGridLayout(0);
			return;
		}
		voiceState.ui.participants.innerHTML = normalized.map(renderVoiceParticipantCard).join('');
		updateVoiceParticipantsGridLayout(normalized.length);
		applyVoiceSpeakingHighlights();
	}

	async function ensureVoiceParticipantProfiles(list){
		const state = getState();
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
		const state = getState();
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
		const targetChannelId = channelRecord.id || '';
		const isCurrentChannel = voiceState.joined
			&& voiceState.currentRoomId === roomId
			&& voiceState.currentChannelId === targetChannelId;
		if(isCurrentChannel){
			if(voiceState.popupHidden || !voiceState.popup){
				ensureVoicePopup(roomId, channelRecord);
			}
			return;
		}
		voiceState.currentRoomId = roomId;
		voiceState.currentChannel = channelRecord;
		voiceState.currentChannelId = channelRecord.id;
		voiceState.participants = [];
		voiceState.participantRosterPrimed = false;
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
		voiceState.participantRosterPrimed = false;
		updateVoiceParticipantsList([]);
		updateVoiceStatus('Connecting…');
		refreshVoiceControls();
		try{
			await ensureVoiceAuthorization(roomId, channelRecord.id);
			try{
				await connectVoiceSocket();
			}catch(err){
				if(err && err.message === 'invalid_token'){
					await ensureVoiceAuthorization(roomId, channelRecord.id);
					await connectVoiceSocket();
				}else{
					throw err;
				}
			}
			if(!voiceState.socket || voiceState.socket.readyState !== WebSocket.OPEN){
				throw new Error('voice_socket_closed');
			}
			voiceState.socket.send(JSON.stringify({ type: 'join-voice', roomId, channelId: channelRecord.id, token: voiceState.token }));
		}catch(err){
			updateVoiceStatus('Voice unavailable');
			refreshVoiceControls();
			throw err;
		}
	}

	function leaveVoiceChannel(reason){
		const state = getState();
		const wasJoined = !!voiceState.joined;
		if(voiceState.pendingVoiceJoinTimer){
			clearTimeout(voiceState.pendingVoiceJoinTimer);
			voiceState.pendingVoiceJoinTimer = null;
		}
		setVoiceChannelParticipants(voiceState.currentRoomId, voiceState.currentChannelId, []);
		if(voiceState.socket && voiceState.ready){
			try{ voiceState.socket.send(JSON.stringify({ type: 'leave-voice' })); }catch(e){}
		}
		voiceState.joined = false;
		voiceState.participantRosterPrimed = false;
		if(voiceState.speakingTimers){
			Object.values(voiceState.speakingTimers).forEach(timer=> clearTimeout(timer));
			voiceState.speakingTimers = {};
		}
		if(state.user?.uuid){
			voiceState.participants = (voiceState.participants || []).filter(p=> p.userId !== state.user.uuid);
			updateVoiceParticipantsList(voiceState.participants);
		}
		if(wasJoined){
			playVoicePresenceSound(VOICE_LEAVE_SOUND_URL);
		}
		cleanupAllVoicePlaybackEntries();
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
		voiceState.muted = !voiceState.muted;
		persistVoiceMutePreference();
		applyVoiceMuteToStreamTracks();
		updateVoiceMuteButton();
		sendVoiceMuteState();
	}

	function updateVoiceMuteButton(){
		if(voiceState.ui.muteBtn){
			voiceState.ui.muteBtn.dataset.muted = voiceState.muted ? '1' : '0';
			voiceState.ui.muteBtn.setAttribute('aria-pressed', voiceState.muted ? 'true' : 'false');
			voiceState.ui.muteBtn.classList.toggle('is-muted', !!voiceState.muted);
			voiceState.ui.muteBtn.textContent = voiceState.muted ? 'Unmute' : 'Mute';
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

	function pickVoiceRecorderOptions(){
		if(typeof MediaRecorder === 'undefined') return null;
		const options = { audioBitsPerSecond: getVoiceRecorderAudioBitsPerSecond() };
		if(typeof MediaRecorder.isTypeSupported === 'function'){
			for(const candidate of VOICE_RECORDER_MIME_CANDIDATES){
				try{
					if(candidate && MediaRecorder.isTypeSupported(candidate)){
						options.mimeType = candidate;
						break;
					}
				}catch(e){}
			}
		}
		return options;
	}

	function applyVoiceMuteToStreamTracks(){
		if(!voiceState.mediaStream) return;
		const enabled = !voiceState.muted;
		try{
			voiceState.mediaStream.getAudioTracks().forEach(track=>{
				track.enabled = enabled;
			});
		}catch(e){}
	}

	function clearVoiceRecorderChunkTimer(){
		if(!voiceState.mediaRecorderChunkTimer) return;
		clearTimeout(voiceState.mediaRecorderChunkTimer);
		voiceState.mediaRecorderChunkTimer = null;
	}

	function ensureVoiceAudioContext(){
		const AudioContextImpl = typeof window !== 'undefined'
			? (window.AudioContext || window.webkitAudioContext)
			: null;
		if(!AudioContextImpl) return null;
		if(!voiceState.audioContext){
			voiceState.audioContext = new AudioContextImpl();
		}
		if(voiceState.audioContext.state === 'suspended'){
			voiceState.audioContext.resume().catch(()=>{});
		}
		return voiceState.audioContext;
	}

	function releaseVoiceRecorder(recorder, stream){
		clearVoiceRecorderChunkTimer();
		if(voiceState.mediaRecorder === recorder){
			voiceState.mediaRecorder = null;
		}
		if(voiceState.mediaStream === stream){
			voiceState.mediaStream = null;
		}
		try{ stream?.getTracks?.().forEach(track=> track.stop()); }catch(e){}
	}

	function releaseVoiceCaptureNodes(){
		if(voiceState.captureProcessorNode){
			try{ voiceState.captureProcessorNode.disconnect(); }catch(e){}
			voiceState.captureProcessorNode.onaudioprocess = null;
			voiceState.captureProcessorNode = null;
		}
		if(voiceState.captureMuteNode){
			try{ voiceState.captureMuteNode.disconnect(); }catch(e){}
			voiceState.captureMuteNode = null;
		}
		if(voiceState.captureSourceNode){
			try{ voiceState.captureSourceNode.disconnect(); }catch(e){}
			voiceState.captureSourceNode = null;
		}
	}

	function stopVoiceCaptureStream(){
		releaseVoiceCaptureNodes();
		if(voiceState.mediaStream){
			try{ voiceState.mediaStream.getTracks().forEach(track=> track.stop()); }catch(e){}
			voiceState.mediaStream = null;
		}
	}

	function scheduleVoiceRecorderChunk(recorder){
		if(!recorder || voiceState.mediaRecorder !== recorder) return;
		clearVoiceRecorderChunkTimer();
		voiceState.mediaRecorderChunkTimer = setTimeout(()=>{
			if(voiceState.mediaRecorder !== recorder) return;
			if(recorder.state !== 'recording') return;
			try{ recorder.stop(); }catch(e){}
		}, VOICE_CHUNK_INTERVAL_MS);
	}

	async function startVoiceRecorder(){
		if(voiceState.mediaRecorder || voiceState.captureProcessorNode) return;
		const stream = await acquireVoiceStream();
		voiceState.mediaStream = stream;
		const audioContext = ensureVoiceAudioContext();
		if(audioContext && typeof audioContext.createMediaStreamSource === 'function' && typeof audioContext.createScriptProcessor === 'function'){
			voiceState.captureSampleRate = Number(audioContext.sampleRate) || 48000;
			const sourceNode = audioContext.createMediaStreamSource(stream);
			const processorNode = audioContext.createScriptProcessor(VOICE_PCM_BUFFER_SIZE, VOICE_PCM_CHANNELS, VOICE_PCM_CHANNELS);
			const muteNode = typeof audioContext.createGain === 'function' ? audioContext.createGain() : null;
			voiceState.captureSourceNode = sourceNode;
			voiceState.captureProcessorNode = processorNode;
			voiceState.captureMuteNode = muteNode;
			applyVoiceMuteToStreamTracks();
			processorNode.onaudioprocess = (event)=>{
				if(!voiceState.joined || !voiceState.ready || voiceState.muted) return;
				const inputBuffer = event && event.inputBuffer;
				if(!inputBuffer || inputBuffer.numberOfChannels < 1) return;
				const channelData = inputBuffer.getChannelData(0);
				if(!channelData || !channelData.length) return;
				try{
					const pcmBuffer = float32ToPcm16ArrayBuffer(channelData);
					sendVoiceChunk(arrayBufferToBase64(pcmBuffer), `audio/pcm;codec=s16le;rate=${voiceState.captureSampleRate};channels=1`);
				}catch(err){
					console.warn('voice pcm chunk failed', err);
				}
			};
			sourceNode.connect(processorNode);
			if(muteNode){
				muteNode.gain.value = 0;
				processorNode.connect(muteNode);
				muteNode.connect(audioContext.destination);
			}else{
				processorNode.connect(audioContext.destination);
			}
			return;
		}
		const options = pickVoiceRecorderOptions();
		const recorder = options ? new MediaRecorder(stream, options) : null;
		if(!recorder){
			stopVoiceCaptureStream();
			throw new Error('media-recorder-missing');
		}
		voiceState.mediaRecorder = recorder;
		recorder._voiceStopRequested = false;
		applyVoiceMuteToStreamTracks();
		recorder.addEventListener('dataavailable', async (ev)=>{
			if(!ev.data || !ev.data.size || voiceState.muted) return;
			try{
				const base64 = await blobToBase64(ev.data);
				sendVoiceChunk(base64, recorder.mimeType || options.mimeType || 'audio/webm;codecs=opus');
			}catch(err){ console.warn('voice chunk failed', err); }
		});
		recorder.addEventListener('stop', ()=>{
			const shouldContinue = voiceState.mediaRecorder === recorder && !recorder._voiceStopRequested && voiceState.joined && voiceState.ready;
			if(shouldContinue){
				try{
					recorder.start();
					scheduleVoiceRecorderChunk(recorder);
					return;
				}catch(err){
					console.warn('voice recorder restart failed', err);
				}
			}
			releaseVoiceRecorder(recorder, stream);
		});
		recorder.start();
		scheduleVoiceRecorderChunk(recorder);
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
		if(voiceState.captureProcessorNode || voiceState.captureSourceNode){
			stopVoiceCaptureStream();
		}
		if(voiceState.mediaRecorder){
			const recorder = voiceState.mediaRecorder;
			recorder._voiceStopRequested = true;
			clearVoiceRecorderChunkTimer();
			if(recorder.state !== 'inactive'){
				try{ recorder.stop(); }catch(e){}
			}else{
				releaseVoiceRecorder(recorder, voiceState.mediaStream);
			}
		}
		if(voiceState.mediaStream && !voiceState.mediaRecorder && !voiceState.captureProcessorNode && !voiceState.captureSourceNode){
			try{ voiceState.mediaStream.getTracks().forEach(track=> track.stop()); }catch(e){}
			voiceState.mediaStream = null;
		}
	}

	function sendVoiceChunk(base64, mimeType){
		const state = getState();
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

	function normalizeVoiceUserId(userId){
		const value = typeof userId === 'string' && userId.trim() ? userId.trim() : 'unknown';
		return value;
	}

	function pruneIncomingPlaybackCursors(entries){
		const keep = new Set((entries || []).map(entry=> normalizeVoiceUserId(entry?.userId)));
		voicePlaybackEntries.forEach((entry, key)=>{
			if(!keep.has(key)){
				cleanupVoicePlaybackEntry(key);
			}
		});
	}

	function ensureVoicePlaybackEntry(userId){
		const normalized = normalizeVoiceUserId(userId);
		if(voicePlaybackEntries.has(normalized)) return voicePlaybackEntries.get(normalized);
		const entry = {
			userId: normalized,
			cleanupTimer: null,
			playbackPromise: Promise.resolve(),
			nextPlaybackTime: 0,
			sources: new Set()
		};
		voicePlaybackEntries.set(normalized, entry);
		return entry;
	}

	function scheduleVoicePlaybackCleanup(entry){
		if(!entry) return;
		if(entry.cleanupTimer){
			clearTimeout(entry.cleanupTimer);
		}
		entry.cleanupTimer = setTimeout(()=>{
			cleanupVoicePlaybackEntry(entry.userId);
		}, VOICE_PLAYBACK_IDLE_MS);
	}

	function playDecodedVoiceBuffer(entry, audioBuffer){
		if(!entry || !audioBuffer) return Promise.resolve(false);
		const audioContext = ensureVoiceAudioContext();
		if(!audioContext) return Promise.resolve(false);
		if(entry.cleanupTimer){
			clearTimeout(entry.cleanupTimer);
			entry.cleanupTimer = null;
		}
		const now = audioContext.currentTime;
		const earliestStart = now + VOICE_PLAYBACK_LEAD_SECONDS;
		let startTime = entry.nextPlaybackTime > earliestStart ? entry.nextPlaybackTime : earliestStart;
		if(startTime - earliestStart > VOICE_MAX_BUFFERED_SECONDS){
			startTime = earliestStart;
		}
		const source = audioContext.createBufferSource();
		source.buffer = audioBuffer;
		source.connect(audioContext.destination);
		entry.sources.add(source);
		entry.nextPlaybackTime = startTime + audioBuffer.duration;
		const finalize = ()=>{
			entry.sources.delete(source);
			try{ source.disconnect(); }catch(e){}
			scheduleVoicePlaybackCleanup(entry);
		};
		source.addEventListener('ended', finalize, { once: true });
		try{
			source.start(startTime);
		}catch(err){
			console.warn('voice playback blocked', err);
			finalize();
			return Promise.resolve(false);
		}
		return Promise.resolve(true);
	}

	function cleanupVoicePlaybackEntry(userId){
		const normalized = normalizeVoiceUserId(userId);
		const entry = voicePlaybackEntries.get(normalized);
		if(!entry) return;
		voicePlaybackEntries.delete(normalized);
		if(entry.cleanupTimer){
			clearTimeout(entry.cleanupTimer);
		}
		entry.sources.forEach(source=>{
			try{ source.stop(); }catch(e){}
			try{ source.disconnect(); }catch(e){}
		});
		entry.sources.clear();
		entry.nextPlaybackTime = 0;
		entry.playbackPromise = Promise.resolve();
	}

	function cleanupAllVoicePlaybackEntries(){
		Array.from(voicePlaybackEntries.keys()).forEach(key=> cleanupVoicePlaybackEntry(key));
	}

	function queueIncomingVoicePlayback(userId, arrayBuffer, mimeType){
		const entry = ensureVoicePlaybackEntry(userId);
		if(!entry) return false;
		const audioContext = ensureVoiceAudioContext();
		if(!audioContext) return false;
		const chunkBuffer = arrayBuffer.slice(0);
		entry.playbackPromise = entry.playbackPromise
			.catch(()=>{})
			.then(()=> decodeIncomingVoiceChunk(audioContext, chunkBuffer, mimeType))
			.then(audioBuffer=> playDecodedVoiceBuffer(entry, audioBuffer))
			.catch(err=>{
				console.warn('voice playback failed', err);
				entry.nextPlaybackTime = 0;
				scheduleVoicePlaybackCleanup(entry);
				return false;
			});
		return true;
	}

	function playIncomingVoiceChunk(payload){
		if(!payload || !payload.chunk) return;
		if(payload.userId) markVoiceParticipantSpeaking(payload.userId);
		try{
			const buffer = base64ToArrayBuffer(payload.chunk);
			queueIncomingVoicePlayback(payload.userId, buffer, payload.mimeType);
		}catch(e){ console.warn('voice playback failed', e); }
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
		for(let i = 0; i < len; i++){
			bytes[i] = binaryString.charCodeAt(i);
		}
		return bytes.buffer;
	}

	function float32ToPcm16ArrayBuffer(samples){
		const buffer = new ArrayBuffer(samples.length * 2);
		const view = new DataView(buffer);
		for(let index = 0; index < samples.length; index += 1){
			const sample = Math.max(-1, Math.min(1, Number(samples[index]) || 0));
			const value = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
			view.setInt16(index * 2, Math.round(value), true);
		}
		return buffer;
	}

	function arrayBufferToBase64(arrayBuffer){
		const bytes = new Uint8Array(arrayBuffer);
		let binary = '';
		const chunkSize = 0x8000;
		for(let offset = 0; offset < bytes.length; offset += chunkSize){
			const chunk = bytes.subarray(offset, offset + chunkSize);
			binary += String.fromCharCode(...chunk);
		}
		return btoa(binary);
	}

	function parsePcmMimeType(mimeType){
		const raw = String(mimeType || '').trim().toLowerCase();
		if(!raw.startsWith('audio/pcm')) return null;
		const rateMatch = raw.match(/rate=(\d+)/);
		const channelsMatch = raw.match(/channels=(\d+)/);
		return {
			rate: rateMatch ? Number(rateMatch[1]) : 48000,
			channels: channelsMatch ? Number(channelsMatch[1]) : 1
		};
	}

	function decodePcm16AudioBuffer(audioContext, arrayBuffer, pcmMeta){
		const rate = Number.isFinite(pcmMeta?.rate) && pcmMeta.rate > 0 ? pcmMeta.rate : 48000;
		const channels = Number.isFinite(pcmMeta?.channels) && pcmMeta.channels > 0 ? pcmMeta.channels : 1;
		const frameCount = Math.floor(arrayBuffer.byteLength / (2 * channels));
		if(!frameCount) throw new Error('pcm_empty');
		const audioBuffer = audioContext.createBuffer(channels, frameCount, rate);
		const view = new DataView(arrayBuffer);
		for(let channelIndex = 0; channelIndex < channels; channelIndex += 1){
			const output = audioBuffer.getChannelData(channelIndex);
			for(let frameIndex = 0; frameIndex < frameCount; frameIndex += 1){
				const offset = (frameIndex * channels + channelIndex) * 2;
				output[frameIndex] = view.getInt16(offset, true) / 0x8000;
			}
		}
		return audioBuffer;
	}

	function decodeIncomingVoiceChunk(audioContext, chunkBuffer, mimeType){
		const pcmMeta = parsePcmMimeType(mimeType);
		if(pcmMeta) return Promise.resolve(decodePcm16AudioBuffer(audioContext, chunkBuffer, pcmMeta));
		return audioContext.decodeAudioData(chunkBuffer);
	}

	if(typeof window !== 'undefined'){
		window.addEventListener('beforeunload', ()=>{
			leaveVoiceChannel('page-unload');
		});
	}

	loadVoiceDevicePreference();
	loadVoiceMutePreference();
	updateVoiceMuteButton();
	updateSpeedDialVoiceUi();

	return {
		voiceState,
		voiceChannelParticipants,
		applyVoiceParticipantsUpdate,
		splitVoiceChannelMapKey,
		refreshVoiceChannelParticipants,
		openVoiceChannel,
		leaveVoiceChannel,
		toggleVoiceMute,
		setPreferredVoiceDevice,
		toggleVoicePopupVisibility,
		updateVoiceChrome,
		hideVoicePopup
	};
}
