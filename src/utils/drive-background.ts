import browser from 'webextension-polyfill';
import { driveNoteName } from './drive';
import { buildXClip, XPost } from './drive-x';
import { OAuthSession, preferenceKey, sessionKey, uploadOAuthFiles } from './drive-oauth';
import { Preference, renewSession } from './drive-renewal';

const lastSaveKey = 'driveLastSave';

async function trackSave(request: Record<string, any>, sender: browser.Runtime.MessageSender, save: (progress: (message: string) => Promise<void>) => Promise<{ ok: true; file: string; folder?: string; attachments?: number }>) {
	let current = '';
	const update = async (message: string, state: 'saving' | 'saved' | 'failed') => {
		current = state === 'saving' ? message : '';
		await browser.storage.local.set({ [lastSaveKey]: { message, state, time: Date.now() } }).catch(() => {});
		if (request.action === 'drive:saveXPost' && typeof request.requestId === 'string' && sender.tab?.id !== undefined) {
			await browser.tabs.sendMessage(sender.tab.id, { action: 'drive:saveProgress', requestId: request.requestId, message, state }, { frameId: 0 }).catch(() => {});
		}
	};
	// Keep the extension worker active while fetching media and uploading multiple files.
	const keepAlive = setInterval(() => { if (current) void update(current, 'saving'); }, 15000);
	try {
		await update('Preparing clip…', 'saving');
		const result = await save(message => update(message, 'saving'));
		const folder = result.folder ? result.folder.replace(/\/$/, '') + '/' : '';
		await update(`Saved to Google Drive: ${folder}${result.file}`, 'saved');
		return result;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		await update(`Google Drive save failed: ${message}`, 'failed');
		throw error;
	} finally { clearInterval(keepAlive); }
}

async function activeDestination(automatic = false) {
	const pref = (await browser.storage.local.get(preferenceKey))[preferenceKey] as Preference | undefined;
	if (!pref?.active) return;
	if (automatic && !pref.backupOnSave) return;
	const session = (await chrome.storage.session?.get(sessionKey))?.[sessionKey] as (OAuthSession & { sessionId: string }) | undefined;
	const valid = session?.sessionId === pref.sessionId && session;
	return {
		...pref, token: valid ? valid.token : '', expires: valid ? valid.expires : 0,
		renew: (rejected: string) => renewSession(pref, rejected)
	};
}

export function registerDriveMessages(): void {
	browser.runtime.onMessage.addListener((request: unknown, sender) => {
		if (!request || typeof request !== 'object' || !('action' in request) || typeof request.action !== 'string' || !request.action.startsWith('drive:')) return;
		return handle(request as Record<string, any>, sender).catch(error => ({ ok: false, error: error instanceof Error ? error.message : String(error) }));
	});
}

async function handle(request: Record<string, any>, sender: browser.Runtime.MessageSender): Promise<unknown> {
	const extensionPage = sender.url?.startsWith(browser.runtime.getURL(''));
	if (request.action === 'drive:saveXPost') {
		if (sender.frameId !== 0 || !sender.tab || !/^https:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com\//i.test(sender.url || '')) throw new Error('Unsupported X page.');
		const config = await activeDestination();
		if (!config) {
			await browser.tabs.create({ url: browser.runtime.getURL('settings.html?section=general') });
			throw new Error('Connect Google Drive in General settings, then save the post again.');
		}
		return trackSave(request, sender, async progress => {
			await progress('Extracting post and downloading media…');
			const files = await buildXClip(request.post as XPost, fetch, progress);
			await progress(`Uploading ${files.length} file${files.length === 1 ? '' : 's'} to Google Drive…`);
			const names = await uploadOAuthFiles(config, files, fetch, progress);
			return { ok: true, file: names[0], folder: config.folderName, attachments: files.length - 1 };
		});
	}
	if (!extensionPage) throw new Error('Open the extension settings to connect Google Drive.');
	if (request.action === 'drive:backup') {
		const config = await activeDestination(Boolean(request.automatic));
		if (request.automatic && !config?.backupOnSave) return { ok: true, skipped: true };
		if (!config) throw new Error('Connect Google Drive in General settings first.');
		if (typeof request.content !== 'string' || request.content.length > 18 * 1024 * 1024) throw new Error('Invalid or oversized Markdown clip (18 MiB limit).');
		const name = driveNoteName(String(request.name || 'Web clip'));
		return trackSave(request, sender, async progress => {
			await progress('Uploading Markdown to Google Drive…');
			const files = [{ name, blob: new Blob([request.content], { type: 'text/markdown;charset=utf-8' }) }];
			const names = await uploadOAuthFiles(config, files, fetch, progress);
			return { ok: true, file: names[0], folder: config.folderName };
		});
	}
	throw new Error('Unknown Google Drive action.');
}
