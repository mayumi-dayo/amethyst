export function escapeHtml(s=''){ return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
export function escapeHtmlAttr(s=''){ return String(s).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

const knownCodeBlockInfoStrings = new Set([
	'bash','c','cpp','csharp','cs','css','dart','diff','go','graphql','haskell','html','ini','java','javascript','js','json',
	'jsx','kotlin','kt','lua','markdown','md','objective-c','objc','patch','perl','php','plain','plaintext','powershell','ps1',
	'py','python','r','rb','ruby','rs','rust','sass','scala','scss','shell','sh','sql','swift','text','toml','ts','tsx',
	'typescript','xml','yaml','yml','zsh'
]);

function getMarkdownAudioFallbackLabel(url, alt=''){
	const preferred = String(alt || '').trim();
	if(preferred) return preferred;
	try{
		const parsed = new URL(String(url || ''), window.location.origin);
		const segment = parsed.pathname.split('/').filter(Boolean).pop() || '';
		return decodeURIComponent(segment) || 'audio';
	}catch(e){
		return 'audio';
	}
}

function renderMediaEmbed(url, alt=''){
	const normalizedUrl = String(url || '');
	const safeUrl = escapeHtmlAttr(normalizedUrl);
	const safeAlt = escapeHtmlAttr(alt);
	const fallbackLabel = getMarkdownAudioFallbackLabel(normalizedUrl, alt);
	const safeFallbackLabel = escapeHtml(fallbackLabel);
	const safeFallbackAttr = escapeHtmlAttr(fallbackLabel);
	if(/\.(mp3|wav|ogg|m4a|aac|flac|opus)(\?.*)?$/i.test(normalizedUrl)){
		return `<span class="md-audio-player" data-audio-title="${safeAlt}" data-audio-fallback-name="${safeFallbackAttr}"><span class="md-audio-header"><span class="md-audio-header-copy"><span class="md-audio-title" hidden></span><span class="md-audio-subtitle" hidden></span><span class="md-audio-filename">${safeFallbackLabel}</span></span></span><audio class="md-audio-element" preload="metadata" src="${safeUrl}"></audio><span class="md-audio-controls"><button type="button" class="md-audio-toggle" aria-label="Play audio">Play</button><span class="md-audio-time md-audio-current">0:00</span><input type="range" class="md-audio-scrubber" min="0" max="0" step="0.1" value="0" disabled /><span class="md-audio-time md-audio-duration">0:00</span><span class="md-audio-meta"><span class="md-audio-bitrate">-- kbs</span><span class="md-audio-filesize">--</span></span><a class="md-audio-download" href="${safeUrl}" download aria-label="Download audio" title="Download audio">⇩</a></span></span>`;
	}
	if(/\.(mp4|webm|ogg|mov|m4v)(\?.*)?$/i.test(normalizedUrl)){
		return `<video controls preload="metadata" src="${safeUrl}" title="${safeAlt}"></video>`;
	}
	if(/\.(png|jpe?g|gif|webp|bmp|svg|avif)(\?.*)?$/i.test(normalizedUrl)){
		return `<a class="md-image-link" href="${safeUrl}" target="_blank" rel="noopener noreferrer"><img src="${safeUrl}" alt="${safeAlt}" loading="lazy"/></a>`;
	}
	return '';
}

function renderInlineMarkdown(value=''){
	let inline = String(value || '');
	inline = inline.replace(/\r\n?/g, '\n');
	inline = inline.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
	inline = inline.replace(/\*\*([^\*]+)\*\*/g, '<strong>$1</strong>');
	inline = inline.replace(/\*([^\*]+)\*/g, '<em>$1</em>');
	inline = inline.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (m, alt, url)=>{
		const mediaHtml = renderMediaEmbed(String(url || ''), alt);
		if(mediaHtml) return mediaHtml;
		return `<a href="${escapeHtmlAttr(String(url || ''))}" target="_blank" rel="noopener noreferrer">${escapeHtml(alt || url || '')}</a>`;
	});
	inline = inline.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (m, text, url)=>{
		const mediaHtml = renderMediaEmbed(String(url || ''), text);
		if(mediaHtml) return mediaHtml;
		return `<a href="${escapeHtmlAttr(String(url || ''))}" target="_blank" rel="noopener noreferrer">${escapeHtml(text)}</a>`;
	});
	inline = inline.replace(/(?<!["'>])(https?:\/\/|ftp:\/\/)([^\s<>"]+)/gi, (match, protocol, rest)=>{
		const fullUrl = protocol + rest;
		const mediaHtml = renderMediaEmbed(fullUrl);
		if(mediaHtml) return mediaHtml;
		return `<a href="${escapeHtmlAttr(fullUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(fullUrl)}</a>`;
	});
	return inline.replace(/\n/g,'<br/>');
}

function buildSpoilerHtml(value=''){
	const spoilerBody = renderInlineMarkdown(value);
	const mediaClass = /class="md-image-link"|<video\b/i.test(spoilerBody) ? ' md-spoiler-media' : '';
	return `<span class="md-spoiler${mediaClass}" tabindex="0" role="button" aria-expanded="false" aria-label="Reveal spoiler"><span class="md-spoiler-content">${spoilerBody}</span></span>`;
}

export function renderMarkdown(md=''){
	try{
		let s = String(md);
		s = s.replace(/\r\n?/g, '\n');
		s = s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
		const codeBlocks = [];
		s = s.replace(/```([^\n`]*)\n?([\s\S]*?)```/g, (m, infoLine, code)=>{
			const index = codeBlocks.length;
			const normalizedInfoLine = String(infoLine || '');
			const trimmedInfo = normalizedInfoLine.trim().toLowerCase();
			let normalizedCode = String(code || '').replace(/\r\n?/g, '\n');
			if(normalizedInfoLine && !knownCodeBlockInfoStrings.has(trimmedInfo)){
				normalizedCode = `${normalizedInfoLine}\n${normalizedCode}`;
			}
			normalizedCode = normalizedCode.replace(/^\n+|\n+$/g, '');
			codeBlocks.push(`<pre><code>${normalizedCode}</code></pre>`);
			return `\u0000CODEBLOCK${index}\u0000`;
		});
		const spoilers = [];
		s = s.replace(/\|\|([\s\S]+?)\|\|/g, (m, value)=>{
			const index = spoilers.length;
			spoilers.push(buildSpoilerHtml(value));
			return `\u0000SPOILER${index}\u0000`;
		});
		s = s.replace(/(^|\n)-#\s+(.+?)(?=\n|$)/g, '$1<small class="muted">$2</small>');
		s = s.replace(/(^|\n)###\s+(.+?)(?=\n|$)/g, '$1<h3>$2</h3>');
		s = s.replace(/(^|\n)##\s+(.+?)(?=\n|$)/g, '$1<h2>$2</h2>');
		s = s.replace(/(^|\n)#\s+(.+?)(?=\n|$)/g, '$1<h1>$2</h1>');
		s = s.replace(/\*\*([^\*]+)\*\*/g, '<strong>$1</strong>');
		s = s.replace(/\*([^\*]+)\*/g, '<em>$1</em>');
		s = s.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (m, alt, url)=>{
			const normalizedUrl = String(url || '');
			const mediaHtml = renderMediaEmbed(normalizedUrl, alt);
			if(mediaHtml) return mediaHtml;
			return `<a href="${escapeHtmlAttr(normalizedUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(alt || normalizedUrl)}</a>`;
		});
		s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (m, text, url)=>{
			const normalizedUrl = String(url || '');
			const mediaHtml = renderMediaEmbed(normalizedUrl, text);
			if(mediaHtml) return mediaHtml;
			return `<a href="${escapeHtmlAttr(normalizedUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(text)}</a>`;
		});
		s = s.replace(/(?<!["'>])(https?:\/\/|ftp:\/\/)([^\s<>"]+)/gi, (match, protocol, rest)=>{
			const fullUrl = protocol + rest;
			const mediaHtml = renderMediaEmbed(fullUrl);
			if(mediaHtml) return mediaHtml;
			return `<a href="${escapeHtmlAttr(fullUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(fullUrl)}</a>`;
		});
		const parts = s.split(/\n{2,}/).map(part => `<p>${part.replace(/\n/g,'<br/>')}</p>`);
		return parts.join('')
			.replace(/\u0000SPOILER(\d+)\u0000/g, (m, index)=> spoilers[Number(index)] || '')
			.replace(/<p>\s*\u0000CODEBLOCK(\d+)\u0000\s*<\/p>/g, (m, index)=> codeBlocks[Number(index)] || '')
			.replace(/\u0000CODEBLOCK(\d+)\u0000/g, (m, index)=> codeBlocks[Number(index)] || '');
	}catch(e){
		return `<p>${escapeHtml(md)}</p>`;
	}
}

const initializedMarkdownAudioPlayers = new WeakSet();
const markdownAudioFileInfoCache = new Map();
let markdownAudioHandlersBound = false;
let markdownAudioObserver = null;

function formatMarkdownAudioTime(value){
	const totalSeconds = Math.max(0, Math.floor(Number(value) || 0));
	const hours = Math.floor(totalSeconds / 3600);
	const minutes = Math.floor((totalSeconds % 3600) / 60);
	const seconds = totalSeconds % 60;
	if(hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
	return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function formatMarkdownAudioFileSize(bytes){
	const normalizedBytes = Number(bytes);
	if(!(normalizedBytes > 0)) return '--';
	if(normalizedBytes >= 1024 * 1024 * 1024) return `${(normalizedBytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
	if(normalizedBytes >= 1024 * 1024) return `${(normalizedBytes / (1024 * 1024)).toFixed(1)} MB`;
	if(normalizedBytes >= 1024) return `${Math.round(normalizedBytes / 1024)} KB`;
	return `${Math.round(normalizedBytes)} B`;
}

function formatMarkdownAudioBitrate(bytes, durationSeconds){
	const normalizedBytes = Number(bytes);
	const normalizedDuration = Number(durationSeconds);
	if(!(normalizedBytes > 0) || !(normalizedDuration > 0)) return '-- kbs';
	return `${Math.round((normalizedBytes * 8) / normalizedDuration / 1000)} kbs`;
}

function getMarkdownAudioFileInfo(url){
	const normalizedUrl = String(url || '');
	if(!normalizedUrl) return Promise.resolve(null);
	if(markdownAudioFileInfoCache.has(normalizedUrl)) return markdownAudioFileInfoCache.get(normalizedUrl);
	const request = (async()=>{
		if(typeof fetch !== 'function') return null;
		try{
			const parsedUrl = new URL(normalizedUrl, window.location.origin);
			if(parsedUrl.origin === window.location.origin && parsedUrl.pathname.startsWith('/uploads/')){
				const response = await fetch(`/api/upload-metadata?url=${encodeURIComponent(parsedUrl.pathname)}`, { credentials: 'same-origin' });
				if(response?.ok){
					const payload = await response.json().catch(()=> null);
					if(payload && typeof payload === 'object'){
						const metadata = payload.metadata && typeof payload.metadata === 'object' ? payload.metadata : null;
						return {
							bytes: Number(payload.size) || 0,
							originalName: typeof payload.originalName === 'string' ? payload.originalName : '',
							title: typeof metadata?.title === 'string' ? metadata.title : '',
							artist: typeof metadata?.artist === 'string' ? metadata.artist : '',
							album: typeof metadata?.album === 'string' ? metadata.album : '',
							pictureUrl: typeof metadata?.pictureUrl === 'string' ? metadata.pictureUrl : ''
						};
					}
				}
			}
		}catch(e){}
		try{
			const response = await fetch(normalizedUrl, { method: 'HEAD', credentials: 'same-origin' });
			if(!response?.ok) return null;
			const headerValue = response.headers.get('content-length');
			const bytes = Number(headerValue || 0);
			return bytes > 0 ? { bytes } : null;
		}catch(e){
			return null;
		}
	})();
	markdownAudioFileInfoCache.set(normalizedUrl, request);
	return request;
}

function syncMarkdownAudioHeader(player, fileInfo){
	if(!player) return;
	const header = player.querySelector('.md-audio-header');
	const headerCopy = player.querySelector('.md-audio-header-copy');
	let cover = player.querySelector('.md-audio-cover');
	const title = player.querySelector('.md-audio-title');
	const subtitle = player.querySelector('.md-audio-subtitle');
	const filename = player.querySelector('.md-audio-filename');
	const fallbackName = String(player.dataset?.audioFallbackName || player.dataset?.audioTitle || '').trim() || 'audio';
	const originalName = String(fileInfo?.originalName || '').trim() || fallbackName;
	const titleText = String(fileInfo?.title || '').trim();
	const artistText = String(fileInfo?.artist || '').trim();
	const albumText = String(fileInfo?.album || '').trim();
	const subtitleText = [artistText, albumText].filter(Boolean).join(' - ');
	const hasMetadata = !!(titleText || artistText || albumText);
	const pictureUrl = String(fileInfo?.pictureUrl || '').trim();
	if(hasMetadata && pictureUrl && header instanceof Element && headerCopy instanceof Element){
		if(!(cover instanceof HTMLImageElement)){
			cover = document.createElement('img');
			cover.className = 'md-audio-cover';
			cover.alt = 'Album art';
			header.insertBefore(cover, headerCopy);
		}
		cover.src = pictureUrl;
	}else if(cover instanceof HTMLImageElement){
		cover.remove();
	}
	if(title){
		title.textContent = hasMetadata ? (titleText || originalName) : '';
		title.hidden = !hasMetadata;
	}
	if(subtitle){
		subtitle.textContent = hasMetadata ? subtitleText : '';
		subtitle.hidden = !hasMetadata || !subtitleText;
	}
	if(filename){
		filename.textContent = hasMetadata ? '' : originalName;
		filename.hidden = hasMetadata;
	}
}

function syncMarkdownAudioPlayer(player){
	if(!player) return;
	const audio = player.querySelector('.md-audio-element');
	const toggle = player.querySelector('.md-audio-toggle');
	const scrubber = player.querySelector('.md-audio-scrubber');
	const current = player.querySelector('.md-audio-current');
	const duration = player.querySelector('.md-audio-duration');
	const bitrate = player.querySelector('.md-audio-bitrate');
	const filesize = player.querySelector('.md-audio-filesize');
	if(!(audio instanceof HTMLAudioElement)) return;
	const durationValue = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
	const currentValue = Number.isFinite(audio.currentTime) && audio.currentTime > 0 ? Math.min(audio.currentTime, durationValue || audio.currentTime) : 0;
	const fileInfo = player._markdownAudioFileInfo && typeof player._markdownAudioFileInfo === 'object' ? player._markdownAudioFileInfo : null;
	syncMarkdownAudioHeader(player, fileInfo);
	if(toggle){
		const isPaused = audio.paused || audio.ended;
		toggle.textContent = isPaused ? 'Play' : 'Pause';
		toggle.setAttribute('aria-label', isPaused ? 'Play audio' : 'Pause audio');
	}
	if(current) current.textContent = formatMarkdownAudioTime(currentValue);
	if(duration) duration.textContent = formatMarkdownAudioTime(durationValue);
	if(bitrate) bitrate.textContent = formatMarkdownAudioBitrate(fileInfo?.bytes, durationValue);
	if(filesize) filesize.textContent = formatMarkdownAudioFileSize(fileInfo?.bytes);
	if(scrubber){
		scrubber.disabled = !(durationValue > 0);
		scrubber.max = String(durationValue || 0);
		if(document.activeElement !== scrubber) scrubber.value = String(currentValue);
	}
}

function initializeMarkdownAudioPlayer(player){
	if(!(player instanceof Element) || initializedMarkdownAudioPlayers.has(player)) return;
	const audio = player.querySelector('.md-audio-element');
	const scrubber = player.querySelector('.md-audio-scrubber');
	if(!(audio instanceof HTMLAudioElement)) return;
	const sync = ()=> syncMarkdownAudioPlayer(player);
	const sourceUrl = audio.currentSrc || audio.getAttribute('src') || '';
	audio.addEventListener('loadedmetadata', sync);
	audio.addEventListener('durationchange', sync);
	audio.addEventListener('timeupdate', sync);
	audio.addEventListener('play', sync);
	audio.addEventListener('pause', sync);
	audio.addEventListener('ended', sync);
	if(sourceUrl){
		getMarkdownAudioFileInfo(sourceUrl).then(info=>{
			if(!player.isConnected) return;
			player._markdownAudioFileInfo = info;
			sync();
		});
	}
	if(scrubber instanceof HTMLInputElement){
		scrubber.addEventListener('input', ()=>{
			const nextValue = Number(scrubber.value || 0);
			if(Number.isFinite(nextValue)){
				audio.currentTime = nextValue;
				sync();
			}
		});
	}
	initializedMarkdownAudioPlayers.add(player);
	sync();
}

function initializeMarkdownAudioPlayers(root=document){
	if(!root || typeof root.querySelectorAll !== 'function') return;
	root.querySelectorAll('.md-audio-player').forEach(initializeMarkdownAudioPlayer);
}

function handleMarkdownAudioDocumentClick(ev){
	const toggle = ev.target.closest('.md-audio-toggle');
	if(!toggle) return;
	const player = toggle.closest('.md-audio-player');
	if(!player) return;
	initializeMarkdownAudioPlayer(player);
	const audio = player.querySelector('.md-audio-element');
	if(!(audio instanceof HTMLAudioElement)) return;
	ev.preventDefault();
	if(audio.paused || audio.ended) audio.play().catch(()=>{});
	else audio.pause();
}

export function ensureMarkdownAudioEventHandlers(){
	if(markdownAudioHandlersBound) return;
	document.addEventListener('click', handleMarkdownAudioDocumentClick);
	if(typeof MutationObserver === 'function'){
		markdownAudioObserver = new MutationObserver(records=>{
			records.forEach(record=>{
				record.addedNodes.forEach(node=>{
					if(!(node instanceof Element)) return;
					if(node.matches('.md-audio-player')) initializeMarkdownAudioPlayer(node);
					initializeMarkdownAudioPlayers(node);
				});
			});
		});
		markdownAudioObserver.observe(document.body, { childList: true, subtree: true });
	}
	initializeMarkdownAudioPlayers(document);
	markdownAudioHandlersBound = true;
}
