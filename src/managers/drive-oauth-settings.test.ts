// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initializeOAuth } from './drive-oauth-settings';
import { preferenceKey, sessionKey } from '../utils/drive-oauth';

const { local, session } = vi.hoisted(() => ({ local: {} as Record<string, any>, session: {} as Record<string, any> }));
vi.mock('../utils/browser-polyfill', () => ({ default: {storage:{ local: {
	get: async () => local,
	set: async (data: object) => Object.assign(local, data),
	remove: async (keys: string[]) => keys.forEach(key => delete local[key])
}}}}));
const identify = vi.fn(async () => ({permissionId:'person'}));
const createFolder = vi.fn(async () => ({folderId:'new-id',folderName:'Clips'}));
const upload = vi.fn(async () => ['Test.md']);
const silent = vi.fn();
vi.mock('../utils/drive-renewal', () => ({
	identify: () => identify(), silentGrant: () => silent(), renewSession: vi.fn()
}));
vi.mock('../utils/drive-oauth', async importOriginal => ({
	...await importOriginal<typeof import('../utils/drive-oauth')>(),
	createFolder: () => createFolder(),
	uploadOAuthFiles: () => upload()
}));

const el = (id:string) => document.getElementById('oauth-' + id) as HTMLInputElement;
async function click(id:string) {
	expect(el(id).disabled).toBe(false);
	await el(id).onclick!.call(el(id), new MouseEvent('click') as PointerEvent);
}
async function choose(value:string) {
	el('target').value = value;
	await el('target').onchange!.call(el('target'),new Event('change'));
}

describe('Drive settings', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		document.body.innerHTML = readFileSync('src/settings.html','utf8');
		vi.stubGlobal('chrome', { runtime:{}, storage:{session:{
			get: async () => session, set: async (data:object) => Object.assign(session,data),
			remove: async (key:string) => delete session[key]
		}}, identity:{
			getRedirectURL: () => 'https://test.chromiumapp.org/',
			launchWebAuthFlow: ({url}:{url:string}, cb:(response:string)=>void) => {
				const params = new URL(url).searchParams;
				cb(params.get('redirect_uri') + '/#access_token=demo&expires_in=3600&token_type=Bearer&state=' + params.get('state') + '&scope=' + encodeURIComponent(params.get('scope')!));
			}
		}});
		await initializeOAuth();
		el('client').value = '123-example.apps.googleusercontent.com';
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		for (const key of Object.keys(local)) delete local[key];
		for (const key of Object.keys(session)) delete session[key];
	});
	it('activates immediately on login and runs tests only from the separate panel',async () => {
		expect(el('use')).toBeNull();
		expect(el('tests').contains(el('test')) && el('tests').contains(el('renew'))).toBe(true);
		expect(el('tests').hasAttribute('open')).toBe(false);
		await click('login');
		expect(local[preferenceKey]).toMatchObject({active:true,folderId:'root',backupOnSave:false});
		expect(local[preferenceKey]).not.toHaveProperty('token');
		expect(session[sessionKey].token).toBe('demo');
		expect(upload).not.toHaveBeenCalled();
		expect(silent).not.toHaveBeenCalled();
		await click('renew');
		expect(silent).toHaveBeenCalledOnce();
		await click('test');
		expect(upload).toHaveBeenCalledOnce();
		await click('reset');
		expect(local[preferenceKey]).toBeUndefined();
		expect(session[sessionKey]).toBeUndefined();
	});
	it('uses a new folder selected before sign-in and persists later changes',async () => {
		await choose('new');
		await click('login');
		expect(createFolder).toHaveBeenCalledOnce();
		expect(local[preferenceKey].folderId).toBe('new-id');
		await choose('root');
		expect(local[preferenceKey].folderId).toBe('root');
		await choose('reuse');
		expect(local[preferenceKey].folderId).toBe('new-id');
		el('backup').checked = true;
		await el('backup').onchange!.call(el('backup'),new Event('change'));
		expect(local[preferenceKey].backupOnSave).toBe(true);
		expect(upload).not.toHaveBeenCalled();
	});
	it('keeps the original destination until folder creation succeeds',async () => {
		await click('login');
		await choose('new');
		expect(createFolder).not.toHaveBeenCalled();
		createFolder.mockRejectedValueOnce(new Error('Denied'));
		await click('create');
		expect(local[preferenceKey].folderId).toBe('root');
		await click('create');
		expect(local[preferenceKey].folderId).toBe('new-id');
		expect(upload).not.toHaveBeenCalled();
	});
});
