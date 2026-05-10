const fs = require('fs');
const path = require('path');

function readServerConfig(configPath){
	try{
		if(!fs.existsSync(configPath)) return {};
		const raw = fs.readFileSync(configPath, 'utf8');
		return raw.split(/\r?\n/).reduce((config, line)=>{
			const trimmed = line.trim();
			if(!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) return config;
			const separatorIndex = trimmed.indexOf('=');
			if(separatorIndex === -1) return config;
			const key = trimmed.slice(0, separatorIndex).trim();
			const value = trimmed.slice(separatorIndex + 1).trim();
			if(key) config[key] = value;
			return config;
		}, {});
	}catch(err){
		console.warn('Failed to read server.conf', err);
		return {};
	}
}

function getNumberConfigValue(...values){
	for(const value of values){
		if(value === undefined || value === null || value === '') continue;
		const num = Number(value);
		if(Number.isFinite(num)) return num;
	}
	return null;
}

function getStringConfigValue(...values){
	for(const value of values){
		if(value === undefined || value === null) continue;
		const normalized = String(value).trim();
		if(normalized) return normalized;
	}
	return '';
}

function getBooleanConfigValue(...values){
	for(const value of values){
		if(value === undefined || value === null || value === '') continue;
		if(typeof value === 'boolean') return value;
		const normalized = String(value).trim().toLowerCase();
		if(['1', 'true', 'yes', 'on'].includes(normalized)) return true;
		if(['0', 'false', 'no', 'off'].includes(normalized)) return false;
	}
	return null;
}

function parseByteSizeConfigValue(...values){
	for(const value of values){
		if(value === undefined || value === null || value === '') continue;
		if(typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.floor(value);
		const normalized = String(value).trim().toLowerCase();
		if(!normalized) continue;
		const match = normalized.match(/^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/i);
		if(!match) continue;
		const amount = Number(match[1]);
		if(!Number.isFinite(amount) || amount < 0) continue;
		const unit = (match[2] || 'b').toLowerCase();
		const multiplier = unit === 'gb'
			? 1024 * 1024 * 1024
			: unit === 'mb'
				? 1024 * 1024
				: unit === 'kb'
					? 1024
					: 1;
		return Math.floor(amount * multiplier);
	}
	return null;
}

function getMaxVoicechatBitrate(envValue, serverConfig){
	const configured = getNumberConfigValue(envValue, serverConfig && serverConfig.max_voicechat_bitrate, 64);
	if(Number.isFinite(configured) && configured > 0) return configured;
	return 64;
}

function resolveConfigPath(baseDir, filePath){
	const normalized = getStringConfigValue(filePath);
	if(!normalized) return '';
	return path.isAbsolute(normalized) ? normalized : path.join(baseDir, normalized);
}

function loadTlsCredentials({ baseDir, keyPath, certPath, caPath, label }){
	const resolvedKeyPath = resolveConfigPath(baseDir, keyPath);
	const resolvedCertPath = resolveConfigPath(baseDir, certPath);
	if(!resolvedKeyPath || !resolvedCertPath){
		throw new Error(`${label} requires both key and cert paths.`);
	}
	const options = {
		key: fs.readFileSync(resolvedKeyPath),
		cert: fs.readFileSync(resolvedCertPath)
	};
	const resolvedCaPath = resolveConfigPath(baseDir, caPath);
	if(resolvedCaPath){
		options.ca = fs.readFileSync(resolvedCaPath);
	}
	return options;
}

module.exports = {
	getBooleanConfigValue,
	getMaxVoicechatBitrate,
	getNumberConfigValue,
	getStringConfigValue,
	loadTlsCredentials,
	parseByteSizeConfigValue,
	readServerConfig,
	resolveConfigPath
};
