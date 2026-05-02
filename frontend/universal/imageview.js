const imageViewerState = {
	initialized: false,
	translate: key=> key,
	overlay: null,
	stage: null,
	image: null,
	closeBtn: null,
	openTabBtn: null,
	src: '',
	alt: '',
	naturalWidth: 0,
	naturalHeight: 0,
	fitScale: 1,
	zoom: 1,
	panX: 0,
	panY: 0,
	pointers: new Map(),
	dragPointerId: null,
	dragLastX: 0,
	dragLastY: 0,
	pinchStart: null,
	open: false,
	boundKeydown: false
};

function clamp(value, min, max){
	return Math.min(max, Math.max(min, value));
}

function getDisplayScale(zoomOverride){
	return imageViewerState.fitScale * (typeof zoomOverride === 'number' ? zoomOverride : imageViewerState.zoom);
}

function getStageRect(){
	if(!imageViewerState.stage) return null;
	return imageViewerState.stage.getBoundingClientRect();
}

function getLocalPoint(clientX, clientY){
	const rect = getStageRect();
	if(!rect) return { x: 0, y: 0 };
	return {
		x: clientX - rect.left,
		y: clientY - rect.top
	};
}

function getImagePointForClient(clientX, clientY, zoomOverride){
	const local = getLocalPoint(clientX, clientY);
	const scale = getDisplayScale(zoomOverride);
	if(!scale) return { x: 0, y: 0 };
	return {
		x: (local.x - imageViewerState.panX) / scale,
		y: (local.y - imageViewerState.panY) / scale
	};
}

function clampPan(){
	const rect = getStageRect();
	if(!rect || !imageViewerState.naturalWidth || !imageViewerState.naturalHeight) return;
	const scaledWidth = imageViewerState.naturalWidth * getDisplayScale();
	const scaledHeight = imageViewerState.naturalHeight * getDisplayScale();
	const minPanX = scaledWidth <= rect.width ? (rect.width - scaledWidth) / 2 : rect.width - scaledWidth;
	const maxPanX = scaledWidth <= rect.width ? minPanX : 0;
	const minPanY = scaledHeight <= rect.height ? (rect.height - scaledHeight) / 2 : rect.height - scaledHeight;
	const maxPanY = scaledHeight <= rect.height ? minPanY : 0;
	imageViewerState.panX = clamp(imageViewerState.panX, minPanX, maxPanX);
	imageViewerState.panY = clamp(imageViewerState.panY, minPanY, maxPanY);
}

function renderImageTransform(){
	if(!imageViewerState.image) return;
	imageViewerState.image.style.transform = `translate(${imageViewerState.panX}px, ${imageViewerState.panY}px) scale(${getDisplayScale()})`;
}

function centerImage(){
	const rect = getStageRect();
	if(!rect || !imageViewerState.naturalWidth || !imageViewerState.naturalHeight) return;
	const scaledWidth = imageViewerState.naturalWidth * getDisplayScale();
	const scaledHeight = imageViewerState.naturalHeight * getDisplayScale();
	imageViewerState.panX = (rect.width - scaledWidth) / 2;
	imageViewerState.panY = (rect.height - scaledHeight) / 2;
	clampPan();
	renderImageTransform();
}

function fitImageToStage(){
	const rect = getStageRect();
	if(!rect || !imageViewerState.naturalWidth || !imageViewerState.naturalHeight) return;
	const widthRatio = rect.width / imageViewerState.naturalWidth;
	const heightRatio = rect.height / imageViewerState.naturalHeight;
	imageViewerState.fitScale = Math.min(widthRatio, heightRatio, 1);
	imageViewerState.zoom = 1;
	centerImage();
}

function setZoomAtPoint(nextZoom, clientX, clientY){
	if(!imageViewerState.naturalWidth || !imageViewerState.naturalHeight) return;
	const clampedZoom = clamp(nextZoom, 1, 8);
	const imagePoint = getImagePointForClient(clientX, clientY);
	const local = getLocalPoint(clientX, clientY);
	imageViewerState.zoom = clampedZoom;
	const nextScale = getDisplayScale();
	imageViewerState.panX = local.x - (imagePoint.x * nextScale);
	imageViewerState.panY = local.y - (imagePoint.y * nextScale);
	clampPan();
	renderImageTransform();
}

function openImageInNewTab(){
	if(!imageViewerState.src || typeof window === 'undefined') return;
	window.open(imageViewerState.src, '_blank', 'noopener,noreferrer');
}

function translateImageViewer(key, fallback=''){
	try{
		const value = imageViewerState.translate ? imageViewerState.translate(key) : '';
		if(typeof value === 'string' && value.trim()) return value;
	}catch(e){}
	return fallback || key;
}

function syncImageViewerLabels(){
	if(!imageViewerState.openTabBtn) return;
	imageViewerState.openTabBtn.textContent = translateImageViewer('open_image_in_new_tab', 'Open image in new tab');
}

function closeImageViewer(){
	if(!imageViewerState.overlay || !imageViewerState.open) return;
	imageViewerState.open = false;
	imageViewerState.overlay.hidden = true;
	imageViewerState.overlay.classList.remove('visible');
	imageViewerState.stage?.classList.remove('is-dragging');
	imageViewerState.pointers.clear();
	imageViewerState.dragPointerId = null;
	imageViewerState.pinchStart = null;
	imageViewerState.src = '';
	imageViewerState.alt = '';
	imageViewerState.image.removeAttribute('src');
	imageViewerState.image.alt = '';
	try{ document.body.classList.remove('image-viewer-open'); }catch(e){}
}

function syncOpenTabButton(){
	if(!imageViewerState.openTabBtn) return;
	imageViewerState.openTabBtn.disabled = !imageViewerState.src;
}

function handleImageLoad(){
	imageViewerState.naturalWidth = imageViewerState.image.naturalWidth || 1;
	imageViewerState.naturalHeight = imageViewerState.image.naturalHeight || 1;
	fitImageToStage();
	syncOpenTabButton();
}

function handleImageError(){
	imageViewerState.naturalWidth = 1;
	imageViewerState.naturalHeight = 1;
	imageViewerState.fitScale = 1;
	imageViewerState.zoom = 1;
	imageViewerState.panX = 0;
	imageViewerState.panY = 0;
	renderImageTransform();
	syncOpenTabButton();
}

function openImageViewer(src, alt=''){
	if(!src) return;
	ensureImageViewer();
	syncImageViewerLabels();
	imageViewerState.open = true;
	imageViewerState.src = src;
	imageViewerState.alt = alt || '';
	imageViewerState.naturalWidth = 0;
	imageViewerState.naturalHeight = 0;
	imageViewerState.zoom = 1;
	imageViewerState.panX = 0;
	imageViewerState.panY = 0;
	imageViewerState.overlay.hidden = false;
	imageViewerState.overlay.classList.add('visible');
	imageViewerState.image.alt = imageViewerState.alt;
	imageViewerState.image.onload = handleImageLoad;
	imageViewerState.image.onerror = handleImageError;
	imageViewerState.image.src = src;
	syncOpenTabButton();
	try{ document.body.classList.add('image-viewer-open'); }catch(e){}
	try{ imageViewerState.stage.focus({ preventScroll: true }); }catch(e){}
	requestAnimationFrame(()=>{
		if(imageViewerState.image.complete && imageViewerState.image.naturalWidth){
			handleImageLoad();
		}
	});
}

function getPointerDistance(first, second){
	const dx = first.clientX - second.clientX;
	const dy = first.clientY - second.clientY;
	return Math.hypot(dx, dy);
}

function getPointerMidpoint(first, second){
	return {
		clientX: (first.clientX + second.clientX) / 2,
		clientY: (first.clientY + second.clientY) / 2
	};
}

function beginDrag(pointer){
	imageViewerState.dragPointerId = pointer.pointerId;
	imageViewerState.dragLastX = pointer.clientX;
	imageViewerState.dragLastY = pointer.clientY;
	imageViewerState.stage?.classList.add('is-dragging');
}

function maybeBeginPinch(){
	if(imageViewerState.pointers.size !== 2) return;
	const [first, second] = Array.from(imageViewerState.pointers.values());
	const midpoint = getPointerMidpoint(first, second);
	imageViewerState.dragPointerId = null;
	imageViewerState.stage?.classList.remove('is-dragging');
	imageViewerState.pinchStart = {
		distance: Math.max(1, getPointerDistance(first, second)),
		zoom: imageViewerState.zoom,
		imagePoint: getImagePointForClient(midpoint.clientX, midpoint.clientY)
	};
}

function handleStagePointerDown(event){
	if(!imageViewerState.open) return;
	if(event.pointerType === 'mouse' && event.button !== 0) return;
	if(event.target && event.target.closest && event.target.closest('.image-viewer-controls')) return;
	imageViewerState.pointers.set(event.pointerId, {
		pointerId: event.pointerId,
		clientX: event.clientX,
		clientY: event.clientY,
		pointerType: event.pointerType
	});
	try{ imageViewerState.stage?.setPointerCapture(event.pointerId); }catch(e){}
	if(imageViewerState.pointers.size === 1){
		beginDrag(event);
	}else if(imageViewerState.pointers.size === 2){
		maybeBeginPinch();
	}
	event.preventDefault();
}

function handleStagePointerMove(event){
	if(!imageViewerState.open || !imageViewerState.pointers.has(event.pointerId)) return;
	imageViewerState.pointers.set(event.pointerId, {
		pointerId: event.pointerId,
		clientX: event.clientX,
		clientY: event.clientY,
		pointerType: event.pointerType
	});
	if(imageViewerState.pointers.size === 2){
		const [first, second] = Array.from(imageViewerState.pointers.values());
		const midpoint = getPointerMidpoint(first, second);
		if(!imageViewerState.pinchStart) maybeBeginPinch();
		if(!imageViewerState.pinchStart) return;
		const nextZoom = imageViewerState.pinchStart.zoom * (getPointerDistance(first, second) / imageViewerState.pinchStart.distance);
		const local = getLocalPoint(midpoint.clientX, midpoint.clientY);
		imageViewerState.zoom = clamp(nextZoom, 1, 8);
		const nextScale = getDisplayScale();
		imageViewerState.panX = local.x - (imageViewerState.pinchStart.imagePoint.x * nextScale);
		imageViewerState.panY = local.y - (imageViewerState.pinchStart.imagePoint.y * nextScale);
		clampPan();
		renderImageTransform();
		event.preventDefault();
		return;
	}
	if(imageViewerState.dragPointerId !== event.pointerId) return;
	const deltaX = event.clientX - imageViewerState.dragLastX;
	const deltaY = event.clientY - imageViewerState.dragLastY;
	imageViewerState.dragLastX = event.clientX;
	imageViewerState.dragLastY = event.clientY;
	imageViewerState.panX += deltaX;
	imageViewerState.panY += deltaY;
	clampPan();
	renderImageTransform();
	event.preventDefault();
}

function handleStagePointerEnd(event){
	if(!imageViewerState.pointers.has(event.pointerId)) return;
	imageViewerState.pointers.delete(event.pointerId);
	try{ imageViewerState.stage?.releasePointerCapture(event.pointerId); }catch(e){}
	if(imageViewerState.pointers.size === 0){
		imageViewerState.dragPointerId = null;
		imageViewerState.pinchStart = null;
		imageViewerState.stage?.classList.remove('is-dragging');
		return;
	}
	if(imageViewerState.pointers.size === 1){
		const [remaining] = Array.from(imageViewerState.pointers.values());
		imageViewerState.pinchStart = null;
		beginDrag(remaining);
	}
}

function handleStageWheel(event){
	if(!imageViewerState.open) return;
	event.preventDefault();
	const zoomFactor = Math.exp(-event.deltaY * 0.0015);
	setZoomAtPoint(imageViewerState.zoom * zoomFactor, event.clientX, event.clientY);
}

function handleKeydown(event){
	const spoiler = event.target && event.target.closest ? event.target.closest('.md-spoiler') : null;
	if(spoiler && !spoiler.classList.contains('is-revealed') && (event.key === 'Enter' || event.key === ' ')){
		event.preventDefault();
		revealSpoiler(spoiler);
		return;
	}
	if(!imageViewerState.open) return;
	if(event.key === 'Escape'){
		event.preventDefault();
		closeImageViewer();
	}
}

function handleResize(){
	if(!imageViewerState.open || !imageViewerState.naturalWidth || !imageViewerState.naturalHeight) return;
	fitImageToStage();
}

function revealSpoiler(spoiler){
	if(!spoiler || spoiler.classList.contains('is-revealed')) return;
	spoiler.classList.add('is-revealed');
	spoiler.setAttribute('aria-expanded', 'true');
}

function handleDocumentClick(event){
	if(event.defaultPrevented || event.button !== 0) return;
	if(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
	const spoiler = event.target && event.target.closest ? event.target.closest('.md-spoiler') : null;
	if(spoiler && !spoiler.classList.contains('is-revealed')){
		event.preventDefault();
		revealSpoiler(spoiler);
		return;
	}
	const link = event.target && event.target.closest ? event.target.closest('.md-image-link') : null;
	if(!link) return;
	const image = link.querySelector('img');
	const src = link.getAttribute('href') || image?.getAttribute('src') || '';
	if(!src) return;
	event.preventDefault();
	openImageViewer(src, image?.getAttribute('alt') || '');
}

function ensureImageViewer(){
	if(imageViewerState.overlay || typeof document === 'undefined') return imageViewerState.overlay;
	const overlay = document.createElement('div');
	overlay.className = 'image-viewer-overlay';
	overlay.hidden = true;
	overlay.innerHTML = `
		<div class="image-viewer-controls">
			<button type="button" class="btn voice-popup-close image-viewer-close" aria-label="Close image viewer">×</button>
			<button type="button" class="btn image-viewer-open-tab">Open image in new tab</button>
		</div>
		<div class="image-viewer-stage" tabindex="-1" aria-label="Image viewer" role="dialog" aria-modal="true">
			<img class="image-viewer-image" alt="" draggable="false"/>
		</div>
	`;
	document.body.appendChild(overlay);
	imageViewerState.overlay = overlay;
	imageViewerState.stage = overlay.querySelector('.image-viewer-stage');
	imageViewerState.image = overlay.querySelector('.image-viewer-image');
	imageViewerState.closeBtn = overlay.querySelector('.image-viewer-close');
	imageViewerState.openTabBtn = overlay.querySelector('.image-viewer-open-tab');
	imageViewerState.closeBtn?.addEventListener('click', ()=> closeImageViewer());
	imageViewerState.openTabBtn?.addEventListener('click', ()=> openImageInNewTab());
	imageViewerState.stage?.addEventListener('wheel', handleStageWheel, { passive: false });
	imageViewerState.stage?.addEventListener('pointerdown', handleStagePointerDown);
	imageViewerState.stage?.addEventListener('pointermove', handleStagePointerMove);
	imageViewerState.stage?.addEventListener('pointerup', handleStagePointerEnd);
	imageViewerState.stage?.addEventListener('pointercancel', handleStagePointerEnd);
	imageViewerState.stage?.addEventListener('pointerleave', event=>{
		if(event.pointerType === 'mouse' && imageViewerState.pointers.size === 0){
			imageViewerState.stage?.classList.remove('is-dragging');
		}
	});
	window.addEventListener('resize', handleResize);
	if(!imageViewerState.boundKeydown){
		document.addEventListener('keydown', handleKeydown);
		imageViewerState.boundKeydown = true;
	}
	return overlay;
}

export function initImageViewer(options={}){
	if(imageViewerState.initialized || typeof document === 'undefined') return;
	if(options && typeof options.t === 'function'){
		imageViewerState.translate = options.t;
	}
	imageViewerState.initialized = true;
	document.addEventListener('click', handleDocumentClick);
	ensureImageViewer();
	syncImageViewerLabels();
}

export { openImageViewer, closeImageViewer };
