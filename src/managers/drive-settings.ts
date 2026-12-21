import { initializeOAuth } from './drive-oauth-settings';
import browser from '../utils/browser-polyfill';

export async function initializeDriveSettings(): Promise<void> {
	const last = document.getElementById('drive-last-save')!;
	const lastStatus = document.getElementById('drive-last-save-status')!;
	if (!last || last.dataset.initialized) return;
	last.dataset.initialized = 'true';

	function showLast(value: unknown) {
		const entry = value as { time: number; message: string } | undefined;
		last.classList.toggle('is-hidden', !entry?.message);
		lastStatus.textContent = entry?.message ? new Date(entry.time).toLocaleString() + ' — ' + entry.message : '';
	}
	browser.storage.local.onChanged.addListener(changes => {
		if (changes.driveLastSave) showLast(changes.driveLastSave.newValue);
	});
	void browser.storage.local.get('driveLastSave').then(data => showLast(data.driveLastSave)).catch(() => {});
	try { await initializeOAuth(); }
	catch { document.getElementById('oauth-support')!.textContent = 'Could not initialize Google sign-in in this browser.'; }
}
