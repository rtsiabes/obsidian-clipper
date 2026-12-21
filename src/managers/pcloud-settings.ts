import browser from '../utils/browser-polyfill';
import type { PcloudDestination } from '../utils/pcloud';

interface Reply { ok: boolean; error?: string; destination?: PcloudDestination }

export async function initializePcloudSettings(): Promise<void> {
	const link = document.getElementById('pcloud-request') as HTMLInputElement | null;
	const region = document.getElementById('pcloud-region') as HTMLSelectElement | null;
	const backup = document.getElementById('pcloud-backup') as HTMLInputElement | null;
	const connect = document.getElementById('pcloud-connect') as HTMLButtonElement | null;
	const disconnect = document.getElementById('pcloud-disconnect') as HTMLButtonElement | null;
	const status = document.getElementById('pcloud-status');
	if (!link || !region || !backup || !connect || !disconnect || !status || connect.dataset.initialized) return;
	connect.dataset.initialized = 'true';
	try {
		const reply = await browser.runtime.sendMessage({ action: 'pcloud:get' }) as Reply;
		if (reply.destination) {
			link.value = reply.destination.code;
			region.value = reply.destination.region;
			backup.checked = reply.destination.backupOnSave;
			status.textContent = 'pCloud is connected on this browser.';
		}
	} catch { status.textContent = 'Could not load pCloud settings.'; }
	connect.addEventListener('click', async () => {
		connect.disabled = true;
		status.textContent = 'Verifying File Request…';
		try {
			const reply = await browser.runtime.sendMessage({ action: 'pcloud:set', link: link.value, region: region.value, backupOnSave: backup.checked }) as Reply;
			if (!reply.ok) throw new Error(reply.error);
			status.textContent = 'Connected. Your pCloud settings are saved.';
		} catch (error) { status.textContent = (error as Error).message; }
		finally { connect.disabled = false; }
	});
	disconnect.addEventListener('click', async () => {
		try {
			const reply = await browser.runtime.sendMessage({ action: 'pcloud:disconnect' }) as Reply;
			if (!reply.ok) throw new Error(reply.error);
			link.value = '';
			backup.checked = false;
			status.textContent = 'Disconnected.';
		} catch (error) { status.textContent = (error as Error).message; }
	});
}
