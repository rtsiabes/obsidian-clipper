import browser from 'webextension-polyfill';
import { parsePcloudRequest, PcloudDestination, pcloudNoteName, uploadPcloudFiles, verifyPcloudRequest } from './pcloud';
import { buildXClip, XPost } from './pcloud-x';

const storageKey = 'pcloudDestination';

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
		const files = await buildXClip(request.post as XPost);
		await uploadPcloudFiles(config, files);
		return { ok: true, file: files[0].name, attachments: files.length - 1 };
	}
	if (!extensionPage) throw new Error('Open the extension settings to connect pCloud.');
	if (request.action === 'pcloud:get') return { ok: true, destination: await destination() };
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
		await uploadPcloudFiles(config, [{ name, blob: new Blob([request.content], { type: 'text/markdown;charset=utf-8' }) }]);
		return { ok: true, file: name };
	}
	throw new Error('Unknown pCloud action.');
}
