import { getMobileShared } from '/mobile/shared.mobile.js';
import {
	transitionMobileProfilePopupIntoView,
	transitionMobileProfilePopupOutOfView
} from '/mobile/animationcontroller.mobile.js';

let activeMessageEditModal = null;
let activeMessageDeleteModal = null;
let activeMessageActionModal = null;
let activeFriendActionModal = null;
let activeBlogActionModal = null;
let activeProfileModal = null;
let activeProfileModalWindow = null;
let activeProfileModalToken = 0;

let mobileMessageLongPressBound = false;
let mobileFriendLongPressBound = false;
const mobileMessageLongPressState = {
	timer: null,
	pointerId: null,
	messageId: null,
	startX: 0,
	startY: 0
};
const mobileFriendLongPressState = {
	timer: null,
	pointerId: null,
	friendUuid: null,
	startX: 0,
	startY: 0
};
let mobileLongPressSuppressClickUntil = 0;

function shared(){
	return getMobileShared();
}

function clearMobileMessageLongPress(){
	if(mobileMessageLongPressState.timer){
		clearTimeout(mobileMessageLongPressState.timer);
	}
	mobileMessageLongPressState.timer = null;
	mobileMessageLongPressState.pointerId = null;
	mobileMessageLongPressState.messageId = null;
}

function clearMobileFriendLongPress(){
	if(mobileFriendLongPressState.timer){
		clearTimeout(mobileFriendLongPressState.timer);
	}
	mobileFriendLongPressState.timer = null;
	mobileFriendLongPressState.pointerId = null;
	mobileFriendLongPressState.friendUuid = null;
}

function getMessageActionPreviewText(record){
	const { t, formatReplyPreviewSnippet } = shared();
	if(!record) return '';
	const snippet = formatReplyPreviewSnippet(record.text || '');
	if(snippet) return snippet;
	if(Array.isArray(record.attachments) && record.attachments.length){
		const names = record.attachments.map(att=> att?.name || att?.url || '').filter(Boolean);
		if(names.length) return names.join(', ');
		return t('message_contains_attachment') || 'This message includes an attachment.';
	}
	return t('empty_message') || 'No message text';
}

function getMessageClipboardText(record){
	if(!record) return '';
	const parts = [];
	const text = (record.text || '').trim();
	if(text) parts.push(text);
	if(Array.isArray(record.attachments) && record.attachments.length){
		const attachments = record.attachments
			.map(att=> att?.url || att?.name || '')
			.filter(Boolean);
		if(attachments.length) parts.push(attachments.join('\n'));
	}
	return parts.join('\n').trim();
}

async function copyTextToClipboard(text){
	const value = String(text || '');
	if(!value) return false;
	if(navigator.clipboard?.writeText){
		await navigator.clipboard.writeText(value);
		return true;
	}
	const textarea = document.createElement('textarea');
	textarea.value = value;
	textarea.setAttribute('readonly', 'true');
	textarea.style.position = 'fixed';
	textarea.style.opacity = '0';
	textarea.style.pointerEvents = 'none';
	document.body.appendChild(textarea);
	textarea.select();
	textarea.setSelectionRange(0, textarea.value.length);
	let copied = false;
	try{ copied = document.execCommand('copy'); }catch(e){ copied = false; }
	textarea.remove();
	if(!copied) throw new Error('copy failed');
	return true;
}

export function ensureMobileMessageLongPressHandlers(){
	const { isMobileShellActive, getMessageRecord } = shared();
	if(mobileMessageLongPressBound) return;
	const cancelLongPress = ()=>{ clearMobileMessageLongPress(); };
	document.addEventListener('pointerdown', (ev)=>{
		if(!isMobileShellActive()) return;
		if(ev.pointerType === 'mouse') return;
		const interactiveTarget = ev.target.closest('button,a,input,textarea,select,label,.reaction-pill,.msg-reply-link,.message-attach');
		if(interactiveTarget) return;
		const messageEl = ev.target.closest('.message-fragment[data-message-id]');
		if(!messageEl) return;
		const messageId = messageEl.dataset.messageId;
		const record = getMessageRecord(messageId);
		if(!messageId || !record || record.deleted) return;
		clearMobileMessageLongPress();
		mobileMessageLongPressState.pointerId = ev.pointerId;
		mobileMessageLongPressState.messageId = messageId;
		mobileMessageLongPressState.startX = ev.clientX;
		mobileMessageLongPressState.startY = ev.clientY;
		mobileMessageLongPressState.timer = setTimeout(()=>{
			mobileLongPressSuppressClickUntil = Date.now() + 900;
			openMessageActionModal(messageId);
			clearMobileMessageLongPress();
		}, 400);
	}, true);
	document.addEventListener('pointermove', (ev)=>{
		if(mobileMessageLongPressState.pointerId !== ev.pointerId) return;
		const movedX = Math.abs(ev.clientX - mobileMessageLongPressState.startX);
		const movedY = Math.abs(ev.clientY - mobileMessageLongPressState.startY);
		if(movedX > 12 || movedY > 12) cancelLongPress();
	}, true);
	document.addEventListener('pointerup', cancelLongPress, true);
	document.addEventListener('pointercancel', cancelLongPress, true);
	document.addEventListener('scroll', cancelLongPress, { capture: true, passive: true });
	document.addEventListener('click', (ev)=>{
		if(Date.now() > mobileLongPressSuppressClickUntil) return;
		if(!ev.target.closest('.message-fragment[data-message-id]')) return;
		ev.preventDefault();
		ev.stopPropagation();
	}, true);
	document.addEventListener('contextmenu', (ev)=>{
		if(Date.now() > mobileLongPressSuppressClickUntil) return;
		if(!ev.target.closest('.message-fragment[data-message-id]')) return;
		ev.preventDefault();
	}, true);
	mobileMessageLongPressBound = true;
}

export function ensureMobileFriendLongPressHandlers(){
	const { isMobileShellActive } = shared();
	if(mobileFriendLongPressBound) return;
	const cancelLongPress = ()=>{ clearMobileFriendLongPress(); };
	document.addEventListener('pointerdown', (ev)=>{
		if(!isMobileShellActive()) return;
		if(ev.pointerType === 'mouse') return;
		const interactiveTarget = ev.target.closest('button,a,input,textarea,select,label');
		if(interactiveTarget) return;
		const friendEl = ev.target.closest('.mobile-friends-layout .friend[data-uuid]');
		if(!friendEl) return;
		const friendUuid = (friendEl.dataset.uuid || '').trim();
		if(!friendUuid) return;
		clearMobileFriendLongPress();
		mobileFriendLongPressState.pointerId = ev.pointerId;
		mobileFriendLongPressState.friendUuid = friendUuid;
		mobileFriendLongPressState.startX = ev.clientX;
		mobileFriendLongPressState.startY = ev.clientY;
		mobileFriendLongPressState.timer = setTimeout(()=>{
			mobileLongPressSuppressClickUntil = Date.now() + 900;
			openFriendActionModal(friendUuid);
			clearMobileFriendLongPress();
		}, 400);
	}, true);
	document.addEventListener('pointermove', (ev)=>{
		if(mobileFriendLongPressState.pointerId !== ev.pointerId) return;
		const movedX = Math.abs(ev.clientX - mobileFriendLongPressState.startX);
		const movedY = Math.abs(ev.clientY - mobileFriendLongPressState.startY);
		if(movedX > 12 || movedY > 12) cancelLongPress();
	}, true);
	document.addEventListener('pointerup', cancelLongPress, true);
	document.addEventListener('pointercancel', cancelLongPress, true);
	document.addEventListener('scroll', cancelLongPress, { capture: true, passive: true });
	document.addEventListener('click', (ev)=>{
		if(Date.now() > mobileLongPressSuppressClickUntil) return;
		if(!ev.target.closest('.mobile-friends-layout .friend[data-uuid]')) return;
		ev.preventDefault();
		ev.stopPropagation();
	}, true);
	document.addEventListener('contextmenu', (ev)=>{
		if(Date.now() > mobileLongPressSuppressClickUntil) return;
		if(!ev.target.closest('.mobile-friends-layout .friend[data-uuid]')) return;
		ev.preventDefault();
	}, true);
	mobileFriendLongPressBound = true;
}

export function closeMessageEditModal(){
	if(activeMessageEditModal){
		if(typeof activeMessageEditModal._escHandler === 'function'){
			document.removeEventListener('keydown', activeMessageEditModal._escHandler);
		}
		activeMessageEditModal.remove();
		activeMessageEditModal = null;
	}
}

export function closeMessageActionModal(){
	if(activeMessageActionModal){
		if(typeof activeMessageActionModal._escHandler === 'function'){
			document.removeEventListener('keydown', activeMessageActionModal._escHandler);
		}
		activeMessageActionModal.remove();
		activeMessageActionModal = null;
	}
}

export function closeFriendActionModal(){
	if(activeFriendActionModal){
		if(typeof activeFriendActionModal._escHandler === 'function'){
			document.removeEventListener('keydown', activeFriendActionModal._escHandler);
		}
		activeFriendActionModal.remove();
		activeFriendActionModal = null;
	}
}

export function closeBlogActionModal(){
	if(activeBlogActionModal){
		if(typeof activeBlogActionModal._escHandler === 'function'){
			document.removeEventListener('keydown', activeBlogActionModal._escHandler);
		}
		activeBlogActionModal.remove();
		activeBlogActionModal = null;
	}
}

export function closeMessageDeleteModal(){
	if(activeMessageDeleteModal){
		if(typeof activeMessageDeleteModal._escHandler === 'function'){
			document.removeEventListener('keydown', activeMessageDeleteModal._escHandler);
		}
		activeMessageDeleteModal.remove();
		activeMessageDeleteModal = null;
	}
}

export async function closeUserProfileModal(immediate=false){
	if(!activeProfileModal) return;
	const backdrop = activeProfileModal;
	const popupWindow = activeProfileModalWindow;
	activeProfileModal = null;
	activeProfileModalWindow = null;
	activeProfileModalToken += 1;
	if(typeof backdrop._escHandler === 'function'){
		document.removeEventListener('keydown', backdrop._escHandler);
	}
	if(immediate){
		backdrop.remove();
		return;
	}
	try{
		await transitionMobileProfilePopupOutOfView(backdrop, popupWindow);
	}finally{
		backdrop.remove();
	}
}

export async function openUserProfileModal(userUuid, options={}){
	const { t, renderUserProfile, closeEmojiPicker, closeReactionTooltip } = shared();
	const normalizedUuid = String(userUuid || '').trim();
	if(!normalizedUuid) return;
	closeEmojiPicker();
	closeReactionTooltip();
	closeMessageEditModal();
	closeMessageDeleteModal();
	closeMessageActionModal();
	closeFriendActionModal();
	if(activeProfileModal){
		await closeUserProfileModal(true);
	}
	const token = activeProfileModalToken + 1;
	activeProfileModalToken = token;
	const backdrop = document.createElement('div');
	backdrop.className = 'message-edit-backdrop mobile-profile-popup-backdrop';
	const popupWindow = document.createElement('div');
	popupWindow.className = 'window mobile-profile-popup-window';
	const content = document.createElement('div');
	content.className = 'mobile-profile-popup-scroll';
	content.innerHTML = `<div class="mobile-profile-popup-loading">${t('loading') || 'Loading...'}</div>`;
	popupWindow.appendChild(content);
	backdrop.appendChild(popupWindow);
	const close = ()=>{ if(activeProfileModal === backdrop){ void closeUserProfileModal(); } };
	backdrop._escHandler = (ev)=>{
		if(ev.key === 'Escape'){
			ev.preventDefault();
			close();
		}
	};
	backdrop.addEventListener('click', (ev)=>{ if(ev.target === backdrop) close(); });
	document.addEventListener('keydown', backdrop._escHandler);
	document.body.appendChild(backdrop);
	activeProfileModal = backdrop;
	activeProfileModalWindow = popupWindow;
	const renderPromise = renderUserProfile(content, normalizedUuid, {
		popupMode: true,
		roomContext: options.roomContext || '',
		onBack: close
	});
	await transitionMobileProfilePopupIntoView(backdrop, popupWindow);
	try{
		await renderPromise;
	}catch(e){
		if(activeProfileModalToken !== token || activeProfileModal !== backdrop) return;
		content.innerHTML = `<div class="mobile-profile-popup-loading">${t('profile_load_failed') || 'Failed to load profile.'}</div>`;
	}
}

export function isMessageDeleteModalOpenFor(messageId){
	if(!activeMessageDeleteModal || !messageId) return false;
	return activeMessageDeleteModal.dataset?.messageId === messageId;
}

export function isMessageActionModalOpenFor(messageId){
	if(!activeMessageActionModal || !messageId) return false;
	return activeMessageActionModal.dataset?.messageId === messageId;
}

export function openFriendActionModal(friendUuid){
	const { t, api, state, normalizeFriendId, renderRoute, closeEmojiPicker, closeReactionTooltip } = shared();
	const normalizedUuid = String(friendUuid || '').trim();
	if(!normalizedUuid) return;
	closeEmojiPicker();
	closeReactionTooltip();
	closeMessageEditModal();
	closeMessageDeleteModal();
	closeMessageActionModal();
	closeFriendActionModal();
	const backdrop = document.createElement('div');
	backdrop.className = 'message-edit-backdrop';
	backdrop.dataset.friendUuid = normalizedUuid;
	const modal = document.createElement('div');
	modal.className = 'message-edit-modal message-delete-modal message-action-modal window';
	const title = document.createElement('h3');
	title.textContent = t('friend_options') || 'Friend Options';
	const preview = document.createElement('div');
	preview.className = 'message-delete-preview';
	preview.textContent = normalizedUuid;
	const actions = document.createElement('div');
	actions.className = 'message-action-list';
	const addActionButton = (label, action, className='btn room-settings-nav-btn message-action-list-btn')=>{
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = className;
		btn.dataset.action = action;
		btn.textContent = label;
		actions.appendChild(btn);
		return btn;
	};
	addActionButton(t('copy_uuid') || 'Copy UUID', 'copy');
	addActionButton(t('unfriend') || 'Unfriend', 'unfriend', 'btn btn-danger room-settings-nav-btn message-action-list-btn');
	modal.appendChild(title);
	modal.appendChild(preview);
	modal.appendChild(actions);
	backdrop.appendChild(modal);
	document.body.appendChild(backdrop);
	activeFriendActionModal = backdrop;
	const close = ()=>{ if(activeFriendActionModal === backdrop) closeFriendActionModal(); };
	const escHandler = (ev)=>{
		if(ev.key === 'Escape'){
			ev.preventDefault();
			close();
		}
	};
	backdrop._escHandler = escHandler;
	document.addEventListener('keydown', escHandler);
	backdrop.addEventListener('click', (ev)=>{ if(ev.target === backdrop) close(); });
	actions.addEventListener('click', async (ev)=>{
		const btn = ev.target.closest('[data-action]');
		if(!btn) return;
		ev.preventDefault();
		ev.stopPropagation();
		if(btn.disabled) return;
		const action = btn.dataset.action;
		if(action === 'copy'){
			try{
				await copyTextToClipboard(normalizedUuid);
				btn.textContent = t('copied') || 'Copied';
				setTimeout(close, 250);
			}catch(e){
				alert(t('copy_failed') || 'Copy failed');
			}
			return;
		}
		if(action === 'unfriend'){
			btn.disabled = true;
			try{
				await api('/friends/unfriend', 'POST', { uuid: normalizedUuid });
				if(Array.isArray(state.user?.friends)){
					state.user.friends = state.user.friends.filter(entry => normalizeFriendId(entry) !== normalizedUuid);
				}
				close();
				renderRoute();
			}catch(e){
				btn.disabled = false;
				alert(e?.error || 'failed');
			}
		}
	});
	setTimeout(()=>{ try{ actions.querySelector('[data-action]')?.focus(); }catch(e){} }, 0);
}

export function openBlogActionModal(blogId, options={}){
	const { t, state } = shared();
	const normalizedBlogId = String(blogId || '').trim();
	if(!normalizedBlogId) return;
	closeMessageEditModal();
	closeMessageDeleteModal();
	closeMessageActionModal();
	closeFriendActionModal();
	closeBlogActionModal();
	const blog = Array.isArray(state.blogs) ? state.blogs.find(entry=>entry.id === normalizedBlogId) : null;
	if(!blog) return;
	const backdrop = document.createElement('div');
	backdrop.className = 'message-edit-backdrop';
	backdrop.dataset.blogId = normalizedBlogId;
	const modal = document.createElement('div');
	modal.className = 'message-edit-modal message-delete-modal message-action-modal window';
	const title = document.createElement('h3');
	title.textContent = t('blog_actions') || 'Blog actions';
	const preview = document.createElement('div');
	preview.className = 'message-delete-preview';
	preview.textContent = blog.title || normalizedBlogId;
	const actions = document.createElement('div');
	actions.className = 'message-action-list';
	const addActionButton = (label, action, className='btn room-settings-nav-btn message-action-list-btn')=>{
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = className;
		btn.dataset.action = action;
		btn.textContent = label;
		actions.appendChild(btn);
		return btn;
	};
	const isPinned = !!options.isPinned;
	addActionButton(isPinned ? (t('unpin_blog') || 'Unpin blog') : (t('pin_blog') || 'Pin blog'), 'pin');
	if(state.user && state.user.uuid === blog.author){
		addActionButton(t('edit') || 'Edit', 'edit');
		addActionButton(t('delete_blog_action') || 'Delete blog', 'delete', 'btn btn-danger room-settings-nav-btn message-action-list-btn');
	}
	modal.appendChild(title);
	modal.appendChild(preview);
	modal.appendChild(actions);
	backdrop.appendChild(modal);
	document.body.appendChild(backdrop);
	activeBlogActionModal = backdrop;
	const close = ()=>{ if(activeBlogActionModal === backdrop) closeBlogActionModal(); };
	const escHandler = (ev)=>{
		if(ev.key === 'Escape'){
			ev.preventDefault();
			close();
		}
	};
	backdrop._escHandler = escHandler;
	document.addEventListener('keydown', escHandler);
	backdrop.addEventListener('click', (ev)=>{ if(ev.target === backdrop) close(); });
	actions.addEventListener('click', async (ev)=>{
		const btn = ev.target.closest('[data-action]');
		if(!btn) return;
		ev.preventDefault();
		ev.stopPropagation();
		if(btn.disabled) return;
		const action = btn.dataset.action;
		if(action === 'pin'){
			close();
			if(typeof options.onPinToggle === 'function') await options.onPinToggle(normalizedBlogId);
			return;
		}
		if(action === 'edit'){
			close();
			if(typeof options.onEdit === 'function') await options.onEdit(normalizedBlogId);
			return;
		}
		if(action === 'delete'){
			close();
			if(typeof options.onDelete === 'function') await options.onDelete(normalizedBlogId);
		}
	});
	setTimeout(()=>{ try{ actions.querySelector('[data-action]')?.focus(); }catch(e){} }, 0);
}

export function openMessageActionModal(messageId){
	const {
		t,
		state,
		getMessageRecord,
		closeEmojiPicker,
		closeReactionTooltip,
		startReplyToMessage,
		openEmojiPickerForMessage
	} = shared();
	if(!messageId) return;
	const record = getMessageRecord(messageId);
	if(!record || record.deleted) return;
	closeEmojiPicker();
	closeReactionTooltip();
	closeMessageEditModal();
	closeMessageDeleteModal();
	closeMessageActionModal();
	const backdrop = document.createElement('div');
	backdrop.className = 'message-edit-backdrop';
	backdrop.dataset.messageId = messageId;
	const modal = document.createElement('div');
	modal.className = 'message-edit-modal message-delete-modal message-action-modal window';
	const title = document.createElement('h3');
	title.textContent = t('message_options') || 'Message options';
	const preview = document.createElement('div');
	preview.className = 'message-delete-preview';
	preview.textContent = getMessageActionPreviewText(record);
	const actions = document.createElement('div');
	actions.className = 'message-action-list';
	const canEdit = !!(state.user && record.author === state.user.uuid);
	const addActionButton = (label, action, className='btn room-settings-nav-btn message-action-list-btn')=>{
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = className;
		btn.dataset.action = action;
		btn.textContent = label;
		actions.appendChild(btn);
		return btn;
	};
	if(canEdit){
		addActionButton(t('edit_message') || 'Edit message', 'edit');
	}
	addActionButton(t('reply') || 'Reply', 'reply');
	if(state.user){
		addActionButton(t('add_reaction') || 'Add reaction', 'react');
	}
	if(getMessageClipboardText(record)){
		addActionButton(t('copy') || 'Copy', 'copy');
	}
	if(canEdit){
		addActionButton(t('delete_message') || 'Delete message', 'delete', 'btn btn-danger room-settings-nav-btn message-action-list-btn');
	}
	modal.appendChild(title);
	modal.appendChild(preview);
	modal.appendChild(actions);
	backdrop.appendChild(modal);
	document.body.appendChild(backdrop);
	activeMessageActionModal = backdrop;
	const close = ()=>{ if(activeMessageActionModal === backdrop) closeMessageActionModal(); };
	const escHandler = (ev)=>{
		if(ev.key === 'Escape'){
			ev.preventDefault();
			close();
		}
	};
	backdrop._escHandler = escHandler;
	document.addEventListener('keydown', escHandler);
	backdrop.addEventListener('click', (ev)=>{ if(ev.target === backdrop) close(); });
	actions.addEventListener('click', async (ev)=>{
		const btn = ev.target.closest('[data-action]');
		if(!btn) return;
		ev.preventDefault();
		ev.stopPropagation();
		const action = btn.dataset.action;
		if(action === 'edit'){
			close();
			openMessageEditModal(messageId);
			return;
		}
		if(action === 'delete'){
			close();
			openMessageDeleteModal(messageId);
			return;
		}
		if(action === 'reply'){
			close();
			startReplyToMessage(messageId);
			return;
		}
		if(action === 'react'){
			openEmojiPickerForMessage(messageId, btn);
			return;
		}
		if(action === 'copy'){
			try{
				await copyTextToClipboard(getMessageClipboardText(record));
				btn.textContent = t('copied') || 'Copied';
				setTimeout(close, 250);
			}catch(e){
				alert(t('copy_failed') || 'Copy failed');
			}
		}
	});
	setTimeout(()=>{ try{ actions.querySelector('[data-action]')?.focus(); }catch(e){} }, 0);
}

export function openMessageEditModal(messageId){
	const { t, state, getMessageRecord, api, applyMessageUpdateLocal } = shared();
	if(!messageId || !state.user) return;
	const record = getMessageRecord(messageId);
	if(!record || record.author !== state.user.uuid) return;
	closeMessageActionModal();
	closeMessageEditModal();
	const backdrop = document.createElement('div');
	backdrop.className = 'message-edit-backdrop';
	const modal = document.createElement('div');
	modal.className = 'message-edit-modal window';
	const title = document.createElement('h3');
	title.textContent = t('edit_message_title') || 'Edit message';
	const textarea = document.createElement('textarea');
	textarea.classList.add('amethyst-input');
	textarea.value = record.text || '';
	textarea.rows = 6;
	textarea.setAttribute('aria-label', t('edit_message_title') || 'Edit message');
	const actions = document.createElement('div');
	actions.className = 'message-edit-actions';
	const cancelBtn = document.createElement('button');
	cancelBtn.className = 'btn btn-muted';
	cancelBtn.textContent = t('cancel') || 'Cancel';
	const saveBtn = document.createElement('button');
	saveBtn.className = 'btn';
	saveBtn.textContent = t('save') || 'Save';
	actions.appendChild(cancelBtn);
	actions.appendChild(saveBtn);
	modal.appendChild(title);
	modal.appendChild(textarea);
	modal.appendChild(actions);
	backdrop.appendChild(modal);
	document.body.appendChild(backdrop);
	activeMessageEditModal = backdrop;
	const close = ()=>{ if(activeMessageEditModal === backdrop){ closeMessageEditModal(); } };
	const escHandler = (ev)=>{
		if(ev.key === 'Escape'){
			ev.preventDefault();
			close();
		}
	};
	backdrop._escHandler = escHandler;
	document.addEventListener('keydown', escHandler);
	backdrop.addEventListener('click', (ev)=>{ if(ev.target === backdrop) close(); });
	cancelBtn.addEventListener('click', (ev)=>{ ev.preventDefault(); close(); });
	const doSave = async ()=>{
		const newText = textarea.value;
		if(!newText || !newText.trim()){ alert(t('edit_message_empty') || 'Message cannot be empty'); return; }
		saveBtn.disabled = true;
		const originalLabel = saveBtn.textContent;
		const savingLabel = `${t('save') || 'Save'}...`;
		saveBtn.textContent = savingLabel;
		try{
			const res = await api(`/messages/${encodeURIComponent(messageId)}/edit`, 'POST', { text: newText });
			if(res && res.msg){ await applyMessageUpdateLocal(res.msg); }
			close();
		}catch(e){
			alert(e?.error || t('edit_message_failed') || 'Edit failed');
		}finally{
			saveBtn.disabled = false;
			saveBtn.textContent = originalLabel;
		}
	};
	saveBtn.addEventListener('click', (ev)=>{ ev.preventDefault(); doSave(); });
	textarea.addEventListener('keydown', (ev)=>{
		if((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter'){
			ev.preventDefault();
			doSave();
		}
	});
	setTimeout(()=>{ try{ textarea.focus(); textarea.selectionStart = textarea.value.length; textarea.selectionEnd = textarea.value.length; }catch(e){} }, 0);
}

export function openMessageDeleteModal(messageId){
	const { t, state, getMessageRecord, api, applyMessageUpdateLocal, formatReplyPreviewSnippet } = shared();
	if(!messageId || !state.user) return;
	const record = getMessageRecord(messageId);
	if(!record || record.author !== state.user.uuid) return;
	closeMessageActionModal();
	closeMessageEditModal();
	closeMessageDeleteModal();
	const backdrop = document.createElement('div');
	backdrop.className = 'message-edit-backdrop';
	const modal = document.createElement('div');
	modal.className = 'message-edit-modal message-delete-modal window';
	const title = document.createElement('h3');
	title.textContent = t('delete_message') || 'Delete message';
	const desc = document.createElement('p');
	desc.textContent = t('delete_message_confirm') || 'Are you sure you want to delete this message?';
	const previewText = formatReplyPreviewSnippet(record.text || '') || (Array.isArray(record.attachments) && record.attachments.length ? t('message_contains_attachment') || 'This message includes an attachment.' : '');
	let preview = null;
	if(previewText){
		preview = document.createElement('div');
		preview.className = 'message-delete-preview';
		preview.textContent = previewText;
	}
	const actions = document.createElement('div');
	actions.className = 'message-edit-actions';
	const cancelBtn = document.createElement('button');
	cancelBtn.className = 'btn btn-muted';
	cancelBtn.textContent = t('cancel') || 'Cancel';
	const deleteBtn = document.createElement('button');
	deleteBtn.className = 'btn btn-danger';
	deleteBtn.textContent = t('delete_message') || t('delete') || 'Delete';
	actions.appendChild(cancelBtn);
	actions.appendChild(deleteBtn);
	modal.appendChild(title);
	modal.appendChild(desc);
	if(preview) modal.appendChild(preview);
	modal.appendChild(actions);
	backdrop.appendChild(modal);
	document.body.appendChild(backdrop);
	activeMessageDeleteModal = backdrop;
	backdrop.dataset.messageId = messageId;
	const close = ()=>{ if(activeMessageDeleteModal === backdrop){ closeMessageDeleteModal(); } };
	const escHandler = (ev)=>{
		if(ev.key === 'Escape'){
			ev.preventDefault();
			close();
		}
	};
	backdrop._escHandler = escHandler;
	document.addEventListener('keydown', escHandler);
	backdrop.addEventListener('click', (ev)=>{ if(ev.target === backdrop) close(); });
	cancelBtn.addEventListener('click', (ev)=>{ ev.preventDefault(); close(); });
	const doDelete = async ()=>{
		const originalText = deleteBtn.textContent;
		deleteBtn.disabled = true;
		deleteBtn.textContent = (t('deleting') || 'Deleting...');
		try{
			const res = await api(`/messages/${encodeURIComponent(messageId)}`, 'DELETE');
			if(res && res.msg){ await applyMessageUpdateLocal(res.msg); }
			close();
		}catch(e){
			alert(e?.error || t('delete_failed') || 'Delete failed');
		}finally{
			deleteBtn.disabled = false;
			deleteBtn.textContent = originalText;
		}
	};
	deleteBtn.addEventListener('click', (ev)=>{ ev.preventDefault(); doDelete(); });
	setTimeout(()=>{ try{ deleteBtn.focus(); }catch(e){} }, 0);
}
