const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const musicMetadata = require('music-metadata');

function computeFileMd5(buffer){
	return crypto.createHash('md5').update(buffer).digest('hex');
}

function ensureUploadsCollection(db){
	if(Array.isArray(db.uploads)) return db.uploads;
	db.uploads = [];
	return db.uploads;
}

function findUploadRecordByMd5(db, uploadDir, md5){
	if(!md5) return null;
	const uploads = ensureUploadsCollection(db);
	for(const record of uploads){
		if(!record || record.md5 !== md5) continue;
		const filename = typeof record.filename === 'string' ? record.filename : '';
		const resolvedPath = filename ? path.join(uploadDir, filename) : null;
		if(resolvedPath && fs.existsSync(resolvedPath)) return record;
	}
	return null;
}

function findUploadRecordByFilename(db, uploadDir, filename){
	if(!filename) return null;
	const normalizedFilename = path.basename(String(filename || ''));
	if(!normalizedFilename) return null;
	const uploads = ensureUploadsCollection(db);
	for(const record of uploads){
		if(!record || record.filename !== normalizedFilename) continue;
		const resolvedPath = path.join(uploadDir, normalizedFilename);
		if(fs.existsSync(resolvedPath)) return record;
	}
	return null;
}

function getUploadFilenameFromUrl(urlValue){
	if(typeof urlValue !== 'string' || !urlValue.trim()) return '';
	try{
		const parsed = new URL(urlValue, 'http://localhost');
		if(!String(parsed.pathname || '').startsWith('/uploads/')) return '';
		return path.basename(parsed.pathname || '');
	}catch(err){
		return '';
	}
}

const uploadAudioMetadataCache = new Map();

function pictureToDataUrl(picture){
	if(!picture || !picture.data || !picture.data.length) return '';
	const mimeType = typeof picture.format === 'string' && picture.format.trim() ? picture.format.trim() : 'image/jpeg';
	return `data:${mimeType};base64,${Buffer.from(picture.data).toString('base64')}`;
}

async function getUploadAudioMetadata(uploadDir, record){
	if(!record || !record.filename) return null;
	const cacheKey = String(record.filename);
	if(uploadAudioMetadataCache.has(cacheKey)) return uploadAudioMetadataCache.get(cacheKey);
	const request = (async()=>{
		try{
			const filePath = path.join(uploadDir, record.filename);
			if(!fs.existsSync(filePath)) return null;
			const parsed = await musicMetadata.parseFile(filePath, { skipCovers: false });
			const common = parsed?.common || {};
			const pictures = Array.isArray(common.picture) ? common.picture : [];
			return {
				title: typeof common.title === 'string' ? common.title.trim() : '',
				artist: typeof common.artist === 'string' ? common.artist.trim() : '',
				album: typeof common.album === 'string' ? common.album.trim() : '',
				pictureUrl: pictureToDataUrl(pictures[0])
			};
		}catch(err){
			return null;
		}
	})();
	uploadAudioMetadataCache.set(cacheKey, request);
	return request;
}

function createUploadRecord({ file, md5, filename, userId }){
	return {
		id: uuidv4(),
		filename,
		originalName: file.originalname || filename,
		url: '/uploads/' + filename,
		md5,
		mimetype: file.mimetype || null,
		size: Number(file.size) || 0,
		uploadedBy: userId || null,
		ts: Date.now()
	};
}

function persistUploadedFile(readDB, writeDB, uploadDir, file, userId){
	if(!file || !file.buffer) return { error: 'no file' };
	const db = readDB();
	const md5 = computeFileMd5(file.buffer);
	const existing = findUploadRecordByMd5(db, uploadDir, md5);
	if(existing){
		return {
			deduplicated: true,
			url: existing.url || ('/uploads/' + existing.filename),
			name: existing.originalName || file.originalname || existing.filename,
			type: existing.mimetype || file.mimetype || null,
			md5,
			filename: existing.filename
		};
	}
	const ext = path.extname(file.originalname || '').toLowerCase();
	const filename = uuidv4() + ext;
	const filePath = path.join(uploadDir, filename);
	fs.writeFileSync(filePath, file.buffer);
	const record = createUploadRecord({ file, md5, filename, userId });
	ensureUploadsCollection(db).push(record);
	writeDB(db);
	return {
		deduplicated: false,
		url: record.url,
		name: record.originalName,
		type: record.mimetype,
		md5,
		filename
	};
}

function registerMediaRoutes(app, deps){
	const { authMiddleware, readDB, writeDB, upload, uploadDir } = deps;

	app.post('/api/upload', authMiddleware, (req, res)=>{
		upload.single('file')(req, res, err=>{
			if(err) return res.status(400).json({ error: String(err.message || err) });
			if(!req.file) return res.status(400).json({ error: 'no file' });
			try{
				const uploaded = persistUploadedFile(readDB, writeDB, uploadDir, req.file, req.userId);
				if(uploaded.error) return res.status(400).json({ error: uploaded.error });
				return res.json({
					url: uploaded.url,
					name: uploaded.name,
					type: uploaded.type,
					md5: uploaded.md5,
					deduplicated: uploaded.deduplicated
				});
			}catch(uploadError){
				return res.status(500).json({ error: String(uploadError.message || uploadError) });
			}
		});
	});

	app.get('/api/upload-metadata', authMiddleware, async (req, res)=>{
		const filename = getUploadFilenameFromUrl(typeof req.query?.url === 'string' ? req.query.url : '');
		if(!filename) return res.status(400).json({ error: 'invalid upload url' });
		const db = readDB();
		const record = findUploadRecordByFilename(db, uploadDir, filename);
		if(!record) return res.status(404).json({ error: 'upload not found' });
		const filePath = path.join(uploadDir, filename);
		let size = Number(record.size) || 0;
		if(!(size > 0)){
			try{ size = fs.statSync(filePath).size; }catch(err){ size = 0; }
		}
		const metadata = await getUploadAudioMetadata(uploadDir, record);
		res.json({
			url: record.url || `/uploads/${filename}`,
			originalName: record.originalName || filename,
			size,
			metadata
		});
	});
}

module.exports = {
	registerMediaRoutes
};
