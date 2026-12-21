import type { DriveFile, DriveUploadProgress } from './drive';

export const scope = 'https://www.googleapis.com/auth/drive.file';
export const sessionKey = 'driveOAuthSession';
export const preferenceKey = 'driveOAuthSettings';
export interface Grant { token: string; expires: number; renew?: (rejected: string) => Promise<Grant> }
export interface OAuthTarget { client: string; folderId: string; folderName: string; backupOnSave: boolean }
export type OAuthSession = OAuthTarget & Grant;
const reconnect = 'Google Drive sign-in expired. Reconnect in General settings.';

// Register the bare HTTPS origin. Browsers normalize a returned root URL to end in "/".
export function redirectOrigin(): string {
	const url = new URL(chrome.identity.getRedirectURL());
	if (url.protocol !== 'https:') throw new Error('Edge did not provide an HTTPS redirect URI.');
	return url.origin;
}

export function authRequest(client: string, redirect: string, silent?: { email?:string }) {
	if (!/^\d+[-a-zA-Z0-9]*\.apps\.googleusercontent\.com$/.test(client)) throw new Error('Enter the Google Web application client ID, ending in .apps.googleusercontent.com.');
	const state = crypto.randomUUID();
	const params = new URLSearchParams({
		client_id: client, redirect_uri: redirect, response_type: 'token', scope, state, prompt: silent ? 'none' : 'select_account'
	});
	if (silent?.email) params.set('login_hint', silent.email);
	return { state, url: 'https://accounts.google.com/o/oauth2/v2/auth?' + params.toString() };
}

export function parseGrant(callback: string, redirect: string, state: string): Grant {
	const url = new URL(callback);
	const params = new URLSearchParams(url.hash.slice(1));
	url.hash = '';
	const error = params.get('error') || url.searchParams.get('error');
	if (['login_required','consent_required','interaction_required','account_selection_required'].includes(error || '')) throw new Error('Google needs your input. Connect with Google again in General settings.');
	if (error) throw new Error(error === 'access_denied' ? 'Google access was declined.' : 'Google rejected the sign-in. Check the client ID and redirect URI.');
	if (url.href !== new URL(redirect).href || !state || params.get('state') !== state) throw new Error('Unexpected OAuth redirect or state. Try signing in again.');
	const token = params.get('access_token');
	const lifetime = Number(params.get('expires_in'));
	if (!token || !Number.isFinite(lifetime) || lifetime <= 60 || params.get('token_type')?.toLowerCase() !== 'bearer') throw new Error('Google did not return a usable session.');
	if (!params.get('scope')?.split(' ').includes(scope)) throw new Error('Grant permission for the clipper to create Drive files.');
	return { token, expires: Date.now() + Math.min(lifetime, 3600) * 1000 };
}

export function checkGrant(grant?: Grant): asserts grant is Grant {
	if (!grant?.token || !(grant.expires > Date.now() + 30000)) throw new Error(reconnect);
}

const api = 'https://www.googleapis.com/drive/v3/files';
const upload = 'https://www.googleapis.com/upload/drive/v3/files';
const folderMime = 'application/vnd.google-apps.folder';

async function request(grant: Grant, url: string, options: RequestInit, fetcher: typeof fetch, retried = false): Promise<Response> {
	if (grant.renew && (!grant.token || grant.expires <= Date.now() + 30000)) {
		Object.assign(grant, await grant.renew(grant.token));
	}
	checkGrant(grant);
	const headers = new Headers(options.headers);
	headers.set('Authorization', 'Bearer ' + grant.token);
	let response: Response;
	try {
		response = await fetcher(url, { ...options, headers, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(90000) });
	} catch { throw new Error('No Drive response. Check your connection and Drive before retrying.'); }
	if (response.status === 401) {
		if (!grant.renew || retried) throw new Error(reconnect);
		Object.assign(grant, await grant.renew(grant.token));
		// Replay only this rejected request, never the entire batch or a network timeout.
		return request(grant, url, options, fetcher, true);
	}
	if (response.status === 404) throw new Error('Drive could not find this folder or the app lacks access. Try My Drive.');
	if (response.status === 403) throw new Error('Drive denied access. Check that the Drive API is enabled, the account has access, and storage is available.');
	if (!response.ok) throw new Error('Drive returned HTTP ' + response.status + '. Check the destination before retrying.');
	return response;
}

export async function createFolder(grant: Grant, name: string, fetcher = fetch) {
	if (!name.trim() || name.length > 100 || /[\/\\\x00-\x1f]/.test(name)) throw new Error('Enter a single folder name.');
	const response = await request(grant, api + '?fields=id,name', {
		method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name.trim(), mimeType: folderMime })
	}, fetcher);
	const result = await response.json();
	if (!result.id || !result.name) throw new Error('Drive did not confirm folder creation.');
	return { folderId: result.id as string, folderName: result.name as string };
}

async function uploadOne(grant: Grant, folderId: string, file: DriveFile, fetcher: typeof fetch): Promise<string> {
	const type = file.blob.type.split(';')[0] || 'application/octet-stream';
	const metadata = { name: file.name, mimeType: type, parents: [folderId] };
	let reply: Response;
	if (file.blob.size <= 5 * 1024 * 1024) {
		const boundary = 'clip-' + crypto.randomUUID();
		const body = new Blob([
			'--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(metadata),
			'\r\n--' + boundary + '\r\nContent-Type: ' + type + '\r\n\r\n', file.blob, '\r\n--' + boundary + '--\r\n'
		], {type:'multipart/related; boundary=' + boundary});
		reply = await request(grant, upload + '?uploadType=multipart&fields=id,name', { method:'POST', body }, fetcher);
	} else {
		const start = await request(grant, upload + '?uploadType=resumable&fields=id,name', {
			method:'POST', headers: { 'Content-Type':'application/json', 'X-Upload-Content-Type':type, 'X-Upload-Content-Length':String(file.blob.size) },
			body:JSON.stringify(metadata)
		}, fetcher);
		const session = start.headers.get('Location');
		if (!session || !session.startsWith(upload + '?')) throw new Error('Unexpected Google Drive upload location.');
		reply = await request(grant, session, { method:'PUT', body:file.blob, headers:{ 'Content-Type':type } }, fetcher);
	}
	const result = await reply.json();
	if (!result.id || result.name !== file.name) throw new Error('Drive did not confirm ' + file.name + '.');
	return result.name;
}

export async function uploadOAuthFiles(config: OAuthSession, files: DriveFile[], fetcher = fetch, progress?: DriveUploadProgress) {
	if (!files.length || files.some(file => file.blob.size > 18 * 1024 * 1024)) throw new Error('Choose files up to 18 MiB each.');
	const names: string[] = [];
	const order = files.map((_, i) => i).slice(1).concat(0);
	for (const [position, index] of order.entries()) {
		await progress?.('Uploading directly to Drive (' + (position + 1) + '/' + files.length + ')…');
		names[index] = await uploadOne(config, config.folderId, files[index], fetcher);
	}
	return names;
}
