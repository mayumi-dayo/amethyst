function getRoomPreferenceEntry(db, userId, roomId){
	if(!db || !roomId || !userId) return null;
	db.roomPrefs = db.roomPrefs || [];
	return db.roomPrefs.find(p=>p.userId===userId && p.roomId===roomId) || null;
}

function looksLikeDmRoomId(roomId){
	return typeof roomId === 'string' && roomId.includes(':');
}

function repairRoomPreferenceDefaults(readDB, writeDB){
	try{
		const db = readDB();
		db.roomPrefs = Array.isArray(db.roomPrefs) ? db.roomPrefs : [];
		let mutated = false;
		db.roomPrefs.forEach(pref=>{
			if(!pref || typeof pref !== 'object') return;
			if(typeof pref.notifySound === 'undefined'){
				pref.notifySound = true;
				mutated = true;
			}
			if(typeof pref.notifyBrowser === 'undefined'){
				pref.notifyBrowser = true;
				mutated = true;
			}
			if(looksLikeDmRoomId(pref.roomId) && !pref._notifyExplicit){
				if(pref.notifySound === false){
					pref.notifySound = true;
					mutated = true;
				}
				if(pref.notifyBrowser === false){
					pref.notifyBrowser = true;
					mutated = true;
				}
			}
		});
		if(mutated) writeDB(db);
	}catch(err){
		console.warn('room preference repair failed', err);
	}
}

function registerUserSettingsRoutes(app, deps){
	const {
		authMiddleware,
		readDB,
		writeDB,
		deriveTimezoneFromSource,
		sanitizeUserForClient,
		broadcastPresence,
		notifyContactsProfileUpdated,
		sortRoomsByOrder,
		normalizeRoomOrderInput,
		isDmRoomId,
		normalizeRoomNotificationChannel
	} = deps;

	app.post('/api/rooms/order', authMiddleware, (req,res)=>{
		const db = readDB();
		const user = db.users.find(u=>u.uuid===req.userId);
		if(!user) return res.status(404).json({ error: 'user not found' });
		const candidateRooms = db.rooms.filter(r=> (r.members||[]).includes(req.userId) && !isDmRoomId(r.id, req.userId));
		const validIds = new Set(candidateRooms.map(r=>r.id));
		const normalized = normalizeRoomOrderInput(req.body && req.body.order);
		const filtered = normalized.filter(id=> validIds.has(id));
		user.roomOrder = filtered;
		writeDB(db);
		res.json({ order: filtered });
	});

	app.post('/api/settings', authMiddleware, (req,res)=>{
		try{
			const { status, lang, profile, autoscroll, name, theme, membersPanelExpanded, showFriendProfileInDirectMessages, alwaysShowNavigationBar, notifySoundGlobal, notifySoundVolume, notifySoundCustomUrl, notifySoundCustomName, customFontUrl, customFontName, browserNotify, notifyBlogs, pinnedBlogs } = req.body;
			const db = readDB();
			const user = db.users.find(u=>u.uuid===req.userId);
			if(!user) return res.status(404).json({ error: 'user not found' });
			if(status!==undefined) user.status = status;
			if(lang!==undefined) user.lang = lang;
			try{
				const tzLabel = deriveTimezoneFromSource(req.body || {});
				if(tzLabel) user.lastTimezone = tzLabel;
				else if(Object.prototype.hasOwnProperty.call(req.body || {}, 'lastTimezone') && !req.body.lastTimezone) user.lastTimezone = null;
			}catch(e){}
			if(autoscroll!==undefined) user.autoscroll = !!autoscroll;
			if(profile!==undefined){
				user.profile = Object.assign(user.profile || {}, profile);
				if(Object.prototype.hasOwnProperty.call(profile, 'nameplate')) user.profile.nameplate = profile.nameplate ? String(profile.nameplate) : null;
			}
			if(name!==undefined && typeof name === 'string' && name.trim()) user.name = name.trim();
			const allowedThemes = ['light','dark','forest','pico','lavender','cheeto','tropical','deep-ocean','crimson','haxx0r','lesbian','mlm','sakura'];
			if(theme!==undefined && allowedThemes.includes(theme)) user.theme = theme;
			if(typeof membersPanelExpanded !== 'undefined') user.membersPanelExpanded = !!membersPanelExpanded;
			if(typeof showFriendProfileInDirectMessages !== 'undefined') user.showFriendProfileInDirectMessages = !!showFriendProfileInDirectMessages;
			if(typeof alwaysShowNavigationBar !== 'undefined') user.alwaysShowNavigationBar = !!alwaysShowNavigationBar;
			if(typeof notifySoundGlobal !== 'undefined') user.notifySoundGlobal = !!notifySoundGlobal;
			if(typeof notifySoundVolume !== 'undefined'){
				const num = Number(notifySoundVolume);
				if(Number.isFinite(num)) user.notifySoundVolume = Math.min(1, Math.max(0, num));
			}
			if(typeof notifySoundCustomUrl !== 'undefined') user.notifySoundCustomUrl = notifySoundCustomUrl ? String(notifySoundCustomUrl) : '';
			if(typeof notifySoundCustomName !== 'undefined') user.notifySoundCustomName = notifySoundCustomName ? String(notifySoundCustomName).slice(0,120) : '';
			if(typeof customFontUrl !== 'undefined') user.customFontUrl = customFontUrl ? String(customFontUrl) : '';
			if(typeof customFontName !== 'undefined') user.customFontName = customFontName ? String(customFontName).slice(0,120) : '';
			if(typeof browserNotify !== 'undefined') user.notifyBrowserGlobal = !!browserNotify;
			if(typeof notifyBlogs !== 'undefined') user.notifyBlogs = !!notifyBlogs;
			if(typeof pinnedBlogs !== 'undefined'){
				user.pinnedBlogs = Array.isArray(pinnedBlogs)
					? Array.from(new Set(pinnedBlogs.map(value=>typeof value === 'string' ? value.trim() : '').filter(Boolean))).slice(0, 500)
					: [];
			}
			if(typeof req.body.dnd !== 'undefined') user.dnd = !!req.body.dnd;
			writeDB(db);
			broadcastPresence();
			notifyContactsProfileUpdated(user, db);
			return res.json({ user: sanitizeUserForClient(user) });
		}catch(err){
			console.error('settings update failed', err);
			return res.status(500).json({ error: 'settings update failed' });
		}
	});

	app.get('/api/room-settings/:id', authMiddleware, (req,res)=>{
		try{
			const db = readDB();
			const roomId = req.params.id;
			const room = (db.rooms || []).find(r=>r.id===roomId) || null;
			const pref = getRoomPreferenceEntry(db, req.userId, roomId);
			const storedDisable = pref && typeof pref.disableBackgrounds !== 'undefined' ? !!pref.disableBackgrounds : null;
			const out = {
				notifySound: pref ? (pref.notifySound !== false) : true,
				notifyBrowser: pref ? (pref.notifyBrowser !== false) : true,
				customBackground: pref ? (pref.customBackground || '') : '',
				disableBackgrounds: storedDisable !== null ? storedDisable : isDmRoomId(roomId, req.userId),
				notificationChannel: normalizeRoomNotificationChannel(room || roomId, pref ? pref.notificationChannel : '', req.userId)
			};
			return res.json({ settings: out });
		}catch(err){ return res.status(500).json({ error: 'failed' }); }
	});

	app.post('/api/room-settings/:id', authMiddleware, (req,res)=>{
		try{
			const { notifySound, notifyBrowser, customBackground, disableBackgrounds, notificationChannel } = req.body || {};
			const db = readDB();
			db.roomPrefs = db.roomPrefs || [];
			const roomId = req.params.id;
			const room = (db.rooms || []).find(r=>r.id===roomId) || null;
			let pref = getRoomPreferenceEntry(db, req.userId, roomId);
			const boolWithDefault = (value, fallback=true)=> (typeof value === 'undefined' ? fallback : !!value);
			if(!pref){
				pref = {
					userId: req.userId,
					roomId,
					notifySound: boolWithDefault(notifySound, true),
					notifyBrowser: boolWithDefault(notifyBrowser, true),
					customBackground: typeof customBackground === 'string' ? customBackground : '',
					disableBackgrounds: typeof disableBackgrounds === 'undefined' ? false : !!disableBackgrounds,
					notificationChannel: normalizeRoomNotificationChannel(room || roomId, notificationChannel, req.userId),
					_notifyExplicit: (typeof notifySound !== 'undefined') || (typeof notifyBrowser !== 'undefined')
				};
				db.roomPrefs.push(pref);
			}else{
				if(typeof notifySound !== 'undefined'){
					pref.notifySound = !!notifySound;
					pref._notifyExplicit = true;
				}
				if(typeof notifyBrowser !== 'undefined'){
					pref.notifyBrowser = !!notifyBrowser;
					pref._notifyExplicit = true;
				}
				if(Object.prototype.hasOwnProperty.call(req.body, 'customBackground')) pref.customBackground = typeof customBackground === 'string' ? customBackground : (customBackground ? String(customBackground) : '');
				if(Object.prototype.hasOwnProperty.call(req.body, 'disableBackgrounds')) pref.disableBackgrounds = !!disableBackgrounds;
				if(Object.prototype.hasOwnProperty.call(req.body, 'notificationChannel')) pref.notificationChannel = normalizeRoomNotificationChannel(room || roomId, notificationChannel, req.userId);
			}
			writeDB(db);
			return res.json({ ok:true, settings: {
				notifySound: pref.notifySound!==false,
				notifyBrowser: pref.notifyBrowser!==false,
				customBackground: pref.customBackground || '',
				disableBackgrounds: !!pref.disableBackgrounds,
				notificationChannel: pref.notificationChannel || normalizeRoomNotificationChannel(room || roomId, '', req.userId)
			}});
		}catch(err){ return res.status(500).json({ error: 'failed' }); }
	});
}

module.exports = {
	registerUserSettingsRoutes,
	repairRoomPreferenceDefaults
};
