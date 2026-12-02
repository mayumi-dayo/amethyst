#!/usr/bin/env node
// Migrates Amethyst data from a PostgreSQL backup into MySQL / MariaDB.
//
//   node scripts/migrate-postgres-to-mysql.js <backup> [--force] [--dry-run]
//
// <backup> may be:
//   - a plain-SQL pg_dump file (.sql, optionally .gz)
//   - a custom/tar/directory-format pg_dump (needs `pg_restore` on PATH)
//   - a raw JSON file holding the app state payload
//
// The MySQL target comes from server.conf (mysql_* settings) or MYSQL_* env vars;
// db_mode does not need to be changed first. Existing MySQL data is never
// overwritten unless --force is given.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');
const { createAppStateStore } = require('../storage');
const { readServerConfig } = require('../modules/config');
const { resolveDatabaseSettings } = require('../modules/dbconfig');

const SERVER_CONF_PATH = path.join(__dirname, '..', 'server.conf');

function parseArgs(argv){
  const args = { backup: '', force: false, dryRun: false };
  for(const arg of argv){
    if(arg === '--force') args.force = true;
    else if(arg === '--dry-run') args.dryRun = true;
    else if(!args.backup) args.backup = arg;
  }
  return args;
}

function detectFormat(file){
  if(fs.statSync(file).isDirectory()) return 'pg_restore';
  const fd = fs.openSync(file, 'r');
  const head = Buffer.alloc(512);
  const read = fs.readSync(fd, head, 0, 512, 0);
  fs.closeSync(fd);
  if(read >= 2 && head[0] === 0x1f && head[1] === 0x8b) return 'gzip';
  if(head.slice(0, 5).toString('latin1') === 'PGDMP') return 'pg_restore';
  if(read >= 262 && head.slice(257, 262).toString('latin1') === 'ustar') return 'pg_restore';
  return 'text';
}

function pgRestoreToText(file){
  const result = spawnSync('pg_restore', ['--data-only', '--table=app_state', '--file=-', file], { encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 * 1024 });
  if(result.error && result.error.code === 'ENOENT') throw new Error('This backup needs `pg_restore`, which was not found on PATH. Install the PostgreSQL client tools, or create a plain dump with: pg_dump --data-only --table=app_state <db> > backup.sql');
  if(result.status !== 0) throw new Error(`pg_restore failed: ${(result.stderr || '').trim() || `exit code ${result.status}`}`);
  return result.stdout;
}

function loadBackupText(file){
  const kind = detectFormat(file);
  if(kind === 'pg_restore') return pgRestoreToText(file);
  const raw = fs.readFileSync(file);
  if(kind === 'gzip') return zlib.gunzipSync(raw).toString('utf8');
  return raw.toString('utf8');
}

// Decodes one field of a `COPY ... FROM stdin` text-format row.
function unescapeCopyField(value){
  return value.replace(/\\(.)/g, (m, c)=>{
    switch(c){
      case 'n': return '\n';
      case 'r': return '\r';
      case 't': return '\t';
      case 'b': return '\b';
      case 'f': return '\f';
      case 'v': return '\v';
      default: return c;
    }
  });
}

function extractFromCopy(text){
  const header = /^COPY\s+(?:"?\w+"?\.)?"?app_state"?\s*\(([^)]*)\)\s+FROM\s+stdin;?[ \t]*\r?$/im.exec(text);
  if(!header) return null;
  const columns = header[1].split(',').map(c => c.trim().replace(/"/g, ''));
  const payloadIndex = columns.indexOf('payload');
  if(payloadIndex === -1) return null;
  const rows = [];
  const body = text.slice(header.index + header[0].length).replace(/^\r?\n/, '');
  for(const line of body.split('\n')){
    const clean = line.replace(/\r$/, '');
    if(clean === '\\.') break;
    if(!clean) continue;
    // Raw tabs separate fields; tabs inside values are always escaped as \t.
    const fields = clean.split('\t');
    if(fields[payloadIndex] !== undefined) rows.push(unescapeCopyField(fields[payloadIndex]));
  }
  return rows;
}

// Reads one SQL string literal starting at the opening quote; returns [value, indexAfterClosingQuote].
function readSqlString(text, start, escapeStrings){
  let out = '';
  let i = start + 1;
  while(i < text.length){
    const ch = text[i];
    if(ch === "'"){
      if(text[i + 1] === "'"){ out += "'"; i += 2; continue; }
      return [out, i + 1];
    }
    if(escapeStrings && ch === '\\'){
      const next = text[i + 1];
      const map = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' };
      out += Object.prototype.hasOwnProperty.call(map, next) ? map[next] : next;
      i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  throw new Error('Unterminated SQL string literal in backup');
}

function extractFromInsert(text){
  const rows = [];
  const re = /INSERT\s+INTO\s+(?:"?\w+"?\.)?"?app_state"?\s*(?:\(([^)]*)\))?\s*VALUES\s*\(/gi;
  let match;
  while((match = re.exec(text))){
    const columns = match[1] ? match[1].split(',').map(c => c.trim().replace(/"/g, '')) : ['id', 'payload', 'updated_at'];
    const payloadIndex = columns.indexOf('payload');
    if(payloadIndex === -1) continue;
    let i = match.index + match[0].length;
    let field = 0;
    while(i < text.length){
      while(/\s/.test(text[i])) i++;
      let value;
      if(text[i] === "'" || ((text[i] === 'E' || text[i] === 'e') && text[i + 1] === "'")){
        const escape = text[i] !== "'";
        [value, i] = readSqlString(text, escape ? i + 1 : i, escape);
        while(/[\w:]/.test(text[i] || '') && text[i] !== ',') i++; // skip ::jsonb style casts
      }else{
        const end = text.slice(i).search(/[,)]/);
        value = text.slice(i, i + end).trim();
        i += end;
      }
      if(field === payloadIndex){ rows.push(value); break; }
      field++;
      if(text[i] === ',') i++;
      else break;
    }
    re.lastIndex = Math.max(re.lastIndex, i);
  }
  return rows.length ? rows : null;
}

function parsePayload(file){
  const text = loadBackupText(file);
  const trimmed = text.trimStart();
  let candidates;
  if(trimmed.startsWith('{')) candidates = [text];
  else candidates = extractFromCopy(text) || extractFromInsert(text);
  if(!candidates || !candidates.length){
    throw new Error('No app_state row found in the backup. Was it made with a table filter that excluded app_state, or with --schema-only?');
  }
  // The table holds a single row (id = 1); if several turn up, the last one wins.
  const payload = JSON.parse(candidates[candidates.length - 1]);
  if(!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('The app_state payload is not a JSON object');
  return payload;
}

function summarize(payload){
  const count = key => Array.isArray(payload[key]) ? payload[key].length : 0;
  return { users: count('users'), rooms: count('rooms'), messages: count('messages'), blogs: count('blogs'), blogComments: count('blogComments'), uploads: count('uploads') };
}

async function main(){
  const args = parseArgs(process.argv.slice(2));
  if(!args.backup){
    console.error('Usage: node scripts/migrate-postgres-to-mysql.js <backup.sql|.dump|.json> [--force] [--dry-run]');
    process.exitCode = 1;
    return;
  }
  const backupPath = path.resolve(args.backup);
  if(!fs.existsSync(backupPath)) throw new Error(`Backup not found: ${backupPath}`);

  const payload = parsePayload(backupPath);
  const summary = summarize(payload);
  console.log(`Read backup ${backupPath}`);
  console.log(JSON.stringify(summary, null, 2));
  if(args.dryRun){
    console.log('Dry run: nothing was written to MySQL.');
    return;
  }

  const settings = resolveDatabaseSettings(readServerConfig(SERVER_CONF_PATH), { ...process.env, DB_MODE: 'mysql' });
  const store = createAppStateStore({ ...settings, logger: console });
  try{
    const existing = await store.init({ defaultData: {} });
    const existingSummary = summarize(existing || {});
    const hasData = Object.values(existingSummary).some(n => n > 0);
    if(hasData && !args.force){
      throw new Error(`The MySQL database already contains data (${JSON.stringify(existingSummary)}). Re-run with --force to overwrite it.`);
    }
    await store.save(payload);
    await store.flush();
  }finally{
    await store.close();
  }

  // Read back to confirm what landed in MySQL matches the backup.
  const verify = createAppStateStore({ ...settings, logger: console });
  try{
    const stored = summarize(await verify.init({ defaultData: {} }));
    if(JSON.stringify(stored) !== JSON.stringify(summary)) throw new Error(`Verification failed: MySQL holds ${JSON.stringify(stored)}`);
  }finally{
    await verify.close();
  }
  console.log(`Migrated into MySQL database "${settings.mysqlConfig.database}" on ${settings.mysqlConfig.socketPath || settings.mysqlConfig.host}. Set db_mode=mysql in server.conf to use it.`);
}

main().catch(err=>{
  const refused = err && (err.code === 'ECONNREFUSED' || (Array.isArray(err.errors) && err.errors.some(e => e && e.code === 'ECONNREFUSED')));
  console.error(refused ? 'Could not connect to MySQL. Check that it is running and that server.conf points at it.' : (err.message || err));
  process.exitCode = 1;
});
