import browser from '../utils/browser-polyfill';
import { defaultPcloudFolder, pcloudAuthorizationUrl } from '../utils/pcloud';
import type { PcloudDirectDestination, PcloudRequestDestination, PcloudWebDavDestination } from '../utils/pcloud';

interface Reply { ok: boolean; error?: string; folder?: string; destination?: PcloudRequestDestination | Omit<PcloudDirectDestination, 'token'> | Omit<PcloudWebDavDestination, 'password'> }

export async function initializePcloudSettings(): Promise<void> {
	const link = document.getElementById('pcloud-request') as HTMLInputElement | null;
	const mode = document.getElementById('pcloud-mode') as HTMLSelectElement | null;
	const requestFields = document.getElementById('pcloud-request-fields');
	const directFields = document.getElementById('pcloud-direct-fields');
	const webDavFields = document.getElementById('pcloud-webdav-fields');
	const folderFields = document.getElementById('pcloud-folder-fields');
	const username = document.getElementById('pcloud-username') as HTMLInputElement | null;
	const password = document.getElementById('pcloud-password') as HTMLInputElement | null;
	const folder = document.getElementById('pcloud-folder') as HTMLInputElement | null;
	const token = document.getElementById('pcloud-token') as HTMLInputElement | null;
	const clientId = document.getElementById('pcloud-client-id') as HTMLInputElement | null;
	const secret = document.getElementById('pcloud-client-secret') as HTMLInputElement | null;
	const code = document.getElementById('pcloud-authorization-code') as HTMLInputElement | null;
	const authorize = document.getElementById('pcloud-authorize') as HTMLButtonElement | null;
	const region = document.getElementById('pcloud-region') as HTMLSelectElement | null;
	const backup = document.getElementById('pcloud-backup') as HTMLInputElement | null;
	const connect = document.getElementById('pcloud-connect') as HTMLButtonElement | null;
	const disconnect = document.getElementById('pcloud-disconnect') as HTMLButtonElement | null;
	const status = document.getElementById('pcloud-status');
	const lastSave = document.getElementById('pcloud-last-save');
	const lastSaveStatus = document.getElementById('pcloud-last-save-status');
	if (!link || !mode || !requestFields || !directFields || !webDavFields || !folderFields || !username || !password || !folder || !token || !clientId || !secret || !code || !authorize || !region || !backup || !connect || !disconnect || !status || connect.dataset.initialized) return;
	connect.dataset.initialized = 'true';
	function showLastSave(raw: unknown) {
		if (!lastSave || !lastSaveStatus) return;
		const value = raw && typeof raw === 'object' ? raw as { message?: string; time?: number; state?: string } : undefined;
		lastSave.classList.toggle('is-hidden', !value?.message);
		if (!value?.message) return;
		const time = value.time ? new Date(value.time).toLocaleString() + ' — ' : '';
		lastSaveStatus.textContent = time + value.message + (value.state === 'saving' && value.time && Date.now() - value.time > 45000 ? ' The save has not reported completion.' : '');
	}
	void browser.storage.local.get('pcloudLastSave').then(value => showLastSave(value.pcloudLastSave)).catch(() => {});
	browser.storage.local.onChanged.addListener(changes => {
		if (changes.pcloudLastSave) showLastSave(changes.pcloudLastSave.newValue);
	});
	let directConnected = false;
	function updateMode() {
		requestFields!.classList.toggle('is-hidden', mode!.value !== 'request');
		directFields!.classList.toggle('is-hidden', mode!.value !== 'direct');
		webDavFields!.classList.toggle('is-hidden', mode!.value !== 'webdav');
		folderFields!.classList.toggle('is-hidden', mode!.value === 'request');
	}
	try {
		const reply = await browser.runtime.sendMessage({ action: 'pcloud:get' }) as Reply;
		if (reply.destination) {
			mode.value = reply.destination.mode || 'request';
			if (reply.destination.mode === 'direct') {
				directConnected = true;
				folder.value = reply.destination.folderPath;
				token.placeholder = 'Connected — leave blank to keep authorization';
				status.textContent = `Connected to ${reply.destination.folderPath}.`;
			} else if (reply.destination.mode === 'webdav') {
				folder.value = reply.destination.folderPath;
				username.value = reply.destination.username;
				password.placeholder = 'Connected — leave blank to keep password';
				status.textContent = `Connected to ${reply.destination.folderPath}.`;
			} else {
				link.value = reply.destination.code;
				status.textContent = 'pCloud File Request is connected on this browser.';
			}
			region.value = reply.destination.region;
			backup.checked = reply.destination.backupOnSave;
		}
	} catch { status.textContent = 'Could not load pCloud settings.'; }
	updateMode();
	mode.addEventListener('change', updateMode);
	authorize.addEventListener('click', async () => {
		try {
			await browser.tabs.create({ url: pcloudAuthorizationUrl(clientId.value) });
			status.textContent = 'Authorize the app in pCloud, then paste the displayed code here and select Verify and save.';
		} catch (error) { status.textContent = (error as Error).message; }
	});
	connect.addEventListener('click', async () => {
		connect.disabled = true;
		const isDirect = mode.value === 'direct';
		const isWebDav = mode.value === 'webdav';
		status.textContent = isDirect || isWebDav ? 'Verifying the destination folder…' : 'Verifying File Request…';
		try {
			if (isDirect && !directConnected && !token.value.trim() && !code.value.trim()) throw new Error('Authorize your pCloud app or enter an existing OAuth token.');
			const fields = { region: region.value, backupOnSave: backup.checked };
			const request = isDirect
				? { action: 'pcloud:setDirect', ...fields, folderPath: folder.value, token: token.value, clientId: clientId.value, clientSecret: secret.value, authorizationCode: code.value }
				: isWebDav ? { action: 'pcloud:setWebDav', ...fields, folderPath: folder.value, username: username.value, password: password.value }
				: { action: 'pcloud:set', ...fields, link: link.value };
			const reply = await browser.runtime.sendMessage(request) as Reply;
			if (!reply.ok) throw new Error(reply.error);
			directConnected = isDirect;
			if (isDirect || isWebDav) {
				folder.value = reply.folder || folder.value;
				token.value = '';
				token.placeholder = isDirect ? 'Connected — leave blank to keep authorization' : 'Enter access token';
				password.value = '';
				password.placeholder = isWebDav ? 'Connected — leave blank to keep password' : '';
				secret.value = '';
				code.value = '';
				status.textContent = `Connected to ${folder.value}. Files will save directly into this folder.`;
			} else status.textContent = 'Connected. Your pCloud File Request is saved.';
		} catch (error) { status.textContent = (error as Error).message; }
		finally { connect.disabled = false; }
	});
	disconnect.addEventListener('click', async () => {
		try {
			const reply = await browser.runtime.sendMessage({ action: 'pcloud:disconnect' }) as Reply;
			if (!reply.ok) throw new Error(reply.error);
			link.value = '';
			directConnected = false;
			username.value = '';
			password.value = '';
			password.placeholder = '';
			folder.value = defaultPcloudFolder;
			token.value = '';
			token.placeholder = 'Enter access token';
			secret.value = '';
			code.value = '';
			backup.checked = false;
			status.textContent = 'Disconnected.';
		} catch (error) { status.textContent = (error as Error).message; }
	});
}
