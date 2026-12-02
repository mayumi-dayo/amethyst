function formatLogTimestamp(dateInput){
	const now = dateInput ? new Date(dateInput) : new Date();
	const pad = value => String(value).padStart(2, '0');
	return `${pad(now.getHours())}:${pad(now.getMinutes())}, ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function registerConnectionHandlers(io, deps){
	const {
		readDB,
		writeDB,
		sessionCookieName,
		defaultHistoryLimit,
		getSessionTokenFromSocket,
		resolveSessionUserId,
		getSocketClientKind,
		registerAuthenticatedSocket,
		collectRecentMessages,
		buildUnreadSummaryPayload,
		emitUnreadSummaryToUser,
		attachTelemetrySocketHandlers,
		attachMessageSocketHandlers,
		broadcastPresence,
		isDmRoomId,
		createMessageRecord,
		updateMessageReaction,
		emitUnreadSummaryToUsers,
		notifyUsersOfMessage,
		incrementUnreadCount,
		userHasActiveFocus,
		emitCurrentVoiceParticipantsToSocket
	} = deps;

	io.on('connection', socket=>{
		const connectionTs = formatLogTimestamp();
		const clientKind = getSocketClientKind(socket);
		const isNotificationDaemonSocket = clientKind === 'notificationdaemon';
		const db = readDB();
		const token = getSessionTokenFromSocket(socket, sessionCookieName, db);
		const uid = resolveSessionUserId(db, token);
		if(!uid){
			console.log(`\x1b[32msocket connected without auth user=unknown kind=${clientKind} ts=${connectionTs}\x1b[0m`);
			return;
		}
		console.log(`\x1b[32m${connectionTs} : ${uid} connected type=${clientKind}\x1b[0m`);
		registerAuthenticatedSocket(socket, { uid, clientKind, isNotificationDaemonSocket });

		if(!isNotificationDaemonSocket){
			const roomsForUser = db.rooms.filter(room=>room.members && room.members.includes(uid)).map(room=>room.id);
			const history = collectRecentMessages(db, roomsForUser, defaultHistoryLimit);
			socket.emit('history', history);
			try{ socket.emit('unread:summary', buildUnreadSummaryPayload(db, uid)); }catch(err){}
			try{ emitCurrentVoiceParticipantsToSocket(socket, uid, db); }catch(err){}
		}

		attachTelemetrySocketHandlers(socket, {
			uid,
			isNotificationDaemonSocket,
			emitUnreadSummaryToUser
		});

		attachMessageSocketHandlers(socket, {
			uid,
			isNotificationDaemonSocket,
			readDB,
			writeDB,
			io,
			broadcastPresence,
			isDmRoomId,
			createMessageRecord,
			updateMessageReaction,
			emitUnreadSummaryToUsers,
			notifyUsersOfMessage,
			incrementUnreadCount,
			userHasActiveFocus
		});

		socket.on('voice:participants:request', (payload={})=>{
			if(isNotificationDaemonSocket) return;
			try{
				emitCurrentVoiceParticipantsToSocket(socket, uid, null, {
					roomId: payload && payload.roomId ? String(payload.roomId) : ''
				});
			}catch(err){}
		});

		socket.on('disconnect', ()=>{
			const disconnectTs = formatLogTimestamp();
			console.log(`\x1b[31m${disconnectTs} : ${uid || 'unknown'} disconnected type=${clientKind}\x1b[0m`);
		});
	});
}

module.exports = {
	registerConnectionHandlers
};
