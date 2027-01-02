// Owner commands, inside the service container: node cli.mjs backup | restore <file> | stats
import {backup, newestBackup, openExisting, restore, stats} from './db.mjs';

const {DW1_DATA_DIR: data = '/data', DW1_BACKUP_DIR: backups = '/backup'} = process.env;
const [command, file] = process.argv.slice(2);
const withDatabase = use => {
  const db = openExisting(data);
  try { return use(db); } finally { db.close(); }
};
try {
  if (command === 'backup') console.log(withDatabase(db => backup(db, backups, {force: true, expire: false})));
  else if (command === 'stats') console.log(JSON.stringify({...withDatabase(stats), newest_backup: newestBackup(backups)}));
  else if (command === 'restore' && file) {
    const kept = restore(file, data, backups);
    console.log(`restored; all sessions are closed${kept ? `; the replaced database is in ${kept}` : ''}`);
  } else {
    console.error('usage: node cli.mjs backup | restore <file> | stats');
    process.exit(2);
  }
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
