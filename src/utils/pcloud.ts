export type PcloudRegion = 'us' | 'eu';
export interface PcloudDestination { code: string; region: PcloudRegion; backupOnSave: boolean }
export interface PcloudFile { name: string; blob: Blob }

const hosts = { us: 'api.pcloud.com', eu: 'eapi.pcloud.com' };

export function parsePcloudRequest(value: string, region: PcloudRegion): PcloudDestination {
	let code = value.trim().replace(/&amp;/gi, '&');
	if (!/^[a-z0-9_-]{6,200}$/i.test(code)) {
		let url: URL;
		try { url = new URL(code); } catch { throw new Error('Paste a complete pCloud File Request link.'); }
		if (url.protocol !== 'https:' || url.username || url.password || !/^(?:[a-z0-9-]+\.)*pcloud\.(?:com|link)$/i.test(url.hostname)) {
			throw new Error('Use a pCloud File Request link.');
		}
		const hash = url.hash.slice(1);
		const query = hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : hash;
		code = url.searchParams.get('code') || new URLSearchParams(query).get('code') || '';
	}
	if (!/^[a-z0-9_-]{6,200}$/i.test(code) || !Object.prototype.hasOwnProperty.call(hosts, region)) throw new Error('Invalid File Request link or storage region.');
	return { code, region, backupOnSave: false };
}

async function requestPcloud(destination: PcloudDestination, files: PcloudFile[], fetcher: typeof fetch): Promise<void> {
	const { code, region } = parsePcloudRequest(destination.code, destination.region);
	const url = new URL(`https://${hosts[region]}/${files.length ? 'uploadtolink' : 'showuploadlink'}`);
	const form = new FormData();
	if (files.length) {
		url.searchParams.set('code', code);
		// pCloud File Requests require the uploader's display name.
		url.searchParams.set('names', 'Web Clipper');
		url.searchParams.set('nopartial', '1');
		for (const file of files) form.append('file', file.blob, file.name);
	} else {
		form.set('code', code);
	}
	const response = await fetcher(url.href, { method: 'POST', body: form, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(120000) });
	if (!response.ok) throw new Error(`pCloud returned HTTP ${response.status}.`);
	const result = await response.json();
	if (result.result !== 0) throw new Error(`pCloud rejected the ${files.length ? 'upload' : 'File Request'} (code ${result.result}). Check the link and storage region.`);
}

export function verifyPcloudRequest(destination: PcloudDestination, fetcher = fetch): Promise<void> {
	return requestPcloud(destination, [], fetcher);
}

export function uploadPcloudFiles(destination: PcloudDestination, files: PcloudFile[], fetcher = fetch): Promise<void> {
	if (!files.length) throw new Error('No files to save.');
	return requestPcloud(destination, files, fetcher);
}

export function pcloudNoteName(name: string): string {
	const clean = name.replace(/\.md$/i, '').replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').trim().slice(0, 110).replace(/[. ]+$/, '') || 'Web clip';
	return `${clean}.md`;
}
