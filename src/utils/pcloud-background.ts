import browser from 'webextension-polyfill';
import { exchangePcloudCode, parsePcloudRequest, PcloudDestination, pcloudNoteName, uploadPcloudFiles, verifyPcloudFolder, verifyPcloudRequest, verifyPcloudWebDav } from './pcloud';
import { buildXClip, XPost } from './pcloud-x';

const storageKey = 'pcloudDestination';
const lastSaveKey = 'pcloudLastSave';

async function trackSave(request: Record<string, any>, sender: browser.Runtime.MessageSender, save: (progress: (message: string) => Promise<void>) => Promise<{ ok: true; file: string; folder?: string; attachments?: number }>) {
	const update = async (message: string, state: 'saving' | 'saved' | 'failed') => {
		await browser.storage.local.set({ [lastSaveKey]: { message, state, time: Date.now() } }).catch(() => {});
		if (request.action === 'pcloud:saveXPost' && typeof request.requestId === 'string' && sender.tab?.id !== undefined) {
			await browser.tabs.sendMessage(sender.tab.id, { action: 'pcloud:saveProgress', requestId: request.requestId, message, state }, { frameId: 0 }).catch(() => {});
		}
	};
	// Keep the extension worker active while fetching media and uploading multiple files.
	const keepAlive = setInterval(() => { void browser.runtime.getPlatformInfo().catch(() => {}); }, 15000);
	try {
		await update('Preparing clip…', 'saving');
		const result = await save(message => update(message, 'saving'));
		const folder = result.folder ? result.folder.replace(/\/$/, '') + '/' : '';
		await update(`Saved to pCloud: ${folder}${result.file}`, 'saved');
		return result;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		await update(`pCloud save failed: ${message}`, 'failed');
		throw error;
	} finally { clearInterval(keepAlive); }
}

async function destination(): Promise<PcloudDestination | undefined> {
	return (await browser.storage.local.get(storageKey))[storageKey] as PcloudDestination | undefined;
}

export function registerPcloudMessages(): void {
	browser.runtime.onMessage.addListener((request: unknown, sender) => {
		if (!request || typeof request !== 'object' || !('action' in request) || typeof request.action !== 'string' || !request.action.startsWith('pcloud:')) return;
		return handle(request as Record<string, any>, sender).catch(error => ({ ok: false, error: error instanceof Error ? error.message : String(error) }));
	});
}

async function handle(request: Record<string, any>, sender: browser.Runtime.MessageSender): Promise<unknown> {
	const extensionPage = sender.url?.startsWith(browser.runtime.getURL(''));
	if (request.action === 'pcloud:saveXPost') {
		if (sender.frameId !== 0 || !sender.tab || !/^https:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com\//i.test(sender.url || '')) throw new Error('Unsupported X page.');
		const config = await destination();
		if (!config) {
			await browser.tabs.create({ url: browser.runtime.getURL('settings.html?section=general') });
			throw new Error('Connect pCloud in General settings, then save the post again.');
		}
		return trackSave(request, sender, async progress => {
			await progress('Extracting post and downloading media…');
			const files = await buildXClip(request.post as XPost, fetch, progress);
			await progress(`Uploading ${files.length} file${files.length === 1 ? '' : 's'} to pCloud…`);
			const names = await uploadPcloudFiles(config, files, fetch, progress);
			return { ok: true, file: names[0], folder: 'folderPath' in config ? config.folderPath : undefined, attachments: files.length - 1 };
		});
	}
	if (!extensionPage) throw new Error('Open the extension settings to connect pCloud.');
	if (request.action === 'pcloud:get') {
		const config = await destination();
		if (config?.mode === 'direct') {
			const { token, ...settings } = config;
			return { ok: true, destination: settings };
		}
		if (config?.mode === 'webdav') {
			const { password, ...settings } = config;
			return { ok: true, destination: settings };
		}
		return { ok: true, destination: config };
	}
	if (request.action === 'pcloud:setWebDav') {
		const previous = await destination();
		const username = String(request.username || '').trim();
		const password = String(request.password || '') || (previous?.mode === 'webdav' && previous.username === username ? previous.password : '');
		const config = await verifyPcloudWebDav(username, password, request.region, String(request.folderPath || ''));
		config.backupOnSave = Boolean(request.backupOnSave);
		await browser.storage.local.set({ [storageKey]: config });
		return { ok: true, folder: config.folderPath };
	}
	if (request.action === 'pcloud:setDirect') {
		const previous = await destination();
		let token = String(request.token || '').trim();
		if (request.authorizationCode) {
			token = await exchangePcloudCode(request.region, String(request.clientId || ''), String(request.clientSecret || ''), String(request.authorizationCode));
		} else if (!token && previous?.mode === 'direct') {
			token = previous.token;
		}
		const config = await verifyPcloudFolder(token, request.region, String(request.folderPath || ''));
		config.backupOnSave = Boolean(request.backupOnSave);
		await browser.storage.local.set({ [storageKey]: config });
		return { ok: true, folder: config.folderPath };
	}
	if (request.action === 'pcloud:set') {
		const config = parsePcloudRequest(String(request.link || ''), request.region);
		config.backupOnSave = Boolean(request.backupOnSave);
		await verifyPcloudRequest(config);
		await browser.storage.local.set({ [storageKey]: config });
		return { ok: true };
	}
	if (request.action === 'pcloud:disconnect') {
		await browser.storage.local.remove(storageKey);
		return { ok: true };
	}
	if (request.action === 'pcloud:backup') {
		const config = await destination();
		if (request.automatic && !config?.backupOnSave) return { ok: true, skipped: true };
		if (!config) throw new Error('Connect pCloud in General settings first.');
		if (typeof request.content !== 'string' || request.content.length > 48 * 1024 * 1024) throw new Error('Invalid or oversized Markdown clip.');
		const name = pcloudNoteName(String(request.name || 'Web clip'));
		return trackSave(request, sender, async progress => {
			await progress('Uploading Markdown to pCloud…');
			const names = await uploadPcloudFiles(config, [{ name, blob: new Blob([request.content], { type: 'text/markdown;charset=utf-8' }) }], fetch, progress);
			return { ok: true, file: names[0], folder: 'folderPath' in config ? config.folderPath : undefined };
		});
	}
	throw new Error('Unknown pCloud action.');
}
