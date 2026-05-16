const { v4: uuidv4 } = require('uuid');

function canViewBlog(db, blogId, userId){
	if(!db || !blogId || !userId) return null;
	const blog = db.blogs.find(entry=>entry.id === blogId);
	if(!blog) return null;
	if(!Array.isArray(blog.hearts)) blog.hearts = [];
	const user = db.users.find(entry=>entry.uuid === userId);
	if(!user) return null;
	user.friends = user.friends || [];
	if(blog.author === userId) return blog;
	if(user.friends.includes(blog.author)) return blog;
	return null;
}

function syncBlogCommentCount(db, blog){
	if(!db || !blog || !blog.id) return 0;
	db.blogComments = db.blogComments || [];
	const count = db.blogComments.reduce((total, comment)=>total + (comment && comment.blogId === blog.id ? 1 : 0), 0);
	blog.commentsCount = count;
	return count;
}

function findBlogCommentWithBlog(db, commentId){
	db.blogComments = db.blogComments || [];
	const comment = db.blogComments.find(entry=>entry && entry.id === commentId);
	if(!comment) return { comment: null, blog: null };
	const blog = (db.blogs || []).find(entry=>entry && entry.id === comment.blogId) || null;
	return { comment, blog };
}

function collectBlogCommentDescendantIds(db, blogId, parentId){
	const descendants = new Set();
	const queue = [parentId];
	const comments = Array.isArray(db.blogComments) ? db.blogComments : [];
	while(queue.length){
		const currentId = queue.shift();
		comments.forEach(comment=>{
			if(!comment || comment.blogId !== blogId || comment.replyTo !== currentId || descendants.has(comment.id)) return;
			descendants.add(comment.id);
			queue.push(comment.id);
		});
	}
	return descendants;
}

function serializeBlogForClient(db, blog){
	if(!blog) return null;
	if(!Array.isArray(blog.hearts)) blog.hearts = [];
	const commentsCount = syncBlogCommentCount(db, blog);
	return Object.assign({}, blog, { commentsCount });
}

function registerBlogRoutes(app, deps){
	const {
		authMiddleware,
		readDB,
		writeDB,
		clearTopbarUnread,
		emitBlogPostNotifications,
		emitBlogCommentNotification,
		emitUnreadSummaryToUsers,
		incrementTopbarUnread
	} = deps;

	function markBlogsUnreadForUsers(db, userIds){
		const changedUsers = Array.from(new Set((Array.isArray(userIds) ? userIds : [])
			.map(userId=> String(userId || '').trim())
			.filter(Boolean)));
		changedUsers.forEach(userId=>{
			incrementTopbarUnread(db, userId, 'blogs');
		});
		return changedUsers;
	}

	function getBlogPostRecipients(db, authorId){
		const author = db.users.find(entry=>entry.uuid === authorId);
		if(!author) return [];
		const friends = Array.isArray(author.friends) ? author.friends : [];
		return friends.filter(friendId=>{
			if(!friendId || friendId === authorId) return false;
			const friend = db.users.find(entry=>entry.uuid === friendId);
			return !!(friend && friend.notifyBlogs !== false);
		});
	}

	function getBlogCommentRecipients(db, blog, commentAuthorId){
		if(!blog || !blog.author || blog.author === commentAuthorId) return [];
		const target = db.users.find(entry=>entry.uuid === blog.author);
		return target && target.notifyBlogs !== false ? [blog.author] : [];
	}

	app.post('/api/blogs', authMiddleware, (req,res)=>{
		const { title, markdown, attachments = [] } = req.body || {};
		const db = readDB();
		db.blogComments = db.blogComments || [];
		const blog = { id: uuidv4(), author: req.userId, title, markdown, attachments, ts: Date.now(), hearts: [], commentsCount: 0, editedTs: null };
		db.blogs.push(blog);
		const changedUsers = markBlogsUnreadForUsers(db, getBlogPostRecipients(db, req.userId));
		writeDB(db);
		emitUnreadSummaryToUsers(changedUsers, db);
		emitBlogPostNotifications(db, blog);
		res.json({ blog: serializeBlogForClient(db, blog) });
	});

	app.post('/api/blogs/:blogId/edit', authMiddleware, (req,res)=>{
		const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
		const markdown = typeof req.body?.markdown === 'string' ? req.body.markdown : '';
		if(!title) return res.status(400).json({ error: 'missing title' });
		const db = readDB();
		db.blogComments = db.blogComments || [];
		const blog = db.blogs.find(entry=>entry.id === req.params.blogId);
		if(!blog) return res.status(404).json({ error: 'blog not found' });
		if(blog.author !== req.userId) return res.status(403).json({ error: 'forbidden' });
		blog.title = title;
		blog.markdown = markdown;
		blog.editedTs = Date.now();
		writeDB(db);
		res.json({ blog: serializeBlogForClient(db, blog) });
	});

	app.get('/api/blogs', authMiddleware, (req,res)=>{
		const db = readDB();
		db.blogComments = db.blogComments || [];
		const user = db.users.find(entry=>entry.uuid === req.userId);
		const friends = (user && user.friends) || [];
		const blogs = db.blogs
			.filter(blog=>friends.includes(blog.author) || blog.author === req.userId)
			.map(blog=>serializeBlogForClient(db, blog));
		writeDB(db);
		res.json({ blogs });
	});

	app.post('/api/blogs/unread/clear', authMiddleware, (req,res)=>{
		const db = readDB();
		const cleared = clearTopbarUnread(db, req.userId, 'blogs');
		if(cleared) writeDB(db);
		emitUnreadSummaryToUsers([req.userId], db);
		res.json({ ok: true, cleared });
	});

	app.post('/api/blogs/:blogId/heart', authMiddleware, (req,res)=>{
		const db = readDB();
		const blog = canViewBlog(db, req.params.blogId, req.userId);
		if(!blog) return res.status(404).json({ error: 'blog not found' });
		if(!Array.isArray(blog.hearts)) blog.hearts = [];
		const idx = blog.hearts.indexOf(req.userId);
		if(idx >= 0) blog.hearts.splice(idx, 1);
		else blog.hearts.push(req.userId);
		writeDB(db);
		res.json({ blogId: blog.id, hearts: blog.hearts.slice() });
	});

	app.delete('/api/blogs/:blogId', authMiddleware, (req,res)=>{
		const db = readDB();
		const blog = db.blogs.find(entry=>entry.id === req.params.blogId);
		if(!blog) return res.status(404).json({ error: 'blog not found' });
		if(blog.author !== req.userId) return res.status(403).json({ error: 'forbidden' });
		db.blogs = db.blogs.filter(entry=>entry.id !== blog.id);
		db.blogComments = (db.blogComments || []).filter(entry=>entry.blogId !== blog.id);
		writeDB(db);
		res.json({ ok: true, blogId: blog.id });
	});

	app.get('/api/blogs/:blogId/comments', authMiddleware, (req,res)=>{
		const db = readDB();
		db.blogComments = db.blogComments || [];
		const blog = canViewBlog(db, req.params.blogId, req.userId);
		if(!blog) return res.status(404).json({ error: 'blog not found' });
		const comments = db.blogComments.filter(comment=>comment.blogId === blog.id).sort((a,b)=>a.ts - b.ts);
		res.json({ comments });
	});

	app.post('/api/blogs/:blogId/comments', authMiddleware, (req,res)=>{
		const db = readDB();
		db.blogComments = db.blogComments || [];
		const blog = canViewBlog(db, req.params.blogId, req.userId);
		if(!blog) return res.status(404).json({ error: 'blog not found' });
		const text = (req.body && req.body.text) ? String(req.body.text).trim() : '';
		const attachments = Array.isArray(req.body?.attachments)
			? req.body.attachments
				.map(entry=>({
					name: entry && entry.name ? String(entry.name) : '',
					url: entry && entry.url ? String(entry.url) : '',
					type: entry && entry.type ? String(entry.type) : ''
				}))
				.filter(entry=>entry.url)
			: [];
		if(!text && !attachments.length) return res.status(400).json({ error: 'missing text' });
		const replyToRaw = req.body && req.body.replyTo ? String(req.body.replyTo).trim() : '';
		let replyTo = null;
		if(replyToRaw){
			const parentComment = db.blogComments.find(comment=>comment && comment.id === replyToRaw && comment.blogId === blog.id);
			if(!parentComment) return res.status(400).json({ error: 'invalid reply target' });
			replyTo = parentComment.id;
		}
		const comment = { id: uuidv4(), blogId: blog.id, author: req.userId, text, attachments, replyTo, ts: Date.now() };
		db.blogComments.push(comment);
		blog.commentsCount = Number(blog.commentsCount || 0) + 1;
		const changedUsers = markBlogsUnreadForUsers(db, getBlogCommentRecipients(db, blog, req.userId));
		writeDB(db);
		emitUnreadSummaryToUsers(changedUsers, db);
		emitBlogCommentNotification(db, blog, comment);
		res.json({ comment, commentsCount: blog.commentsCount });
	});

	app.post('/api/blog-comments/:commentId/edit', authMiddleware, (req,res)=>{
		const db = readDB();
		const { comment, blog } = findBlogCommentWithBlog(db, req.params.commentId);
		if(!comment || !blog || !canViewBlog(db, blog.id, req.userId)) return res.status(404).json({ error: 'comment not found' });
		if(comment.author !== req.userId) return res.status(403).json({ error: 'forbidden' });
		if(comment.deleted) return res.status(400).json({ error: 'comment deleted' });
		const text = req.body && typeof req.body.text === 'string' ? req.body.text.trim() : '';
		const attachments = Array.isArray(comment.attachments) ? comment.attachments.filter(entry=>entry && entry.url) : [];
		if(!text && !attachments.length) return res.status(400).json({ error: 'missing text' });
		comment.text = text;
		comment.editedTs = Date.now();
		writeDB(db);
		res.json({ comment });
	});

	app.delete('/api/blog-comments/:commentId', authMiddleware, (req,res)=>{
		const db = readDB();
		const { comment, blog } = findBlogCommentWithBlog(db, req.params.commentId);
		if(!comment || !blog || !canViewBlog(db, blog.id, req.userId)) return res.status(404).json({ error: 'comment not found' });
		if(comment.author !== req.userId) return res.status(403).json({ error: 'forbidden' });
		if(!comment.deleted){
			comment.deleted = true;
			comment.deletedTs = Date.now();
			comment.editedTs = null;
			comment.text = '';
			comment.attachments = [];
			comment.reactions = {};
		}
		const commentsCount = syncBlogCommentCount(db, blog);
		writeDB(db);
		res.json({ ok: true, comment, commentsCount });
	});

	app.post('/api/blog-comments/:commentId/react', authMiddleware, (req,res)=>{
		const db = readDB();
		const { comment, blog } = findBlogCommentWithBlog(db, req.params.commentId);
		if(!comment || !blog || !canViewBlog(db, blog.id, req.userId)) return res.status(404).json({ error: 'comment not found' });
		if(comment.deleted) return res.status(400).json({ error: 'comment deleted' });
		const emoji = typeof req.body?.emoji === 'string' && req.body.emoji.trim() ? req.body.emoji.trim() : '❤️';
		if(emoji.length > 16) return res.status(400).json({ error: 'invalid reaction' });
		const reactions = comment.reactions && typeof comment.reactions === 'object' ? comment.reactions : {};
		const users = Array.isArray(reactions[emoji]) ? reactions[emoji].map(String) : [];
		if(users.includes(req.userId)){
			reactions[emoji] = users.filter(userId=>userId !== req.userId);
			if(!reactions[emoji].length) delete reactions[emoji];
		}else{
			reactions[emoji] = users.concat(req.userId);
		}
		comment.reactions = reactions;
		writeDB(db);
		res.json({ comment });
	});
}

module.exports = {
	registerBlogRoutes
};
