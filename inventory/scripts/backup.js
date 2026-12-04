'use strict';

/**
 * CLI backup: `npm run backup` writes a consistent snapshot of the live
 * SQLite database (plus photos, optionally) into data/backups/.
 *
 *   npm run backup                 # database only
 *   npm run backup -- --photos     # database + uploaded images (tar.gz)
 *   npm run backup -- --list       # show existing backups
 */

const backups = require('../server/services/backup');
const config = require('../server/config');

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--list')) {
    const list = await backups.listBackups();
    if (!list.length) {
      console.log('No backups yet. Run `npm run backup` to create one.');
      return;
    }
    for (const entry of list) {
      const size = `${(entry.size / 1024).toFixed(1)} KB`;
      console.log(`${entry.name}  ${size}  ${entry.at}`);
    }
    return;
  }

  const includeImages = args.includes('--photos') || args.includes('--images');
  const backup = await backups.createBackup({ includeImages });
  console.log(`Backup created: ${backup.name}`);
  console.log(`Location: ${backup.path || `${config.BACKUPS_DIR}/${backup.name}`}`);
  console.log(includeImages ? 'Contents: database + photos' : 'Contents: database (pass --photos to include images)');
}

main().catch((error) => {
  console.error(`Backup failed: ${error.message}`);
  process.exitCode = 1;
});
