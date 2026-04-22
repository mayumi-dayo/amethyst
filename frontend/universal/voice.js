import { normalizeVoiceServerAddress } from '/universal/tls.js';

export function initVoice({
	getState,
	api,
	escapeHtml,
	escapeHtmlAttr,
	getUser,
	updateSpeedDialVoiceUi,
	setSpeedDialFeedback
} = {}){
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
	const APP_CONF_PATH = '/app.conf';
	let appConfig = null;
	let appConfigPromise = null;
	const voiceChannelParticipants = new Map();
	const VOICE_TOKEN_BUFFER_MS = 5000;
	const VOICE_CHUNK_INTERVAL_MS = 750;
	const VOICE_DEVICE_ID_KEY = 'voice:inputDeviceId';
	const VOICE_DEVICE_LABEL_KEY = 'voice:inputDeviceLabel';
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
		const data = await api('/voice/token', 'POST', {});
		voiceState.token = data.token;
		voiceState.expiresAt = data.expiresAt || (Date.now() + 60000);
		const config = await loadAppConfig();
		const configuredAddress = config?.voice_server_address || config?.voice_server_address || '';
		voiceState.url = normalizeVoiceServerAddress(configuredAddress || data.url) || configuredAddress || data.url;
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
			return;
		}
		voiceState.ui.participants.innerHTML = normalized.map(renderVoiceParticipantCard).join('');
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
		const state = getState();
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
		}catch(e){ }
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
			if(entry.mediaSource && entry.mediaSource.readyState === 'open'){
				try{ entry.mediaSource.endOfStream(); }catch(e){}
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
		const keep = new Set((entries || []).map(entry=> normalizeVoiceUserId(entry?.userId)));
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
		for(let i = 0; i < len; i++){
			bytes[i] = binaryString.charCodeAt(i);
		}
		return bytes.buffer;
	}

	if(typeof window !== 'undefined'){
		window.addEventListener('beforeunload', ()=>{
			leaveVoiceChannel('page-unload');
		});
	}

	loadVoiceDevicePreference();
	updateSpeedDialVoiceUi();

	return {
		voiceState,
		voiceChannelParticipants,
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
