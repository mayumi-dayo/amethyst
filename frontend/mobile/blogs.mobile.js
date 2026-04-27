import { getMobileShared } from '/mobile/shared.mobile.js';

function localDraftStorageKey(userId, scope, field){
  return `draft:${userId || 'anon'}:${scope}:${field}`;
}

function readLocalDraft(shared, scope, field){
  try{
    const userId = shared?.state?.user?.uuid || 'anon';
    const value = localStorage.getItem(localDraftStorageKey(userId, scope, field));
    return value === null ? null : value;
  }catch(e){
    return null;
  }
}

function writeLocalDraft(shared, scope, field, value){
  try{
    const userId = shared?.state?.user?.uuid || 'anon';
    localStorage.setItem(localDraftStorageKey(userId, scope, field), typeof value === 'string' ? value : String(value ?? ''));
  }catch(e){}
}

function clearLocalDraft(shared, scope, field){
  try{
    const userId = shared?.state?.user?.uuid || 'anon';
    localStorage.removeItem(localDraftStorageKey(userId, scope, field));
  }catch(e){}
}

function getBlogNewDraftScope(){
  return 'blog:new';
}

function getBlogCommentDraftScope(blogId){
  return `blog:comment:${blogId || 'none'}`;
}

function pinnedBlogStorageKey(userId){
  return `blog-pins:${userId || 'anon'}`;
}

function readPinnedBlogIds(shared){
  try{
    const userId = shared?.state?.user?.uuid || 'anon';
    const raw = localStorage.getItem(pinnedBlogStorageKey(userId));
    if(!raw) return new Set();
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.filter(value=>typeof value === 'string' && value) : []);
  }catch(e){
    return new Set();
  }
}

function writePinnedBlogIds(shared, pinnedIds){
  try{
    const userId = shared?.state?.user?.uuid || 'anon';
    localStorage.setItem(pinnedBlogStorageKey(userId), JSON.stringify(Array.from(pinnedIds)));
  }catch(e){}
}

function getPinnedBlogIds(shared){
  if(!(shared?.state?.blogPinnedIds instanceof Set)){
    shared.state.blogPinnedIds = readPinnedBlogIds(shared);
  }
  return shared.state.blogPinnedIds;
}

async function persistPinnedBlogIds(shared, pinnedIds){
  const normalizedIds = Array.from(pinnedIds);
  writePinnedBlogIds(shared, pinnedIds);
  if(!shared?.state?.user?.uuid) return;
  const updated = await shared.api('/settings', 'POST', { pinnedBlogs: normalizedIds });
  if(updated?.user){
    shared.state.user = updated.user;
    shared.state.blogPinnedIds = new Set(Array.isArray(updated.user.pinnedBlogs) ? updated.user.pinnedBlogs.filter(value=>typeof value === 'string' && value) : normalizedIds);
  }
}

function getFilteredBlogEntries(shared, blogsList){
  const sourceBlogs = Array.isArray(blogsList) ? blogsList : (shared?.state?.blogs || []);
  if(!shared?.state?.blogsPinnedMode) return sourceBlogs;
  const pinnedIds = getPinnedBlogIds(shared);
  return sourceBlogs.filter(blog=>pinnedIds.has(blog.id));
}

function normalizeSelectedBlog(shared){
  const filteredBlogs = getFilteredBlogEntries(shared);
  if(filteredBlogs.some(blog=>blog.id === shared.state.selectedBlogId)) return;
  shared.state.selectedBlogId = filteredBlogs[0]?.id || null;
}

function togglePinnedBlog(shared, blogId){
  if(!blogId) return false;
  const pinnedIds = getPinnedBlogIds(shared);
  if(pinnedIds.has(blogId)){
    pinnedIds.delete(blogId);
  }else{
    pinnedIds.add(blogId);
  }
  writePinnedBlogIds(shared, pinnedIds);
  return pinnedIds.has(blogId);
}

function getServerPinnedBlogIds(shared){
  const serverPins = shared?.state?.user?.pinnedBlogs;
  if(Array.isArray(serverPins)){
    return new Set(serverPins.filter(value=>typeof value === 'string' && value));
  }
  return null;
}

export function ensureBlogPagingState(){
  const { state, BLOG_PAGE_SIZE } = getMobileShared();
  if(!state.blogPaging || typeof state.blogPaging !== 'object'){
    state.blogPaging = { listVisibleCount: BLOG_PAGE_SIZE, comments:{} };
  }
  if(!Number.isFinite(state.blogPaging.listVisibleCount) || state.blogPaging.listVisibleCount < BLOG_PAGE_SIZE){
    state.blogPaging.listVisibleCount = BLOG_PAGE_SIZE;
  }
  if(!state.blogPaging.comments || typeof state.blogPaging.comments !== 'object'){
    state.blogPaging.comments = {};
  }
  return state.blogPaging;
}

export function resetBlogPaging(){
  const { state, BLOG_PAGE_SIZE } = getMobileShared();
  state.blogPaging = { listVisibleCount: BLOG_PAGE_SIZE, comments:{} };
  return state.blogPaging;
}

export function getVisibleBlogEntries(){
  const shared = getMobileShared();
  const { BLOG_PAGE_SIZE } = shared;
  const paging = ensureBlogPagingState();
  return getFilteredBlogEntries(shared).slice(0, Math.max(BLOG_PAGE_SIZE, paging.listVisibleCount || BLOG_PAGE_SIZE));
}

export function getBlogCommentsVisibleCount(blogId){
  const { BLOG_PAGE_SIZE } = getMobileShared();
  const paging = ensureBlogPagingState();
  const current = paging.comments[blogId];
  if(!Number.isFinite(current) || current < BLOG_PAGE_SIZE){
    paging.comments[blogId] = BLOG_PAGE_SIZE;
  }
  return paging.comments[blogId];
}

export function resetBlogCommentsVisibleCount(blogId){
  const { BLOG_PAGE_SIZE } = getMobileShared();
  if(!blogId) return BLOG_PAGE_SIZE;
  const paging = ensureBlogPagingState();
  paging.comments[blogId] = BLOG_PAGE_SIZE;
  return paging.comments[blogId];
}

export function getOrderedBlogComments(blogId){
  const { state } = getMobileShared();
  const comments = (state.blogComments && state.blogComments[blogId]) || [];
  return comments.slice().reverse();
}

export function getVisibleBlogComments(blogId){
  return getOrderedBlogComments(blogId).slice(0, getBlogCommentsVisibleCount(blogId));
}

export function updateBlogCommentCountState(blogId, count){
  const { state } = getMobileShared();
  if(!blogId) return;
  const normalizedCount = Math.max(0, Number(count) || 0);
  const blog = Array.isArray(state.blogs) ? state.blogs.find(entry=>entry.id === blogId) : null;
  if(blog){
    blog.commentsCount = normalizedCount;
    blog.commentCount = normalizedCount;
  }
}

export async function renderBlogsPage(el){
  const shared = getMobileShared();
  const { state, api, t, escapeHtml, escapeHtmlAttr, formatTimestamp, renderMarkdown, attachMiniProfilesBySelector, getUser, qsa, attachBottomLoadMore, ensureBlogPagingState, getVisibleBlogEntries, resetBlogPaging, mobileUiState, qs, setMobileBlogsView, renderRoute, BLOG_PAGE_SIZE, openBlogActionModal } = shared;
  if(!state.user) return el.innerHTML = '<p>Please login</p>';
  const r = await api('/blogs','GET');
  const blogs = (r.blogs||[]).slice().sort((a,b)=>{
    const getTs = (obj)=>{
      try{
        const v = obj?.ts ?? obj?.createdAt ?? obj?.created_at ?? obj?.time ?? 0;
        if(typeof v === 'number') return v;
        const asNum = Number(v);
        if(!Number.isNaN(asNum)) return asNum;
        const d = new Date(v);
        return Number.isNaN(d.getTime()) ? 0 : d.getTime();
      }catch(e){ return 0; }
    };
    return getTs(b) - getTs(a);
  });
  resetBlogPaging();
  state.blogs = blogs;
  state.blogPinnedIds = getServerPinnedBlogIds(shared) || readPinnedBlogIds(shared);
  const filteredBlogs = getFilteredBlogEntries(shared, blogs);
  const initialSelected = (state.selectedBlogId && filteredBlogs.find(b=>b.id===state.selectedBlogId)) ? state.selectedBlogId : (filteredBlogs[0]?.id || null);
  state.selectedBlogId = initialSelected;
  const selectedBlog = blogs.find(b=>b.id===state.selectedBlogId) || null;
  const commentsTitle = selectedBlog ? escapeHtml(selectedBlog.title) : (t('select_blog') || 'Select a blog');
  const commentsLabel = t('comments') || 'Comments';
  const pinnedMode = !!state.blogsPinnedMode;
  const headerLabel = pinnedMode ? (t('pinned_blogs') || 'Pinned blogs') : (t('blogs') || 'Blogs');
  const pinnedToggleLabel = pinnedMode ? (t('back') || 'Back') : (t('pinned_label') || 'Pinned');
  const renderBlogEntryHtml = (b)=>{
    const rawTimestamp = b.ts||b.createdAt||b.created_at||b.time;
    const dateValue = rawTimestamp ? new Date(rawTimestamp) : null;
    const time = escapeHtml(dateValue && !Number.isNaN(dateValue.getTime())
      ? `${dateValue.getFullYear()}/${String(dateValue.getMonth()+1).padStart(2,'0')}/${String(dateValue.getDate()).padStart(2,'0')}`
      : '');
    const blogId = b.id || '';
    const isSelected = blogId === state.selectedBlogId ? ' selected' : '';
    const heartArr = Array.isArray(b.hearts) ? b.hearts : [];
    const heartCount = heartArr.length;
    const commentsButtonLabel = escapeHtml(getBlogCommentsButtonLabel(b));
    const userUuid = state.user?.uuid || null;
    const hasHearted = userUuid ? heartArr.includes(userUuid) : false;
    const heartBtnClass = hasHearted ? 'blog-heart-btn active' : 'blog-heart-btn';
    const heartAria = hasHearted ? 'true' : 'false';
    const pinnedIds = getPinnedBlogIds(shared);
    const menuLabel = escapeHtml(t('blog_actions') || 'Blog actions');
    return `
      <div class="window blog-entry${isSelected}" data-blog-id="${escapeHtmlAttr(blogId)}" tabindex="0">
        <div class="blog-header">
          <div class="blog-author" data-author-uuid="${escapeHtml(b.author||'')}">
            <img class="blog-author-pic" data-uuid="${escapeHtmlAttr(b.author||'')}" src="/import/defaultProfile.jpg" alt="author" />
            <span class="blog-author-name"></span>
          </div>
          <div class="blog-title-wrap"><strong class="blog-title">${escapeHtml(b.title)}</strong></div>
        </div>
        <div class="blog-body">${renderMarkdown(b.markdown||'')}</div>
        <div class="blog-footer">
          <div class="blog-footer-left">
            <div class="blog-entry-actions">
              <button class="btn btn-muted blog-more-btn" data-blog-id="${escapeHtmlAttr(blogId)}" type="button" aria-label="${menuLabel}">...</button>
            </div>
            <div class="blog-time">${time}</div>
          </div>
          <div class="blog-footer-right">
            <span class="blog-heart-count" data-blog-id="${escapeHtmlAttr(blogId)}">${heartCount}</span>
            <button class="${heartBtnClass}" data-blog-id="${escapeHtmlAttr(blogId)}" aria-pressed="${heartAria}" type="button">❤️</button>
            <button class="btn blog-comments-open-btn" data-blog-id="${escapeHtmlAttr(blogId)}" type="button">${commentsButtonLabel}</button>
          </div>
        </div>
      </div>
    `;
  };
  el.innerHTML = `
    <div class="layout blogs-layout" data-mobile-panel="blogs" data-mobile-view="${mobileUiState.blogsView}">
      <div class="mobile-panel-track">
        <div class="mobile-panel-pane">
          <div class="panel blogs-panel">
          <div class="blogs-header">
            <button id="blogs-pinned-toggle" class="btn blogs-pinned-toggle" type="button">${pinnedToggleLabel}</button>
            <h3>${headerLabel}</h3>
            <button id="new-blog" class="btn"${pinnedMode ? ' hidden' : ''}>${t('new')}</button>
          </div>
        <div id="blogs-list"></div>
          </div>
        </div>
        <div class="mobile-panel-pane">
          <div class="panel blog-comments-panel">
            <div class="mobile-comments-header"><button id="blog-comments-back" class="btn mobile-nav-btn" type="button" aria-label="Back">&lt;</button>${commentsLabel} - <span id="blog-comments-title">${commentsTitle}</span></div>
            <div class="blog-comments-history chat-history" id="blog-comments-history">${state.selectedBlogId ? `<div class="blog-comments-empty">${t('loading') || 'Loading...'}</div>` : `<div class="blog-comments-empty">${t('select_blog') || 'Select a blog to view comments'}</div>`}</div>
            <div class="blog-comments-input chat-input-row">
              <textarea id="blog-comment-input" placeholder="${t('write_comment') || 'Write a comment'}" ${state.selectedBlogId ? '' : 'disabled'}></textarea>
              <button id="blog-comment-send" class="btn" ${state.selectedBlogId ? '' : 'disabled'}>${t('send') || 'Send'}</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  const renderVisibleBlogsList = ()=>{
    const listEl = document.getElementById('blogs-list');
    if(!listEl) return;
    const visibleBlogs = getVisibleBlogEntries();
    const previousScrollTop = listEl.scrollTop;
    const emptyLabel = state.blogsPinnedMode ? (t('no_pinned_blogs') || 'No pinned blogs yet') : (t('no_blogs') || 'No blogs yet');
    listEl.innerHTML = visibleBlogs.length
      ? visibleBlogs.map(renderBlogEntryHtml).join('')
      : `<div class="blog-comments-empty">${escapeHtml(emptyLabel)}</div>`;
    listEl.scrollTop = previousScrollTop;
    attachMiniProfilesBySelector(listEl, '.blog-author-pic[data-uuid]');
    visibleBlogs.forEach(async (b)=>{
      try{
        const uuid = b.author;
        if(!uuid) return;
        const u = await getUser(uuid);
        const els = Array.from(listEl.querySelectorAll(`.blog-author[data-author-uuid="${uuid}"]`));
        els.forEach(elm=>{
          const img = elm.querySelector('.blog-author-pic'); if(img) img.src = u.profile?.photo || '/import/defaultProfile.jpg';
          const name = elm.querySelector('.blog-author-name'); if(name) name.textContent = u.name || u.uuid;
        });
      }catch(e){}
    });
    qsa('.blog-entry', listEl).forEach(entry=>{
      entry.addEventListener('click', ()=>{ selectBlogEntry(entry.dataset.blogId); });
      entry.addEventListener('keydown', (ev)=>{
        if(ev.key === 'Enter' || ev.key === ' '){ ev.preventDefault(); selectBlogEntry(entry.dataset.blogId); }
      });
    });
    qsa('.blog-heart-btn', listEl).forEach(btn=>{
      btn.addEventListener('click', async (ev)=>{
        ev.stopPropagation();
        ev.preventDefault();
        const blogId = btn.dataset.blogId;
        if(!blogId) return;
        await toggleBlogHeart(blogId, btn);
      });
    });
    qsa('.blog-comments-open-btn', listEl).forEach(btn=>{
      btn.addEventListener('click', (ev)=>{
        ev.stopPropagation();
        ev.preventDefault();
        const blogId = btn.dataset.blogId;
        if(!blogId) return;
        if(state.selectedBlogId !== blogId) selectBlogEntry(blogId);
        setMobileBlogsView('comments');
      });
    });
    qsa('.blog-more-btn', listEl).forEach(btn=>{
      btn.addEventListener('click', async ev=>{
        ev.stopPropagation();
        ev.preventDefault();
        const blogId = btn.dataset.blogId;
        if(!blogId) return;
        openBlogActionModal(blogId, {
          isPinned: getPinnedBlogIds(shared).has(blogId),
          onPinToggle: async ()=>{
            togglePinnedBlog(shared, blogId);
            try{
              await persistPinnedBlogIds(shared, getPinnedBlogIds(shared));
            }catch(error){
              togglePinnedBlog(shared, blogId);
              alert(error?.error || t('update_failed') || 'Failed to update');
              return;
            }
            normalizeSelectedBlog(shared);
            await renderBlogsPage(el);
          },
          onDelete: async ()=>{
            await deleteBlog(blogId, el);
          }
        });
      });
    });
    attachBottomLoadMore(listEl, {
      canLoadMore: ()=> getVisibleBlogEntries().length < getFilteredBlogEntries(shared).length,
      onLoadMore: async ()=>{
        const paging = ensureBlogPagingState();
        paging.listVisibleCount += BLOG_PAGE_SIZE;
        renderVisibleBlogsList();
      }
    });
  };

  renderVisibleBlogsList();

  document.getElementById('new-blog').addEventListener('click', async ()=>{
    location.hash = '#blog-new';
    renderRoute();
  });
  document.getElementById('blogs-pinned-toggle')?.addEventListener('click', async ()=>{
    state.blogsPinnedMode = !state.blogsPinnedMode;
    normalizeSelectedBlog(shared);
    await renderBlogsPage(el);
  });
  qs('#blog-comments-back')?.addEventListener('click', ()=>{ setMobileBlogsView('list'); });
  wireBlogCommentInput();
  updateBlogCommentsHeader();
  if(state.selectedBlogId){
    if(state.blogComments && state.blogComments[state.selectedBlogId]){
      renderBlogComments(state.selectedBlogId);
    }else{
      loadBlogComments(state.selectedBlogId);
    }
  }else{
    renderBlogComments(null);
  }
}

function selectBlogEntry(blogId){
  const { state, qsa } = getMobileShared();
  if(!blogId) return;
  const exists = (state.blogs||[]).some(b=>b.id===blogId);
  if(!exists) return;
  if(state.selectedBlogId === blogId) return;
  state.selectedBlogId = blogId;
  getMobileShared().resetBlogCommentsVisibleCount(blogId);
  qsa('.blog-entry').forEach(entry=>{
    entry.classList.toggle('selected', entry.dataset.blogId === blogId);
  });
  updateBlogCommentsHeader();
  loadBlogComments(blogId);
}

function updateBlogCommentsHeader(){
  const shared = getMobileShared();
  const { state, t } = shared;
  const titleEl = document.getElementById('blog-comments-title');
  const sendBtn = document.getElementById('blog-comment-send');
  const input = document.getElementById('blog-comment-input');
  const selectedBlog = (state.blogs||[]).find(b=>b.id===state.selectedBlogId);
  if(titleEl){
    titleEl.textContent = selectedBlog ? selectedBlog.title : (t('select_blog') || 'Select a blog');
  }
  const hasBlog = !!selectedBlog;
  if(sendBtn) sendBtn.disabled = !hasBlog;
  if(input){
    input.disabled = !hasBlog;
    input.value = hasBlog ? (readLocalDraft(shared, getBlogCommentDraftScope(selectedBlog.id), 'text') ?? '') : '';
    try{ input.dispatchEvent(new Event('input', { bubbles: true })); }catch(e){}
  }
}

function getBlogCommentCount(blog){
  const { state } = getMobileShared();
  const blogId = blog?.id || '';
  if(blogId && state.blogComments && Array.isArray(state.blogComments[blogId])){
    return state.blogComments[blogId].length;
  }
  if(Number.isFinite(blog?.commentsCount)) return blog.commentsCount;
  if(Number.isFinite(blog?.commentCount)) return blog.commentCount;
  if(Array.isArray(blog?.comments)) return blog.comments.length;
  return 0;
}

function getBlogCommentsButtonLabel(blog){
  const { t } = getMobileShared();
  const commentsLabel = t('comments') || 'Comments';
  return `${commentsLabel} [${getBlogCommentCount(blog)}]`;
}

function updateBlogCommentsButtonLabel(blogId){
  const { state } = getMobileShared();
  if(!blogId) return;
  const button = document.querySelector(`.blog-comments-open-btn[data-blog-id="${CSS.escape(blogId)}"]`);
  if(!button) return;
  const blog = Array.isArray(state.blogs) ? state.blogs.find(entry=>entry.id === blogId) : null;
  button.textContent = getBlogCommentsButtonLabel(blog || { id: blogId });
}

async function loadBlogComments(blogId){
  const { api, state, t, updateBlogCommentCountState } = getMobileShared();
  if(!blogId) return;
  const historyEl = document.getElementById('blog-comments-history');
  if(historyEl){ historyEl.innerHTML = `<div class="blog-comments-empty">${t('loading') || 'Loading...'}</div>`; }
  try{
    const res = await api(`/blogs/${encodeURIComponent(blogId)}/comments`, 'GET');
    if(!state.blogComments) state.blogComments = {};
    state.blogComments[blogId] = res.comments || [];
    updateBlogCommentCountState(blogId, state.blogComments[blogId].length);
    getMobileShared().resetBlogCommentsVisibleCount(blogId);
    updateBlogCommentsButtonLabel(blogId);
    await renderBlogComments(blogId);
  }catch(e){
    if(historyEl && state.selectedBlogId === blogId){ historyEl.innerHTML = `<div class="blog-comments-empty">${t('error_loading') || 'Failed to load comments'}</div>`; }
  }
}

async function renderBlogComments(blogId){
  const shared = getMobileShared();
  const { state, t, getOrderedBlogComments, getVisibleBlogComments, getBlogCommentsVisibleCount, ensureBlogPagingState, attachBottomLoadMore, getUser } = shared;
  const historyEl = document.getElementById('blog-comments-history');
  if(!historyEl){ return; }
  if(blogId && state.selectedBlogId !== blogId){ return; }
  if(!blogId){
    historyEl.innerHTML = `<div class="blog-comments-empty">${t('select_blog') || 'Select a blog to view comments'}</div>`;
    return;
  }
  const orderedComments = getOrderedBlogComments(blogId);
  if(!orderedComments.length){
    historyEl.innerHTML = `<div class="blog-comments-empty">${t('no_comments') || 'No comments yet'}</div>`;
    return;
  }
  const visibleComments = getVisibleBlogComments(blogId);
  const pieces = await Promise.all(visibleComments.map(async comment=>{
    try{
      const user = await getUser(comment.author);
      return buildBlogCommentHtml(comment, user);
    }catch(err){
      return buildBlogCommentHtml(comment, { uuid: comment.author });
    }
  }));
  historyEl.innerHTML = pieces.join('');
  shared.attachMiniProfilesBySelector(historyEl, '.message .avatar[data-uuid]');
  historyEl.scrollTop = 0;
  attachBottomLoadMore(historyEl, {
    canLoadMore: ()=> getVisibleBlogComments(blogId).length < orderedComments.length,
    loadingMessage: t('loading_more_comments') || 'Loading more comments',
    loadingClass: 'blog-comments-load-more chat-loading',
    onLoadMore: async ()=>{
      const paging = ensureBlogPagingState();
      paging.comments[blogId] = getBlogCommentsVisibleCount(blogId) + shared.BLOG_PAGE_SIZE;
      await renderBlogComments(blogId);
    }
  });
}

async function toggleBlogHeart(blogId, triggerEl){
  const { api, state, t } = getMobileShared();
  if(!blogId) return;
  try{
    const res = await api(`/blogs/${encodeURIComponent(blogId)}/heart`, 'POST');
    const hearts = Array.isArray(res?.hearts) ? res.hearts : [];
    if(!state.blogs) state.blogs = [];
    const blog = state.blogs.find(b=>b.id === blogId);
    if(blog) blog.hearts = hearts.slice();
    const countEl = document.querySelector(`.blog-heart-count[data-blog-id="${CSS.escape(blogId)}"]`);
    if(countEl) countEl.textContent = String(hearts.length);
    const isActive = state.user ? hearts.includes(state.user.uuid) : false;
    const button = triggerEl || document.querySelector(`.blog-heart-btn[data-blog-id="${CSS.escape(blogId)}"]`);
    if(button){
      button.classList.toggle('active', isActive);
      button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    }
  }catch(e){
    alert(e?.error || 'Failed to react to blog');
  }
}

async function deleteBlog(blogId, containerEl){
  const shared = getMobileShared();
  const { api, state, t } = shared;
  if(!blogId) return;
  const confirmLabel = t('delete_blog_confirm') || 'Delete this blog?';
  if(!confirm(confirmLabel)) return;
  try{
    await api(`/blogs/${encodeURIComponent(blogId)}`, 'DELETE');
    state.blogs = (state.blogs || []).filter(b=>b.id !== blogId);
    const pinnedIds = getPinnedBlogIds(shared);
    if(pinnedIds.delete(blogId)) await persistPinnedBlogIds(shared, pinnedIds);
    if(state.blogComments) delete state.blogComments[blogId];
    normalizeSelectedBlog(shared);
    if(containerEl){ renderBlogsPage(containerEl); }
  }catch(e){
    alert(e?.error || t('delete_blog_failed') || 'Failed to delete blog');
  }
}

function buildBlogCommentHtml(comment, user){
  const { escapeHtmlAttr, escapeHtml, formatTimestamp, renderMarkdown } = getMobileShared();
  const safeId = escapeHtmlAttr(comment.id || '');
  const photo = (user && user.profile && user.profile.photo) ? user.profile.photo : '/import/defaultProfile.jpg';
  const safePhoto = escapeHtmlAttr(photo || '/import/defaultProfile.jpg');
  const name = escapeHtml((user && (user.name || user.uuid)) || comment.author || 'user');
  const time = escapeHtml(formatTimestamp(comment.ts));
  const safeAuthorUuid = escapeHtmlAttr(comment.author || (user && user.uuid) || '');
  return `
    <div class="message blog-comment" data-comment-id="${safeId}">
      <div class="msg-meta">
        <img class="avatar" data-uuid="${safeAuthorUuid}" src="${safePhoto}" alt="${name}" />
        <div class="msg-author">${name}</div>
        <div class="msg-meta-right">
          <div class="msg-time">${time}</div>
        </div>
      </div>
      <div class="msg-text">${renderMarkdown(comment.text||'')}</div>
    </div>`;
}

function wireBlogCommentInput(){
  const shared = getMobileShared();
  const { api, state, t, updateBlogCommentCountState } = shared;
  const sendBtn = document.getElementById('blog-comment-send');
  const input = document.getElementById('blog-comment-input');
  if(!sendBtn || !input) return;
  if(input.dataset.blogDraftBound !== '1'){
    input.dataset.blogDraftBound = '1';
    input.addEventListener('input', ()=>{
      if(!state.selectedBlogId) return;
      writeLocalDraft(shared, getBlogCommentDraftScope(state.selectedBlogId), 'text', input.value);
    });
  }
  const handler = async ()=>{
    const blogId = state.selectedBlogId;
    if(!blogId) return;
    const text = input.value.trim();
    if(!text) return;
    sendBtn.disabled = true;
    try{
      const res = await api(`/blogs/${encodeURIComponent(blogId)}/comments`, 'POST', { text });
      if(!state.blogComments) state.blogComments = {};
      if(!state.blogComments[blogId]) state.blogComments[blogId] = [];
      state.blogComments[blogId].push(res.comment);
      updateBlogCommentCountState(blogId, Number.isFinite(res?.commentsCount) ? res.commentsCount : state.blogComments[blogId].length);
      updateBlogCommentsButtonLabel(blogId);
      clearLocalDraft(shared, getBlogCommentDraftScope(blogId), 'text');
      input.value = '';
      try{ input.dispatchEvent(new Event('input', { bubbles: true })); }catch(e){}
      await renderBlogComments(blogId);
    }catch(e){
      alert(e.error || 'Failed to send comment');
    }finally{
      sendBtn.disabled = !state.selectedBlogId;
    }
  };
  sendBtn.addEventListener('click', handler);
  input.addEventListener('keydown', (ev)=>{
    if(ev.key === 'Enter' && ev.shiftKey){ ev.preventDefault(); handler(); }
  });
}

export async function renderBlogNewPage(el){
  const shared = getMobileShared();
  const { state, t, qs, uploadFile, escapeHtml, api, renderRoute } = shared;
  if(!state.user) return el.innerHTML = '<p>Please login</p>';
  const blogDraftScope = getBlogNewDraftScope();
  const draftTitle = readLocalDraft(shared, blogDraftScope, 'title') ?? '';
  const draftMarkdown = readLocalDraft(shared, blogDraftScope, 'markdown') ?? '';
  el.innerHTML = `
    <div class="window">
      <h3>${t('post_blog') || (t('new') + ' ' + t('blogs'))}</h3>
      <div class="row" style="margin-top:8px">
        <label style="display:block;margin-bottom:4px">${t('title')}</label>
        <input id="blog-title" class="amethyst-input" style="width:100%" placeholder="${t('title')}" value="${escapeHtml(draftTitle)}" />
      </div>
      <div class="row" style="margin-top:8px">
        <label style="display:block;margin-bottom:4px">${t('markdown')}</label>
        <textarea id="blog-md" class="amethyst-input" rows="14" style="width:100%">${escapeHtml(draftMarkdown)}</textarea>
      </div>
      <div class="row" style="margin-top:8px;display:flex;align-items:center;gap:8px">
        <input id="blog-image-input" type="file" accept="image/*" style="display:none" />
        <button id="blog-image-btn" class="btn">${t('upload_image')||'Upload image'}</button>
        <span class="input-hint">![alt](data-url) will be inserted at cursor</span>
      </div>
      <div style="margin-top:12px;display:flex;gap:8px">
        <button id="blog-publish" class="btn">${t('publish')||'Publish'}</button>
        <button id="blog-cancel" class="btn">${t('back')}</button>
      </div>
    </div>
  `;
  const input = qs('#blog-image-input'); const btn = qs('#blog-image-btn'); const ta = qs('#blog-md');
  const titleInput = qs('#blog-title');
  titleInput?.addEventListener('input', ()=> writeLocalDraft(shared, blogDraftScope, 'title', titleInput.value));
  ta?.addEventListener('input', ()=> writeLocalDraft(shared, blogDraftScope, 'markdown', ta.value));
  btn.addEventListener('click', ()=> input.click());
  input.addEventListener('change', async (ev)=>{
    const f = ev.target.files && ev.target.files[0]; if(!f) return;
    try{
      const up = await uploadFile(f);
      const url = up.url || '';
      const type = up.type || f.type || '';
      const name = f.name || up.name || 'file';
      const isVid = /^(video\/)/.test(type) || /\.(mp4|webm|ogg)(\?.*)?$/i.test(name);
      const isImg = /^(image\/)/.test(type) || /\.(png|jpe?g|gif|webp|bmp|svg)(\?.*)?$/i.test(name);
      if(isImg || isVid){
        insertAtCursor(ta, `\n![${escapeHtml(name)}](${url})\n`);
      }else{
        insertAtCursor(ta, `\n[${escapeHtml(name)}](${url})\n`);
      }
      writeLocalDraft(shared, blogDraftScope, 'markdown', ta.value);
    }catch(e){ alert('upload failed'); }
  });
  qs('#blog-cancel').addEventListener('click', ()=>{ location.hash = '#blogs'; renderRoute(); });
  qs('#blog-publish').addEventListener('click', async ()=>{
    const title = qs('#blog-title').value.trim(); const md = qs('#blog-md').value;
    if(!title){ alert(t('title')); return; }
    try{
      await api('/blogs','POST',{ title, markdown: md });
      clearLocalDraft(shared, blogDraftScope, 'title');
      clearLocalDraft(shared, blogDraftScope, 'markdown');
      location.hash = '#blogs';
      renderRoute();
    }catch(e){ alert(e.error||'failed'); }
  });
}

function insertAtCursor(el, text){
  try{
    const start = el.selectionStart || 0; const end = el.selectionEnd || 0; const val = el.value || '';
    el.value = val.slice(0,start) + text + val.slice(end);
    const pos = start + text.length; el.selectionStart = el.selectionEnd = pos; el.focus();
  }catch(e){ el.value += text; }
}