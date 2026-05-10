function getLocation(locationObject){
	if(locationObject) return locationObject;
	if(typeof window !== 'undefined' && window.location) return window.location;
	if(typeof globalThis !== 'undefined' && globalThis.location) return globalThis.location;
	return null;
}

export function isSecureBrowserContext(locationObject){
	const locationRef = getLocation(locationObject);
	return !!locationRef && locationRef.protocol === 'https:';
}

function parseUrl(rawUrl, locationObject){
	if(typeof rawUrl !== 'string') return null;
	const trimmed = rawUrl.trim();
	if(!trimmed) return null;
	const locationRef = getLocation(locationObject);
	const hasExplicitScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
	const looksLikeBareHost = !hasExplicitScheme && !trimmed.startsWith('/') && !trimmed.startsWith('./') && !trimmed.startsWith('../') && /^[a-z0-9.-]+(?::\d+)?(?:\/.*)?$/i.test(trimmed);
	try{
		if(looksLikeBareHost){
			const baseProtocol = locationRef && locationRef.protocol === 'https:' ? 'https:' : 'http:';
			return new URL(`${baseProtocol}//${trimmed}`);
		}
		return locationRef ? new URL(trimmed, locationRef.href) : new URL(trimmed);
	}catch(err){
		return null;
	}
}

export function normalizeTransportUrl(rawUrl, { transport = 'http', locationObject } = {}){
	const parsed = parseUrl(rawUrl, locationObject);
	if(!parsed) return '';
	const preferSecure = isSecureBrowserContext(locationObject);
	if(transport === 'ws'){
		if(parsed.protocol === 'http:') parsed.protocol = preferSecure ? 'wss:' : 'ws:';
		else if(parsed.protocol === 'https:') parsed.protocol = 'wss:';
		else if(preferSecure && parsed.protocol === 'ws:') parsed.protocol = 'wss:';
	}else{
		if(parsed.protocol === 'ws:') parsed.protocol = preferSecure ? 'https:' : 'http:';
		else if(parsed.protocol === 'wss:') parsed.protocol = 'https:';
		else if(preferSecure && parsed.protocol === 'http:') parsed.protocol = 'https:';
	}
	return parsed.toString();
}

export function normalizeVoiceServerAddress(rawUrl, options){
	return normalizeTransportUrl(rawUrl, { ...(options || {}), transport: 'ws' });
}
