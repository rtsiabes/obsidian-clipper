export type PcloudRegion = 'us' | 'eu';
export interface PcloudRequestDestination { mode?: 'request'; code: string; region: PcloudRegion; backupOnSave: boolean }
export interface PcloudDirectDestination { mode: 'direct'; token: string; region: PcloudRegion; folderPath: string; folderId: string; backupOnSave: boolean }
export type PcloudDestination = PcloudRequestDestination | PcloudDirectDestination;
export interface PcloudFile { name: string; blob: Blob }

const hosts = { us: 'api.pcloud.com', eu: 'eapi.pcloud.com' };

export function parsePcloudRequest(value: string, region: PcloudRegion): PcloudRequestDestination {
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

async function requestPcloud(destination: PcloudRequestDestination, files: PcloudFile[], fetcher: typeof fetch): Promise<void> {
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

export function verifyPcloudRequest(destination: PcloudRequestDestination, fetcher = fetch): Promise<void> {
	return requestPcloud(destination, [], fetcher);
}

export const defaultPcloudFolder = '/WebArchive';

export function normalizePcloudFolder(value: string): string {
	const parts = value.trim().split('/').filter(Boolean);
	if (!value.trim() || parts.some(part => part === '.' || part === '..' || /[\\\x00-\x1f]/.test(part))) throw new Error('Enter a valid pCloud folder path.');
	return '/' + parts.join('/');
}

function apiUrl(region: PcloudRegion, method: string): URL {
	if (!Object.prototype.hasOwnProperty.call(hosts, region)) throw new Error('Choose your pCloud storage region.');
	return new URL(`https://${hosts[region]}/${method}`);
}

export function pcloudAuthorizationUrl(clientId: string): string {
	if (!/^[a-z0-9_-]{1,200}$/i.test(clientId.trim())) throw new Error('Enter your pCloud app Client ID.');
	const url = new URL('https://my.pcloud.com/oauth2/authorize');
	url.searchParams.set('client_id', clientId.trim());
	url.searchParams.set('response_type', 'code');
	// Without a redirect URI pCloud displays the authorized code for the user to copy.
	return url.href;
}

async function readApiResponse(response: Response, operation: string): Promise<any> {
	if (!response.ok) throw new Error(`pCloud returned HTTP ${response.status} while trying to ${operation}.`);
	const result = await response.json();
	if (result.result !== 0) {
		if (result.result === 1000 || result.result === 2000) throw new Error('pCloud authorization failed. Check the storage region or reconnect your account.');
		if (result.result === 2005) throw new Error('That folder does not exist. Create it in pCloud or choose another folder.');
		throw new Error(`pCloud could not ${operation} (code ${result.result}).`);
	}
	return result;
}

export async function exchangePcloudCode(region: PcloudRegion, clientId: string, clientSecret: string, code: string, fetcher = fetch): Promise<string> {
	const url = apiUrl(region, 'oauth2_token');
	if (!clientId.trim() || !clientSecret.trim() || !code.trim()) throw new Error('Enter the Client ID, Client Secret and authorization code.');
	const body = new URLSearchParams({ client_id: clientId.trim(), client_secret: clientSecret.trim(), code: code.trim() });
	const response = await fetcher(url.href, { method: 'POST', body, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(30000) });
	const result = await readApiResponse(response, 'exchange the authorization code');
	if (typeof result.access_token !== 'string' || !result.access_token) throw new Error('pCloud did not return an access token.');
	return result.access_token;
}

function authorization(token: string): Record<string, string> {
	if (!token || /\s/.test(token)) throw new Error('Enter a valid pCloud OAuth access token.');
	return { Authorization: `Bearer ${token}` };
}

export async function verifyPcloudFolder(token: string, region: PcloudRegion, path: string, fetcher = fetch): Promise<PcloudDirectDestination> {
	const folderPath = normalizePcloudFolder(path);
	const url = apiUrl(region, 'listfolder');
	url.searchParams.set('path', folderPath);
	url.searchParams.set('nofiles', '1');
	const response = await fetcher(url.href, { headers: authorization(token), credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(30000) });
	const result = await readApiResponse(response, 'verify the destination folder');
	const metadata = result.metadata;
	// The string ID preserves full 64-bit folder identifiers which may not fit in a JavaScript number.
	const folderId = typeof metadata?.id === 'string' && /^d\d+$/.test(metadata.id)
		? metadata.id.slice(1)
		: (Number.isSafeInteger(metadata?.folderid) && metadata.folderid >= 0) ? String(metadata.folderid) : '';
	if (metadata?.isfolder !== true || !folderId) throw new Error('pCloud did not return a valid destination folder.');
	return { mode: 'direct', token, region, folderPath, folderId, backupOnSave: false };
}

async function uploadDirect(destination: PcloudDirectDestination, files: PcloudFile[], fetcher: typeof fetch): Promise<string[]> {
	if (!/^\d+$/.test(destination.folderId)) throw new Error('Verify the destination folder again.');
	const url = apiUrl(destination.region, 'uploadfile');
	url.searchParams.set('folderid', destination.folderId);
	url.searchParams.set('nopartial', '1');
	url.searchParams.set('renameifexists', '1');
	const form = new FormData();
	for (const file of files) form.append('file', file.blob, file.name);
	const response = await fetcher(url.href, { method: 'POST', body: form, headers: authorization(destination.token), credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(120000) });
	const result = await readApiResponse(response, 'upload the clip');
	return files.map((file, index) => typeof result.metadata?.[index]?.name === 'string' ? result.metadata[index].name : file.name);
}

export async function uploadPcloudFiles(destination: PcloudDestination, files: PcloudFile[], fetcher = fetch): Promise<string[]> {
	if (!files.length) throw new Error('No files to save.');
	if (destination.mode === 'direct') return uploadDirect(destination, files, fetcher);
	await requestPcloud(destination, files, fetcher);
	return files.map(file => file.name);
}

export function pcloudNoteName(name: string): string {
	const clean = name.replace(/\.md$/i, '').replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').trim().slice(0, 110).replace(/[. ]+$/, '') || 'Web clip';
	return `${clean}.md`;
}
