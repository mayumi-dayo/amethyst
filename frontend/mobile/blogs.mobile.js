import { getMobileShared } from '/mobile/shared.mobile.js';

const BLOG_COMMENT_REACTION_EMOJI = '❤️';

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

function getBlogEditDraftScope(blogId){
  return `blog:edit:${blogId || 'unknown'}`;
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

function getExpandedBlogIds(shared){
  if(!(shared?.state?.expandedBlogIds instanceof Set)){
    shared.state.expandedBlogIds = new Set();
  }
  return shared.state.expandedBlogIds;
}

function getBlogEditorSession(shared){
  const session = shared?.state?.blogEditorSession;
  return session && typeof session === 'object' ? session : null;
}

function startBlogEdit(shared, blogId){
  const normalizedBlogId = String(blogId || '').trim();
  if(!normalizedBlogId) return false;
  const blog = Array.isArray(shared?.state?.blogs) ? shared.state.blogs.find(entry=>entry.id === normalizedBlogId) : null;
  if(!blog) return false;
  shared.state.blogEditorSession = { blogId: normalizedBlogId };
  return true;
}

function clearBlogEditorSession(shared){
  if(shared?.state) delete shared.state.blogEditorSession;
}

function syncBlogEntryPreviewState(shared, entry){
  if(!entry) return;
  const expandedIds = getExpandedBlogIds(shared);
  const blogId = entry.dataset.blogId || '';
  const bodyEl = entry.querySelector('.blog-body');
  if(!bodyEl || !blogId) return;
  const isCollapsible = bodyEl.scrollHeight > 400;
  if(!isCollapsible) expandedIds.delete(blogId);
  entry.classList.toggle('is-collapsible', isCollapsible);
  entry.classList.toggle('is-expanded', isCollapsible && expandedIds.has(blogId));
}

function applyBlogEntryPreviewState(shared, root){
  if(!root) return;
  root.querySelectorAll('.blog-entry[data-blog-id]').forEach(entry=>{
    syncBlogEntryPreviewState(shared, entry);
    entry.querySelectorAll('.blog-body img').forEach(image=>{
      if(image.dataset.blogPreviewBound === '1') return;
      image.dataset.blogPreviewBound = '1';
      image.addEventListener('load', ()=> syncBlogEntryPreviewState(shared, entry));
      image.addEventListener('error', ()=> syncBlogEntryPreviewState(shared, entry));
    });
  });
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
    const menuLabel = escapeHtml(t('blog_actions') || 'Blog actions');
    const editedLabelText = t('edited_label') || '(edited)';
    const editedLabel = b.editedTs ? `<span class="blog-edited-label muted">${escapeHtml(editedLabelText)}</span>` : '';
    return `
      <div class="window blog-entry${isSelected}" data-blog-id="${escapeHtmlAttr(blogId)}" tabindex="0">
        <div class="blog-header">
          <div class="blog-author" data-author-uuid="${escapeHtml(b.author||'')}">
            <img class="blog-author-pic" data-uuid="${escapeHtmlAttr(b.author||'')}" src="/import/defaultProfile.jpg" alt="author" />
            <div class="blog-author-meta"><span class="blog-author-name"></span></div>
          </div>
          <div class="blog-title-wrap"><strong class="blog-title">${escapeHtml(b.title)}</strong>${editedLabel}</div>
        </div>
        <div class="blog-body-wrap">
          <div class="blog-body">${renderMarkdown(b.markdown||'')}</div>
          <div class="blog-body-fade" aria-hidden="true"></div>
        </div>
        <div class="blog-expand-row">
          <button class="blog-expand-btn" data-blog-id="${escapeHtmlAttr(blogId)}" type="button">View more ⌄</button>
        </div>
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
              <div class="blog-comment-composer">
                <div id="blog-comment-reply-preview" class="reply-preview" hidden></div>
                <div class="blog-comment-composer-row">
                  <input id="blog-comment-file-input" type="file" accept="image/*" hidden ${state.selectedBlogId ? '' : 'disabled'} />
                  <button id="blog-comment-attach-btn" class="btn blog-comment-attach-btn" type="button" ${state.selectedBlogId ? '' : 'disabled'}>🖼️</button>
                  <textarea id="blog-comment-input" placeholder="${t('write_comment') || 'Write a comment'}" ${state.selectedBlogId ? '' : 'disabled'}></textarea>
                  <button id="blog-comment-send" class="btn blog-comment-send-btn" ${state.selectedBlogId ? '' : 'disabled'}>${t('send') || 'Send'}</button>
                </div>
              </div>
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
    applyBlogEntryPreviewState(shared, listEl);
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
    qsa('.blog-expand-btn', listEl).forEach(btn=>{
      btn.addEventListener('click', ev=>{
        ev.stopPropagation();
        ev.preventDefault();
        const blogId = btn.dataset.blogId;
        if(!blogId) return;
        getExpandedBlogIds(shared).add(blogId);
        const entry = btn.closest('.blog-entry[data-blog-id]');
        if(entry) syncBlogEntryPreviewState(shared, entry);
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
          onEdit: async ()=>{
            if(!startBlogEdit(shared, blogId)) return;
            location.hash = '#blog-new';
            renderRoute();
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
  const attachBtn = document.getElementById('blog-comment-attach-btn');
  const fileInput = document.getElementById('blog-comment-file-input');
  const replyPreview = document.getElementById('blog-comment-reply-preview');
  const selectedBlog = (state.blogs||[]).find(b=>b.id===state.selectedBlogId);
  if(titleEl){
    titleEl.textContent = selectedBlog ? selectedBlog.title : (t('select_blog') || 'Select a blog');
  }
  const hasBlog = !!selectedBlog;
  if(sendBtn) sendBtn.disabled = !hasBlog;
  if(attachBtn) attachBtn.disabled = !hasBlog;
  if(fileInput) fileInput.disabled = !hasBlog;
  if(input){
    input.disabled = !hasBlog;
    input.value = hasBlog ? (readLocalDraft(shared, getBlogCommentDraftScope(selectedBlog.id), 'text') ?? '') : '';
    try{ input.dispatchEvent(new Event('input', { bubbles: true })); }catch(e){}
  }
  const pendingReply = getPendingBlogCommentReply();
  renderBlogCommentReplyPreview(replyPreview, hasBlog && pendingReply && pendingReply.blogId === selectedBlog.id ? pendingReply : null);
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
    await renderBlogComments(blogId, { scrollToTop: true });
  }catch(e){
    if(historyEl && state.selectedBlogId === blogId){ historyEl.innerHTML = `<div class="blog-comments-empty">${t('error_loading') || 'Failed to load comments'}</div>`; }
  }
}

function getPendingBlogCommentReply(){
  const { state } = getMobileShared();
  const reply = state.pendingBlogCommentReply;
  return reply && typeof reply === 'object' ? reply : null;
}

function clearPendingBlogCommentReply(opts={}){
  const { state } = getMobileShared();
  const pending = getPendingBlogCommentReply();
  if(!pending) return;
  const { force=false, blogId=null } = opts;
  if(!force && blogId && pending.blogId !== blogId) return;
  delete state.pendingBlogCommentReply;
}

function stripBlogCommentMarkdown(text=''){
  return String(text || '')
    .replace(/!\[([^\]]*)\]\(([^)]*)\)/g, (_, alt, url)=>{
      const trimmedAlt = String(alt || '').trim();
      if(trimmedAlt) return trimmedAlt;
      const source = String(url || '').trim();
      return source.split('/').pop() || source;
    })
    .replace(/\[([^\]]+)\]\(([^)]*)\)/g, (_, label, url)=> String(label || url || '').trim())
    .replace(/[>*_`#~|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatBlogCommentSnippet(comment){
  if(comment?.deleted) return '(deleted message)';
  const stripped = stripBlogCommentMarkdown(comment?.text || '');
  if(stripped) return stripped.length > 80 ? `${stripped.slice(0,77)}...` : stripped;
  if(Array.isArray(comment?.attachments) && comment.attachments.length){
    const labels = comment.attachments.map(att=> att?.name || att?.url || '').filter(Boolean);
    if(labels.length){
      const combined = labels.join(', ');
      return combined.length > 80 ? `${combined.slice(0,77)}...` : combined;
    }
    return 'This comment includes an attachment.';
  }
  return '';
}

function renderBlogCommentReplyPreview(container, data){
  if(!container) return;
  if(!data){
    container.hidden = true;
    container.innerHTML = '';
    return;
  }
  const { escapeHtml, t } = getMobileShared();
  const prefix = t('replying_to') || 'Replying to';
  const safeAuthor = escapeHtml(data.authorName || '');
  const safeSnippet = escapeHtml(data.snippet || '');
  const snippetHtml = safeSnippet ? `<div class="reply-preview-snippet">${safeSnippet}</div>` : '';
  container.innerHTML = `
    <div class="reply-preview-text">
      <span class="reply-preview-prefix">${prefix}</span>
      <strong>${safeAuthor}</strong>
    </div>
    ${snippetHtml}
    <button type="button" class="reply-preview-cancel" aria-label="Cancel reply">×</button>
  `;
  container.hidden = false;
  container.querySelector('.reply-preview-cancel')?.addEventListener('click', ()=>{
    clearPendingBlogCommentReply({ force: true });
    updateBlogCommentsHeader();
  });
}

function buildBlogCommentAttachmentHtml(attachments){
  const { escapeHtml, escapeHtmlAttr } = getMobileShared();
  if(!Array.isArray(attachments) || !attachments.length) return '';
  return attachments.map(entry=>{
    const name = entry?.name ? String(entry.name) : '';
    const src = entry?.url ? String(entry.url) : '';
    const type = entry?.type ? String(entry.type) : '';
    if(!src) return '';
    const lowerName = name.toLowerCase();
    const lowerSrc = src.toLowerCase();
    const isVideo = (type && type.startsWith('video')) || lowerSrc.startsWith('data:video') || /\.(mp4|webm|ogg)(\?.*)?$/.test(lowerName) || /\.(mp4|webm|ogg)(\?.*)?$/.test(lowerSrc);
    const isImage = (type && type.startsWith('image')) || lowerSrc.startsWith('data:image') || /\.(png|jpg|jpeg|gif|webp|bmp|svg|avif)(\?.*)?$/.test(lowerName) || /\.(png|jpg|jpeg|gif|webp|bmp|svg|avif)(\?.*)?$/.test(lowerSrc);
    const safeSrc = escapeHtmlAttr(src);
    const safeName = escapeHtmlAttr(name);
    if(isVideo) return `<div class="message-attach"><video controls preload="metadata" src="${safeSrc}" title="${safeName}"></video></div>`;
    if(isImage) return `<div class="message-attach"><a class="md-image-link" href="${safeSrc}" target="_blank" rel="noopener noreferrer"><img src="${safeSrc}" alt="${safeName}" loading="lazy"/></a></div>`;
    const label = name || (src.split('/').pop() || 'download');
    return `<div class="message-attach"><a class="file-link" href="${safeSrc}" download="${escapeHtmlAttr(label)}">${escapeHtml(label)}</a></div>`;
  }).join('');
}

function buildBlogCommentTree(comments){
  const sortedComments = (Array.isArray(comments) ? comments : []).slice().sort((a,b)=> Number(a?.ts || 0) - Number(b?.ts || 0));
  const commentMap = new Map();
  const childrenMap = new Map();
  sortedComments.forEach(comment=>{
    if(comment?.id) commentMap.set(comment.id, comment);
  });
  const roots = [];
  sortedComments.forEach(comment=>{
    const replyTo = comment?.replyTo ? String(comment.replyTo) : '';
    const parent = replyTo && replyTo !== comment.id ? commentMap.get(replyTo) : null;
    if(parent){
      if(!childrenMap.has(parent.id)) childrenMap.set(parent.id, []);
      childrenMap.get(parent.id).push(comment);
      return;
    }
    roots.push(comment);
  });
  return { commentMap, childrenMap, roots };
}

function buildBlogCommentReplyLinkMarkup(comment, tree, userMap){
  const { escapeHtml, escapeHtmlAttr, t } = getMobileShared();
  if(!comment?.replyTo) return '';
  const target = tree.commentMap.get(comment.replyTo);
  const labelText = (()=>{
    if(target){
      const user = userMap.get(target.author);
      return (user && (user.name || user.uuid)) || target.author || (t('unknown_user') || 'Unknown user');
    }
    return t('unknown_user') || 'Unknown user';
  })();
  const snippet = target ? formatBlogCommentSnippet(target) : (t('original_message_missing') || 'Original message is not loaded yet.');
  const prefixBase = t('replying_to_short') || t('replying_to') || 'Replying to';
  const prefixRaw = `${String(prefixBase).replace(/\s*:\s*$/,'')}:`;
  const safePrefix = escapeHtml(prefixRaw);
  const safeSnippet = escapeHtml(snippet);
  const targetUser = target ? userMap.get(target.author) : null;
  const safeAvatar = escapeHtmlAttr(targetUser?.profile?.photo || '/import/defaultProfile.jpg');
  const safeAlt = escapeHtmlAttr(labelText);
  const ariaLabel = `${prefixRaw} ${labelText} ${snippet}`.trim();
  const bodyHtml = target
    ? `<span class="msg-reply-link-body"><img class="msg-reply-link-avatar" src="${safeAvatar}" alt="${safeAlt}"/><span class="msg-reply-link-snippet">${safeSnippet}</span></span>`
    : `<span class="msg-reply-link-body"><span class="msg-reply-link-snippet">${safeSnippet}</span></span>`;
  return `<button type="button" class="msg-reply-link" data-target-message="${escapeHtmlAttr(comment.replyTo)}" aria-label="${escapeHtmlAttr(ariaLabel)}"><span class="msg-reply-link-prefix">${safePrefix}</span>${bodyHtml}</button>`;
}

function getBlogCommentLikeState(comment){
  const { state } = getMobileShared();
  const users = Array.isArray(comment?.reactions?.[BLOG_COMMENT_REACTION_EMOJI]) ? comment.reactions[BLOG_COMMENT_REACTION_EMOJI] : [];
  return {
    count: users.length,
    active: !!(state.user?.uuid && users.includes(state.user.uuid))
  };
}

function replaceBlogCommentInState(blogId, nextComment){
  const { state } = getMobileShared();
  const comments = Array.isArray(state.blogComments?.[blogId]) ? state.blogComments[blogId] : null;
  if(!comments || !nextComment?.id) return;
  const index = comments.findIndex(entry=>entry?.id === nextComment.id);
  if(index === -1) return;
  comments[index] = nextComment;
}

function buildBlogCommentHtml(comment, tree, userMap, depth=0){
  const { escapeHtmlAttr, escapeHtml, formatTimestamp, renderMarkdown, t, state } = getMobileShared();
  const safeId = escapeHtmlAttr(comment.id || '');
  const user = userMap.get(comment.author) || { uuid: comment.author };
  const photo = user?.profile?.photo || '/import/defaultProfile.jpg';
  const safePhoto = escapeHtmlAttr(photo);
  const rawName = (user && (user.name || user.uuid)) || comment.author || 'user';
  const name = escapeHtml(rawName);
  const time = escapeHtml(formatTimestamp(comment.ts));
  const safeAuthorUuid = escapeHtmlAttr(comment.author || user?.uuid || '');
  const bodyHtml = comment.text ? `<div class="msg-text">${renderMarkdown(comment.text || '')}</div>` : '';
  const attachmentsHtml = buildBlogCommentAttachmentHtml(comment.attachments);
  const editedLabel = comment.editedTs ? `<span class="msg-edited-label" title="${escapeHtmlAttr(formatTimestamp(comment.editedTs) || (t('edited_label') || '(edited)'))}">${escapeHtml(t('edited_label') || '(edited)')}</span>` : '';
  const likeState = getBlogCommentLikeState(comment);
  const childComments = tree.childrenMap.get(comment.id) || [];
  const childrenHtml = childComments.length
    ? `<div class="blog-comment-children">${childComments.map(child=>buildBlogCommentHtml(child, tree, userMap, depth + 1)).join('')}</div>`
    : '';
  const deletedTraceTemplate = t('message_deleted_trace') || '{sender} deleted a message';
  const deletedTrace = deletedTraceTemplate.includes('{sender}')
    ? deletedTraceTemplate.replace(/\{sender\}/g, rawName)
    : `${rawName} ${deletedTraceTemplate}`.trim();
  const contentHtml = comment.deleted
    ? `<div class="message message-fragment message-deleted" data-message-id="${safeId}" data-comment-id="${safeId}"><div class="message-deleted-trace">${escapeHtml(deletedTrace)}</div></div>`
    : `<div class="message message-fragment blog-comment-fragment" data-message-id="${safeId}" data-comment-id="${safeId}">
        <div class="msg-meta">
          <img class="avatar message-author-avatar" data-uuid="${safeAuthorUuid}" src="${safePhoto}" alt="${name}" />
          <div class="msg-author-stack">
            <div class="msg-author" data-uuid="${safeAuthorUuid}">${name}</div>
          </div>
          <div class="msg-meta-right">
            <div class="msg-time">${time}${editedLabel}</div>
          </div>
        </div>
        ${bodyHtml}
        ${attachmentsHtml}
        <div class="blog-comment-footer"><div class="blog-comment-footer-right"><button class="blog-heart-btn blog-comment-like-btn${likeState.active ? ' active' : ''}" data-comment-id="${safeId}" data-emoji="${escapeHtmlAttr(BLOG_COMMENT_REACTION_EMOJI)}" type="button">❤️ ${likeState.count}</button><button class="blog-heart-btn blog-more-btn blog-comment-more-btn" data-comment-id="${safeId}" type="button" aria-label="${escapeHtmlAttr(t('message_options') || 'Message options')}">...</button></div></div>
      </div>`;
  return `
    <div class="message-group blog-comment-thread" data-comment-id="${safeId}" data-depth="${escapeHtmlAttr(String(depth))}">
      ${contentHtml}
      ${childrenHtml}
    </div>`;
}

function startBlogCommentReply(commentId){
  const shared = getMobileShared();
  const { state, t } = shared;
  const blogId = state.selectedBlogId;
  if(!blogId || !commentId) return;
  const comments = Array.isArray(state.blogComments?.[blogId]) ? state.blogComments[blogId] : [];
  const comment = comments.find(entry=>entry?.id === commentId);
  if(!comment) return;
  const commentEl = document.querySelector(`.blog-comment-fragment[data-comment-id="${CSS.escape(commentId)}"]`);
  const authorName = commentEl?.querySelector('.msg-author')?.textContent?.trim() || comment.author || (t('unknown_user') || 'Unknown user');
  state.pendingBlogCommentReply = {
    commentId,
    blogId,
    authorName,
    snippet: formatBlogCommentSnippet(comment)
  };
  updateBlogCommentsHeader();
  try{ document.getElementById('blog-comment-input')?.focus(); }catch(e){}
}

let activeBlogCommentEditModal = null;
let activeBlogCommentDeleteModal = null;
let activeBlogCommentActionModal = null;
let mobileBlogCommentLongPressBound = false;
let mobileBlogCommentLongPressSuppressClickUntil = 0;
const mobileBlogCommentLongPressState = {
  timer: null,
  pointerId: null,
  commentId: '',
  startX: 0,
  startY: 0
};

function clearMobileBlogCommentLongPress(){
  if(mobileBlogCommentLongPressState.timer){
    clearTimeout(mobileBlogCommentLongPressState.timer);
  }
  mobileBlogCommentLongPressState.timer = null;
  mobileBlogCommentLongPressState.pointerId = null;
  mobileBlogCommentLongPressState.commentId = '';
  mobileBlogCommentLongPressState.startX = 0;
  mobileBlogCommentLongPressState.startY = 0;
}

function closeBlogCommentActionModal(){
  if(activeBlogCommentActionModal){
    if(typeof activeBlogCommentActionModal._escHandler === 'function'){
      document.removeEventListener('keydown', activeBlogCommentActionModal._escHandler);
    }
    activeBlogCommentActionModal.remove();
    activeBlogCommentActionModal = null;
  }
}

function closeBlogCommentEditModal(){
  if(activeBlogCommentEditModal){
    if(typeof activeBlogCommentEditModal._escHandler === 'function'){
      document.removeEventListener('keydown', activeBlogCommentEditModal._escHandler);
    }
    activeBlogCommentEditModal.remove();
    activeBlogCommentEditModal = null;
  }
}

function closeBlogCommentDeleteModal(){
  if(activeBlogCommentDeleteModal){
    if(typeof activeBlogCommentDeleteModal._escHandler === 'function'){
      document.removeEventListener('keydown', activeBlogCommentDeleteModal._escHandler);
    }
    activeBlogCommentDeleteModal.remove();
    activeBlogCommentDeleteModal = null;
  }
}

function openBlogCommentEditModal(commentId){
  const { state, api, t } = getMobileShared();
  const blogId = state.selectedBlogId;
  if(!blogId || !commentId) return;
  const comment = (state.blogComments?.[blogId] || []).find(entry=>entry?.id === commentId);
  if(!comment || comment.author !== state.user?.uuid) return;
  closeBlogCommentActionModal();
  closeBlogCommentEditModal();
  closeBlogCommentDeleteModal();
  const backdrop = document.createElement('div');
  backdrop.className = 'message-edit-backdrop';
  const modal = document.createElement('div');
  modal.className = 'message-edit-modal window';
  const title = document.createElement('h3');
  title.textContent = t('edit_message_title') || t('edit') || 'Edit';
  const textarea = document.createElement('textarea');
  textarea.classList.add('amethyst-input');
  textarea.value = comment.text || '';
  textarea.rows = 6;
  textarea.setAttribute('aria-label', t('edit_message_title') || t('edit') || 'Edit');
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
  activeBlogCommentEditModal = backdrop;
  const close = ()=>{ if(activeBlogCommentEditModal === backdrop){ closeBlogCommentEditModal(); } };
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
    const trimmed = textarea.value.trim();
    if(!trimmed && !(Array.isArray(comment.attachments) && comment.attachments.length)){
      alert(t('edit_message_empty') || 'Message cannot be empty.');
      return;
    }
    const originalLabel = saveBtn.textContent;
    saveBtn.disabled = true;
    saveBtn.textContent = `${t('save') || 'Save'}...`;
    try{
      const res = await api(`/blog-comments/${encodeURIComponent(commentId)}/edit`, 'POST', { text: trimmed });
      if(res?.comment) replaceBlogCommentInState(blogId, res.comment);
      close();
      await renderBlogComments(blogId, { focusCommentId: commentId });
    }catch(error){
      alert(error?.error || t('edit_message_failed') || 'Failed to edit message.');
    }finally{
      saveBtn.disabled = false;
      saveBtn.textContent = originalLabel;
    }
  };
  saveBtn.addEventListener('click', (ev)=>{ ev.preventDefault(); void doSave(); });
  textarea.addEventListener('keydown', (ev)=>{
    if((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter'){
      ev.preventDefault();
      void doSave();
    }
  });
  setTimeout(()=>{
    try{
      textarea.focus();
      textarea.selectionStart = textarea.value.length;
      textarea.selectionEnd = textarea.value.length;
    }catch(e){}
  }, 0);
}

function openBlogCommentDeleteModal(commentId){
  const { state, api, t, updateBlogCommentCountState } = getMobileShared();
  const blogId = state.selectedBlogId;
  if(!blogId || !commentId) return;
  const comment = (state.blogComments?.[blogId] || []).find(entry=>entry?.id === commentId);
  if(!comment || comment.author !== state.user?.uuid) return;
  closeBlogCommentActionModal();
  closeBlogCommentEditModal();
  closeBlogCommentDeleteModal();
  const backdrop = document.createElement('div');
  backdrop.className = 'message-edit-backdrop';
  const modal = document.createElement('div');
  modal.className = 'message-edit-modal message-delete-modal window';
  const title = document.createElement('h3');
  title.textContent = t('delete_message') || 'Delete message';
  const desc = document.createElement('p');
  desc.textContent = t('delete_message_confirm') || 'Are you sure you want to delete this message?';
  const previewText = formatBlogCommentSnippet(comment) || (Array.isArray(comment.attachments) && comment.attachments.length ? t('message_contains_attachment') || 'This message includes an attachment.' : '');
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
  activeBlogCommentDeleteModal = backdrop;
  const close = ()=>{ if(activeBlogCommentDeleteModal === backdrop){ closeBlogCommentDeleteModal(); } };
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
    deleteBtn.textContent = t('deleting') || 'Deleting...';
    try{
      const res = await api(`/blog-comments/${encodeURIComponent(commentId)}`, 'DELETE');
      if(res?.comment) replaceBlogCommentInState(blogId, res.comment);
      updateBlogCommentCountState(blogId, Number.isFinite(res?.commentsCount) ? res.commentsCount : (state.blogComments?.[blogId] || []).length);
      updateBlogCommentsButtonLabel(blogId);
      const pending = getPendingBlogCommentReply();
      if(pending?.commentId === commentId) clearPendingBlogCommentReply({ blogId });
      updateBlogCommentsHeader();
      close();
      await renderBlogComments(blogId);
    }catch(error){
      alert(error?.error || t('delete_failed') || 'Delete failed');
    }finally{
      deleteBtn.disabled = false;
      deleteBtn.textContent = originalText;
    }
  };
  deleteBtn.addEventListener('click', (ev)=>{ ev.preventDefault(); void doDelete(); });
  setTimeout(()=>{ try{ deleteBtn.focus(); }catch(e){} }, 0);
}

function openBlogCommentActionModal(commentId){
  const { state, t, isMobileShellActive, closeEmojiPicker, closeReactionTooltip } = getMobileShared();
  const blogId = state.selectedBlogId;
  if(!isMobileShellActive() || !blogId || !commentId) return;
  const comment = (state.blogComments?.[blogId] || []).find(entry=>entry?.id === commentId);
  if(!comment || comment.deleted) return;
  closeEmojiPicker();
  closeReactionTooltip();
  closeBlogCommentEditModal();
  closeBlogCommentDeleteModal();
  closeBlogCommentActionModal();
  const backdrop = document.createElement('div');
  backdrop.className = 'message-edit-backdrop';
  backdrop.dataset.commentId = commentId;
  const modal = document.createElement('div');
  modal.className = 'message-edit-modal message-delete-modal message-action-modal window';
  const title = document.createElement('h3');
  title.textContent = t('message_options') || 'Message options';
  const preview = document.createElement('div');
  preview.className = 'message-delete-preview';
  preview.textContent = formatBlogCommentSnippet(comment) || (Array.isArray(comment.attachments) && comment.attachments.length ? t('message_contains_attachment') || 'This message includes an attachment.' : '');
  const actions = document.createElement('div');
  actions.className = 'message-action-list';
  const canEdit = !!(state.user && comment.author === state.user.uuid);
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
  if(canEdit){
    addActionButton(t('delete_message') || 'Delete message', 'delete', 'btn btn-danger room-settings-nav-btn message-action-list-btn');
  }
  modal.appendChild(title);
  modal.appendChild(preview);
  modal.appendChild(actions);
  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);
  activeBlogCommentActionModal = backdrop;
  const close = ()=>{ if(activeBlogCommentActionModal === backdrop){ closeBlogCommentActionModal(); } };
  const escHandler = (ev)=>{
    if(ev.key === 'Escape'){
      ev.preventDefault();
      close();
    }
  };
  backdrop._escHandler = escHandler;
  document.addEventListener('keydown', escHandler);
  backdrop.addEventListener('click', (ev)=>{ if(ev.target === backdrop) close(); });
  actions.addEventListener('click', (ev)=>{
    const btn = ev.target.closest('[data-action]');
    if(!btn) return;
    ev.preventDefault();
    ev.stopPropagation();
    const action = btn.dataset.action;
    if(action === 'edit'){
      close();
      openBlogCommentEditModal(commentId);
      return;
    }
    if(action === 'reply'){
      close();
      startBlogCommentReply(commentId);
      return;
    }
    if(action === 'delete'){
      close();
      openBlogCommentDeleteModal(commentId);
    }
  });
  setTimeout(()=>{ try{ actions.querySelector('[data-action]')?.focus(); }catch(e){} }, 0);
}

function ensureMobileBlogCommentLongPressHandlers(){
  const { isMobileShellActive } = getMobileShared();
  if(mobileBlogCommentLongPressBound) return;
  const cancelLongPress = ()=>{ clearMobileBlogCommentLongPress(); };
  document.addEventListener('pointerdown', (ev)=>{
    if(!isMobileShellActive()) return;
    if(ev.pointerType === 'mouse') return;
    const interactiveTarget = ev.target.closest('button,a,input,textarea,select,label,.msg-reply-link,.message-attach');
    if(interactiveTarget) return;
    const commentEl = ev.target.closest('.blog-comment-fragment[data-comment-id]');
    if(!commentEl) return;
    const commentId = commentEl.dataset.commentId;
    if(!commentId) return;
    clearMobileBlogCommentLongPress();
    mobileBlogCommentLongPressState.pointerId = ev.pointerId;
    mobileBlogCommentLongPressState.commentId = commentId;
    mobileBlogCommentLongPressState.startX = ev.clientX;
    mobileBlogCommentLongPressState.startY = ev.clientY;
    mobileBlogCommentLongPressState.timer = setTimeout(()=>{
      mobileBlogCommentLongPressSuppressClickUntil = Date.now() + 900;
      openBlogCommentActionModal(commentId);
      clearMobileBlogCommentLongPress();
    }, 400);
  }, true);
  document.addEventListener('pointermove', (ev)=>{
    if(mobileBlogCommentLongPressState.pointerId !== ev.pointerId) return;
    const movedX = Math.abs(ev.clientX - mobileBlogCommentLongPressState.startX);
    const movedY = Math.abs(ev.clientY - mobileBlogCommentLongPressState.startY);
    if(movedX > 12 || movedY > 12) cancelLongPress();
  }, true);
  document.addEventListener('pointerup', cancelLongPress, true);
  document.addEventListener('pointercancel', cancelLongPress, true);
  document.addEventListener('scroll', cancelLongPress, true);
  document.addEventListener('click', (ev)=>{
    if(Date.now() > mobileBlogCommentLongPressSuppressClickUntil) return;
    if(!ev.target.closest('.blog-comment-fragment[data-comment-id]')) return;
    ev.preventDefault();
    ev.stopPropagation();
  }, true);
  document.addEventListener('contextmenu', (ev)=>{
    if(Date.now() > mobileBlogCommentLongPressSuppressClickUntil) return;
    if(!ev.target.closest('.blog-comment-fragment[data-comment-id]')) return;
    ev.preventDefault();
  }, true);
  mobileBlogCommentLongPressBound = true;
}

async function editBlogComment(commentId){
  openBlogCommentEditModal(commentId);
}

async function deleteBlogComment(commentId){
  openBlogCommentDeleteModal(commentId);
}

async function toggleBlogCommentReaction(commentId, emoji=BLOG_COMMENT_REACTION_EMOJI){
  const { state, api, t } = getMobileShared();
  const blogId = state.selectedBlogId;
  if(!blogId || !commentId) return;
  try{
    const res = await api(`/blog-comments/${encodeURIComponent(commentId)}/react`, 'POST', { emoji });
    if(res?.comment) replaceBlogCommentInState(blogId, res.comment);
    await renderBlogComments(blogId);
  }catch(error){
    alert(error?.error || t('reaction_failed') || 'Reaction update failed');
  }
}

async function renderBlogComments(blogId, opts={}){
  const shared = getMobileShared();
  const { state, t, getBlogCommentsVisibleCount, ensureBlogPagingState, attachBottomLoadMore, getUser } = shared;
  const historyEl = document.getElementById('blog-comments-history');
  if(!historyEl){ return; }
  if(blogId && state.selectedBlogId !== blogId){ return; }
  if(!blogId){
    historyEl.innerHTML = `<div class="blog-comments-empty">${t('select_blog') || 'Select a blog to view comments'}</div>`;
    return;
  }
  const orderedComments = Array.isArray(state.blogComments?.[blogId]) ? state.blogComments[blogId].slice().sort((a,b)=> Number(a?.ts || 0) - Number(b?.ts || 0)) : [];
  if(!orderedComments.length){
    historyEl.innerHTML = `<div class="blog-comments-empty">${t('no_comments') || 'No comments yet'}</div>`;
    return;
  }
  const previousScrollTop = historyEl.scrollTop;
  const tree = buildBlogCommentTree(orderedComments);
  const authors = Array.from(new Set(orderedComments.map(comment=>comment?.author).filter(Boolean)));
  const userPairs = await Promise.all(authors.map(async authorId=>{
    try{ return [authorId, await getUser(authorId)]; }catch(err){ return [authorId, { uuid: authorId }]; }
  }));
  const userMap = new Map(userPairs);
  const rootThreads = tree.roots.slice().sort((a,b)=> Number(b?.ts || 0) - Number(a?.ts || 0));
  const visibleThreads = rootThreads.slice(0, getBlogCommentsVisibleCount(blogId));
  historyEl.innerHTML = visibleThreads.map(comment=> buildBlogCommentHtml(comment, tree, userMap)).join('');
  ensureMobileBlogCommentLongPressHandlers();
  shared.attachMiniProfilesBySelector(historyEl, '.message .avatar[data-uuid]');
  shared.attachMiniProfilesBySelector(historyEl, '.msg-author[data-uuid]');
  historyEl.querySelectorAll('.blog-comment-like-btn').forEach(button=>{
    button.addEventListener('click', ev=>{
      ev.preventDefault();
      ev.stopPropagation();
      toggleBlogCommentReaction(button.dataset.commentId || '', button.dataset.emoji || BLOG_COMMENT_REACTION_EMOJI);
    });
  });
  historyEl.querySelectorAll('.blog-comment-more-btn').forEach(button=>{
    button.addEventListener('click', ev=>{
      ev.preventDefault();
      ev.stopPropagation();
      openBlogCommentActionModal(button.dataset.commentId || '');
    });
  });
  if(opts.focusCommentId){
    const target = historyEl.querySelector(`.blog-comment-fragment[data-comment-id="${CSS.escape(opts.focusCommentId)}"]`);
    if(target){
      try{ target.scrollIntoView({ behavior: 'smooth', block: 'center' }); }catch(e){ target.scrollIntoView(); }
      target.classList.add('reply-highlight');
      setTimeout(()=> target.classList.remove('reply-highlight'), 1800);
    }
  }else if(opts.scrollToTop){
    historyEl.scrollTop = 0;
  }else{
    historyEl.scrollTop = previousScrollTop;
  }
  attachBottomLoadMore(historyEl, {
    canLoadMore: ()=> getBlogCommentsVisibleCount(blogId) < rootThreads.length,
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

function wireBlogCommentInput(){
  const shared = getMobileShared();
  const { api, state, updateBlogCommentCountState, uploadFile } = shared;
  const sendBtn = document.getElementById('blog-comment-send');
  const input = document.getElementById('blog-comment-input');
  const attachBtn = document.getElementById('blog-comment-attach-btn');
  const fileInput = document.getElementById('blog-comment-file-input');
  if(!sendBtn || !input) return;
  if(input.dataset.blogDraftBound !== '1'){
    input.dataset.blogDraftBound = '1';
    input.addEventListener('input', ()=>{
      if(!state.selectedBlogId) return;
      writeLocalDraft(shared, getBlogCommentDraftScope(state.selectedBlogId), 'text', input.value);
    });
  }
  const submitComment = async ({ text='', attachments=[] }={})=>{
    const blogId = state.selectedBlogId;
    if(!blogId) return null;
    const payload = {};
    const trimmedText = String(text || '').trim();
    if(trimmedText) payload.text = trimmedText;
    if(Array.isArray(attachments) && attachments.length) payload.attachments = attachments;
    const replyMeta = getPendingBlogCommentReply();
    if(replyMeta && replyMeta.blogId === blogId) payload.replyTo = replyMeta.commentId;
    if(!payload.text && !payload.attachments?.length) return null;
    const res = await api(`/blogs/${encodeURIComponent(blogId)}/comments`, 'POST', payload);
    if(!state.blogComments) state.blogComments = {};
    if(!state.blogComments[blogId]) state.blogComments[blogId] = [];
    state.blogComments[blogId].push(res.comment);
    updateBlogCommentCountState(blogId, Number.isFinite(res?.commentsCount) ? res.commentsCount : state.blogComments[blogId].length);
    updateBlogCommentsButtonLabel(blogId);
    clearPendingBlogCommentReply({ blogId });
    updateBlogCommentsHeader();
    await renderBlogComments(blogId, { focusCommentId: res?.comment?.id || '' });
    return res;
  };
  const handler = async ()=>{
    const blogId = state.selectedBlogId;
    if(!blogId) return;
    const text = input.value.trim();
    if(!text) return;
    sendBtn.disabled = true;
    if(attachBtn) attachBtn.disabled = true;
    try{
      await submitComment({ text });
      clearLocalDraft(shared, getBlogCommentDraftScope(blogId), 'text');
      input.value = '';
      try{ input.dispatchEvent(new Event('input', { bubbles: true })); }catch(e){}
    }catch(e){
      alert(e.error || 'Failed to send comment');
    }finally{
      sendBtn.disabled = !state.selectedBlogId;
      if(attachBtn) attachBtn.disabled = !state.selectedBlogId;
    }
  };
  if(attachBtn && fileInput && attachBtn.dataset.blogCommentAttachBound !== '1'){
    attachBtn.dataset.blogCommentAttachBound = '1';
    attachBtn.addEventListener('click', ()=> fileInput.click());
    fileInput.addEventListener('change', async ev=>{
      const file = ev.target.files && ev.target.files[0];
      if(!file || !state.selectedBlogId) return;
      try{
        const uploaded = await uploadFile(file);
        const url = uploaded?.url || '';
        if(!url) throw new Error('upload failed');
        const label = uploaded?.name || file.name || 'image';
        const insertion = `![${label}](${url})`;
        try{ input.focus(); }catch(e){}
        const start = Number.isFinite(input.selectionStart) ? input.selectionStart : input.value.length;
        const end = Number.isFinite(input.selectionEnd) ? input.selectionEnd : input.value.length;
        input.value = `${input.value.slice(0, start)}${insertion}${input.value.slice(end)}`;
        const nextPos = start + insertion.length;
        try{ input.setSelectionRange(nextPos, nextPos); }catch(e){}
        try{ input.dispatchEvent(new Event('input', { bubbles: true })); }catch(e){}
      }catch(error){
        alert(error?.error || 'Failed to attach image');
      }finally{
        fileInput.value = '';
      }
    });
  }
  sendBtn.addEventListener('click', handler);
  input.addEventListener('keydown', (ev)=>{
    if(ev.key === 'Enter' && ev.shiftKey){ ev.preventDefault(); handler(); }
  });
}

export async function renderBlogNewPage(el){
  const shared = getMobileShared();
  const { state, t, qs, uploadFile, escapeHtml, api, renderRoute } = shared;
  if(!state.user) return el.innerHTML = '<p>Please login</p>';
  const editorSession = getBlogEditorSession(shared);
  const editingBlog = editorSession?.blogId ? (Array.isArray(state.blogs) ? state.blogs.find(entry=>entry.id === editorSession.blogId) : null) : null;
  if(editorSession?.blogId && !editingBlog) clearBlogEditorSession(shared);
  const activeEditingBlog = editorSession?.blogId ? (editingBlog || null) : null;
  const blogDraftScope = activeEditingBlog ? getBlogEditDraftScope(activeEditingBlog.id) : getBlogNewDraftScope();
  const draftTitle = readLocalDraft(shared, blogDraftScope, 'title') ?? (activeEditingBlog?.title || '');
  const draftMarkdown = readLocalDraft(shared, blogDraftScope, 'markdown') ?? (activeEditingBlog?.markdown || '');
  const heading = activeEditingBlog ? (t('edit') || 'Edit') : (t('post_blog') || (t('new') + ' ' + t('blogs')));
  const publishLabel = activeEditingBlog ? (t('save') || 'Save') : (t('publish')||'Publish');
  el.innerHTML = `
    <div class="window">
      <h3>${heading}</h3>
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
        <button id="blog-publish" class="btn">${publishLabel}</button>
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
  qs('#blog-cancel').addEventListener('click', ()=>{ clearBlogEditorSession(shared); location.hash = '#blogs'; renderRoute(); });
  qs('#blog-publish').addEventListener('click', async ()=>{
    const title = qs('#blog-title').value.trim(); const md = qs('#blog-md').value;
    if(!title){ alert(t('title')); return; }
    try{
      if(activeEditingBlog){
        await api(`/blogs/${encodeURIComponent(activeEditingBlog.id)}/edit`, 'POST', { title, markdown: md });
      }else{
        await api('/blogs','POST',{ title, markdown: md });
      }
      clearLocalDraft(shared, blogDraftScope, 'title');
      clearLocalDraft(shared, blogDraftScope, 'markdown');
      clearBlogEditorSession(shared);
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