function registerRoomSettingsRoutes(app, deps){
	const {
		authMiddleware,
		readDB,
		writeDB,
		adminRoleName,
		io,
		isGroupChatRoomForUser,
		sanitizeIncomingChannels,
		pruneUnreadState,
		normalizeRoomNotificationChannel,
		sanitizeRoleColor,
		createMembershipSystemMessage,
		syncRoomAdminState,
		applyUnreadForMessage,
		emitUnreadSummaryToUsers
	} = deps;

	app.post('/api/rooms/:id/update', authMiddleware, (req,res)=>{
		const db = readDB();
		const room = db.rooms.find(r=>r.id===req.params.id);
		if(!room) return res.status(404).json({ error:'room not found' });
		const previousMembers = Array.isArray(room.members) ? room.members.map(memberId => String(memberId || '').trim()).filter(Boolean) : [];
		const previousMemberSet = new Set(previousMembers);
		const previousChannelIds = new Set((Array.isArray(room.channels) ? room.channels : []).map(channel=>{
			if(!channel || typeof channel !== 'object') return '';
			if(typeof channel.channel === 'string' && channel.channel.trim()) return channel.channel.trim();
			if(typeof channel.id === 'string' && channel.id.trim()) return channel.id.trim();
			return '';
		}).filter(Boolean));
		const payloadKeys = Object.keys(req.body || {});
		const requestedMembers = Array.isArray(req.body?.members)
			? req.body.members.map(memberId => typeof memberId === 'string' ? memberId.trim() : '').filter(Boolean)
			: null;
		const groupMemberCanEditSharedSettings = isGroupChatRoomForUser(room, req.userId)
			&& payloadKeys.length > 0
			&& payloadKeys.every(key => ['name', 'icon', 'background', 'banner'].includes(key));
		const groupMemberCanAddMembers = isGroupChatRoomForUser(room, req.userId)
			&& payloadKeys.length === 1
			&& payloadKeys[0] === 'members'
			&& Array.isArray(requestedMembers)
			&& previousMembers.every(memberId => requestedMembers.includes(memberId));
		if(!room.admins.includes(req.userId) && !groupMemberCanEditSharedSettings && !groupMemberCanAddMembers) return res.status(403).json({ error:'not admin' });
		syncRoomAdminState(room, adminRoleName);
		if(!room.roleColors || typeof room.roleColors !== 'object') room.roleColors = {};
		if(!room.roleAssignments || typeof room.roleAssignments !== 'object') room.roleAssignments = {};
		const { name, channels, admins, icon, members, banner, roles, roleAssignments, roleColors, notificationChannel } = req.body;
		if(name!==undefined) room.name = name;
		if(channels!==undefined) room.channels = sanitizeIncomingChannels(channels, room.channels);
		if(admins!==undefined){
			if(Array.isArray(admins)){
				room.admins = Array.from(new Set(admins.map(value => typeof value === 'string' ? value.trim() : '').filter(Boolean)));
			}else{
				room.admins = [];
			}
		}
		if(icon!==undefined) room.icon = icon;
		if(Object.prototype.hasOwnProperty.call(req.body, 'background')) room.background = req.body.background || null;
		if(Object.prototype.hasOwnProperty.call(req.body, 'notificationChannel')){
			room.notificationChannel = normalizeRoomNotificationChannel(room, notificationChannel, req.userId);
		}
		if(banner!==undefined) room.banner = banner;
		if(members!==undefined && Array.isArray(members)) room.members = members;
		if(Array.isArray(roles)){
			const cleanedRoles = Array.from(new Set(roles.map(r=> typeof r === 'string' ? r.trim() : '').filter(Boolean)));
			if(!cleanedRoles.includes(adminRoleName)) cleanedRoles.unshift(adminRoleName);
			room.roles = cleanedRoles;
			Object.keys(room.roleAssignments).forEach(memberId=>{
				const assignments = Array.isArray(room.roleAssignments[memberId]) ? room.roleAssignments[memberId] : [];
				const filtered = assignments.filter(roleName => cleanedRoles.includes(roleName));
				if(filtered.length) room.roleAssignments[memberId] = filtered;
				else delete room.roleAssignments[memberId];
			});
			const validRoleSet = new Set(cleanedRoles);
			Object.keys(room.roleColors).forEach(roleName=>{
				if(!validRoleSet.has(roleName)) delete room.roleColors[roleName];
			});
		}
		if(roleAssignments && typeof roleAssignments === 'object'){
			const nextAssignments = {};
			const validRoles = new Set(room.roles || []);
			Object.entries(roleAssignments).forEach(([memberId, value])=>{
				if(typeof memberId !== 'string') return;
				if(!Array.isArray(value)) return;
				const cleaned = Array.from(new Set(value.map(r=> typeof r === 'string' ? r.trim() : '').filter(roleName => roleName && validRoles.has(roleName))));
				if(cleaned.length) nextAssignments[memberId] = cleaned;
			});
			room.roleAssignments = nextAssignments;
		}
		if(roleColors && typeof roleColors === 'object'){
			const validRoles = new Set(room.roles || []);
			const cleanedColors = {};
			Object.entries(roleColors).forEach(([roleName, colorValue])=>{
				if(typeof roleName !== 'string') return;
				if(!validRoles.has(roleName)) return;
				const color = sanitizeRoleColor(typeof colorValue === 'string' ? colorValue : String(colorValue || ''));
				if(color) cleanedColors[roleName] = color;
			});
			room.roleColors = cleanedColors;
		}else if(Array.isArray(roles)){
			const validRoles = new Set(room.roles || []);
			Object.keys(room.roleColors).forEach(roleName=>{
				if(!validRoles.has(roleName)) delete room.roleColors[roleName];
			});
		}
		if(Array.isArray(room.members)){
			const memberSet = new Set(room.members.map(m=> String(m)));
			Object.keys(room.roleAssignments).forEach(memberId=>{
				if(!memberSet.has(memberId)) delete room.roleAssignments[memberId];
			});
		}
		const joinedSystemMessages = [];
		if(members!==undefined && Array.isArray(members) && previousMemberSet.size > 0 && Array.isArray(room.members)){
			const emittedMemberIds = new Set();
			room.members.forEach(memberId=>{
				const normalizedMemberId = String(memberId || '').trim();
				if(!normalizedMemberId || previousMemberSet.has(normalizedMemberId) || emittedMemberIds.has(normalizedMemberId)) return;
				emittedMemberIds.add(normalizedMemberId);
				const systemMessage = createMembershipSystemMessage(db, room, normalizedMemberId, 'member-joined');
				if(systemMessage) joinedSystemMessages.push(systemMessage);
			});
		}
		if(Array.isArray(channels)){
			room.notificationChannel = normalizeRoomNotificationChannel(room, room.notificationChannel, req.userId);
			const prefs = Array.isArray(db.roomPrefs) ? db.roomPrefs : [];
			prefs.forEach(pref=>{
				if(!pref || pref.roomId !== room.id) return;
				pref.notificationChannel = normalizeRoomNotificationChannel(room, pref.notificationChannel, pref.userId);
			});
		}
		const currentMembers = Array.isArray(room.members) ? room.members.map(memberId => String(memberId || '').trim()).filter(Boolean) : [];
		const nextChannelIds = new Set((Array.isArray(room.channels) ? room.channels : []).map(channel=>{
			if(!channel || typeof channel !== 'object') return '';
			if(typeof channel.channel === 'string' && channel.channel.trim()) return channel.channel.trim();
			if(typeof channel.id === 'string' && channel.id.trim()) return channel.id.trim();
			return '';
		}).filter(Boolean));
		const channelsChanged = previousChannelIds.size !== nextChannelIds.size || Array.from(previousChannelIds).some(channelId=> !nextChannelIds.has(channelId));
		const membersChanged = previousMembers.length !== currentMembers.length || previousMembers.some(memberId=> !currentMembers.includes(memberId));
		const affectedUnreadUsers = new Set(previousMembers);
		currentMembers.forEach(memberId=> affectedUnreadUsers.add(memberId));
		if(channelsChanged || membersChanged){
			pruneUnreadState(db, { userIds: Array.from(affectedUnreadUsers), roomIds: [room.id] });
		}
		syncRoomAdminState(room, adminRoleName);
		writeDB(db);
		if(channelsChanged || membersChanged){
			emitUnreadSummaryToUsers(Array.from(affectedUnreadUsers), db);
		}
		if(joinedSystemMessages.length){
			const changedUsers = new Set();
			joinedSystemMessages.forEach(systemMessage=>{
				const unreadUsers = applyUnreadForMessage(db, systemMessage, systemMessage.author || req.userId);
				(Array.isArray(unreadUsers) ? unreadUsers : []).forEach(userId=> changedUsers.add(userId));
				try{ io && io.to(room.id).emit('message', systemMessage); }catch(e){}
			});
			emitUnreadSummaryToUsers(Array.from(changedUsers), db);
		}
		res.json({ room });
	});
}

module.exports = {
	registerRoomSettingsRoutes
};
