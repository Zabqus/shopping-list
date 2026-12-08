import { mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DATABASE_PATH } from '$app/env/private';
import type { DatabaseSync } from 'node:sqlite';

const KEEP = 7;
const CHECK_MS = 60 * 60 * 1000;
const FILE_RE = /^zakupy-(\d{4}-\d{2}-\d{2})\.db$/;

let started = false;

function backupsDir(): string {
	return join(dirname(resolve(DATABASE_PATH)), 'backups');
}

function todayStamp(): string {
	const d = new Date();
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, '0');
	const day = String(d.getDate()).padStart(2, '0');
	return `${y}-${m}-${day}`;
}

function sqlPath(path: string): string {
	return path.replaceAll('\\', '/').replaceAll("'", "''");
}

function listBackupFiles(dir: string): { name: string; path: string; date: string }[] {
	return readdirSync(dir)
		.map((name) => {
			const match = FILE_RE.exec(name);
			if (!match) return null;
			return { name, path: join(dir, name), date: match[1]! };
		})
		.filter((f): f is { name: string; path: string; date: string } => f !== null)
		.sort((a, b) => b.date.localeCompare(a.date));
}

/** Codzienna kopia SQLite (VACUUM INTO) + usunięcie starszych niż KEEP. */
export function runDailyBackup(db: DatabaseSync): void {
	const dir = backupsDir();
	mkdirSync(dir, { recursive: true });

	const stamp = todayStamp();
	const existing = listBackupFiles(dir);
	if (!existing.some((f) => f.date === stamp)) {
		const dest = join(dir, `zakupy-${stamp}.db`);
		try {
			db.exec(`VACUUM INTO '${sqlPath(dest)}'`);
			console.log(`[db] backup: ${dest}`);
		} catch (err) {
			console.error('[db] backup nie powiódł się:', err);
			return;
		}
	}

	const files = listBackupFiles(dir);
	for (const file of files.slice(KEEP)) {
		try {
			unlinkSync(file.path);
			console.log(`[db] usunięto stary backup: ${file.name}`);
		} catch (err) {
			console.error(`[db] nie udało się usunąć ${file.name}:`, err);
		}
	}
}

/** Uruchamia backup przy starcie i co godzinę sprawdza, czy potrzebny jest nowy dzień. */
export function startBackupScheduler(db: DatabaseSync): void {
	if (started) return;
	started = true;
	runDailyBackup(db);
	setInterval(() => runDailyBackup(db), CHECK_MS).unref?.();
}
