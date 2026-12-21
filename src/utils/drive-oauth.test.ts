import { describe, expect, it, vi } from 'vitest';
import { authRequest, parseGrant, scope, createFolder, uploadOAuthFiles } from './drive-oauth';

const client = '123-test.apps.googleusercontent.com';
const redirect = 'https://example.chromiumapp.org';
const config = { client, folderId:'abc', folderName:'Clips', token:'test-session', expires: Date.now()+3600000, backupOnSave:false };
const note = { name:'Test.md', blob:new Blob(['# Hello 🌎'], { type:'text/markdown' }) };
describe('Drive OAuth prototype', () => {
	it('only requests drive.file and binds the callback to the initiating request', () => {
		const {url,state} = authRequest(client,redirect);
		const params = new URL(url).searchParams;
		expect(params.get('scope')).toBe(scope);
		expect(params.get('redirect_uri')).toBe(redirect);
		expect(params.get('client_secret')).toBeNull();
		expect(authRequest(client,redirect).state).not.toBe(state);
		const callback = redirect + '#access_token=example&state=' + state + '&expires_in=3600&token_type=Bearer&scope=' + encodeURIComponent(scope);
		expect(parseGrant(callback,redirect,state).token).toBe('example');
		expect(parseGrant(callback.replace('#','/#'),redirect,state).token).toBe('example');
		expect(() => parseGrant(callback.replace('#','/google#'),redirect,state)).toThrow('redirect');
		expect(() => parseGrant(callback.replace('#','.invalid/#'),redirect,state)).toThrow('redirect');
		expect(() => parseGrant(callback,redirect,'wrong')).toThrow('state');
		expect(() => parseGrant(callback,redirect+'/other',state)).toThrow('redirect');
		expect(() => parseGrant(callback.replace('drive.file','drive'),redirect,state)).toThrow('permission');
		expect(() => parseGrant(redirect+'?error=access_denied',redirect,state)).toThrow('declined');
		expect(() => authRequest('not a client',redirect)).toThrow('client ID');
	});
	it('creates a single folder on explicit request', async () => {
		const fetcher = vi.fn(async (_url:string, options:RequestInit) => {
			expect(JSON.parse(String(options.body))).toEqual({name:'Clips',mimeType:'application/vnd.google-apps.folder'});
			return Response.json({id:'abc',name:'Clips'});
		});
		expect(await createFolder(config,'Clips',fetcher as typeof fetch)).toEqual({folderId:'abc',folderName:'Clips'});
		await expect(createFolder(config,'foo/bar',fetcher as typeof fetch)).rejects.toThrow('single folder');
		expect(fetcher).toHaveBeenCalledTimes(1);
	});
	it('keeps tokens out of URLs and sends media before Markdown to the chosen parent', async () => {
		const names:string[] = [];
		const fetcher = vi.fn(async (url:string, options:RequestInit) => {
			expect(url).toContain('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart');
			expect(url).not.toContain(config.token);
			expect(options.redirect).toBe('error');
			expect(new Headers(options.headers).get('Authorization')).toBe('Bearer '+config.token);
			const body = options.body as Blob;
			const text = await body.text();
			const meta = JSON.parse(text.split('\r\n')[3]);
			expect(meta.parents).toEqual(['abc']);
			if (meta.name === note.name) expect(text).toContain('# Hello 🌎');
			names.push(meta.name);
			return Response.json({id:'id',name:meta.name});
		});
		const result = await uploadOAuthFiles(config,[note,{name:'pic.png',blob:new Blob(['pic'],{type:'image/png'})}],fetcher as typeof fetch);
		expect(names).toEqual(['pic.png','Test.md']);
		expect(result).toEqual(['Test.md','pic.png']);
	});
	it('uses a Drive upload session for larger videos and rejects unrelated session hosts', async () => {
		const file = {name:'movie.mp4',blob:new Blob([new Uint8Array(6*1024*1024)],{type:'video/mp4'})};
		const location='https://www.googleapis.com/upload/drive/v3/files?upload_id=123';
		const start = (location:string) => new Response(null,{headers:{Location:location}});
		const fetcher=vi.fn().mockResolvedValueOnce(start(location)).mockResolvedValueOnce(Response.json({id:'123',name:file.name}));
		await uploadOAuthFiles(config,[file],fetcher);
		expect(fetcher.mock.calls[1][0]).toBe(location);
		expect(fetcher.mock.calls[1][1].method).toBe('PUT');
		const other=vi.fn().mockResolvedValueOnce(start('https://other.example.com/'));
		await expect(uploadOAuthFiles(config,[file],other)).rejects.toThrow('Unexpected');
		expect(other).toHaveBeenCalledTimes(1);
	});
	it('stops on expired and rejected grants', async () => {
		const fetcher = vi.fn(async () => new Response(null,{status:401}));
		await expect(uploadOAuthFiles({...config,expires:0},[note],fetcher)).rejects.toThrow('expired');
		expect(fetcher).not.toHaveBeenCalled();
		await expect(uploadOAuthFiles(config,[note],fetcher)).rejects.toThrow('expired');
		expect(fetcher).toHaveBeenCalledTimes(1);
	});
});

import { renewSession, silentGrant } from './drive-renewal';
import { afterEach } from 'vitest';
import { preferenceKey, sessionKey } from './drive-oauth';

describe('silent renewal', () => {
	const account = { permissionId:'original', email:'example@example.com' };
	const pref = {client, folderId:'abc', folderName:'Clips', backupOnSave:true, sessionId:'one', active:true, account};
	afterEach(() => vi.unstubAllGlobals());

	function mockGoogle(id = 'original') {
		const set = vi.fn();
		const launchWebAuthFlow = vi.fn(({url,interactive}, callback) => {
			expect(interactive).toBe(false);
			const params = new URL(url).searchParams;
			expect(params.get('prompt')).toBe('none');
			expect(params.get('redirect_uri')).toBe(redirect);
			expect(params.get('login_hint')).toBe(account.email);
			expect(params.get('scope')).toBe(scope);
			callback(redirect+'/#access_token=new&expires_in=3600&token_type=Bearer&scope='+encodeURIComponent(scope)+'&state='+params.get('state'));
		});
		vi.stubGlobal('chrome', {runtime:{}, identity:{getRedirectURL:(path = '')=>redirect+'/'+path,launchWebAuthFlow},
			storage:{session:{get:async()=>({}),set},local:{get:async()=>({[preferenceKey]:pref})}}});
		vi.stubGlobal('fetch',vi.fn(async()=>Response.json({user:{permissionId:id}})));
		return {set,launchWebAuthFlow};
	}
	it('renews once for simultaneous saves after browser restart and only writes session storage', async () => {
		const {set,launchWebAuthFlow} = mockGoogle();
		const grants = await Promise.all([renewSession(pref,''),renewSession(pref,'')]);
		expect(grants[0].token).toBe('new');
		expect(set.mock.calls[0][0][sessionKey].token).toBe('new');
		expect(launchWebAuthFlow).toHaveBeenCalledTimes(1);
	});
	it('rejects a different account before any upload or session change', async () => {
		const {set} = mockGoogle('other');
		const upload = vi.fn();
		await expect(uploadOAuthFiles({...config,expires:0,renew:token=>renewSession(pref,token)},[note],upload)).rejects.toThrow('different account');
		expect(upload).not.toHaveBeenCalled();
		expect(set).not.toHaveBeenCalled();
	});
	it('asks to reconnect when Edge cannot authorize without interaction', async () => {
		const {launchWebAuthFlow}=mockGoogle();
		launchWebAuthFlow.mockImplementationOnce((_options,cb)=>cb(undefined));
		await expect(silentGrant(client,account)).rejects.toThrow('Silent sign-in unavailable');
		expect(launchWebAuthFlow).toHaveBeenCalledTimes(1);
	});
	it('renews before uploading expired sessions', async () => {
		const renew = vi.fn(async()=>({token:'renewed',expires:Date.now()+3600000}));
		const upload = vi.fn(async (_:string,init:RequestInit)=>{
			expect(new Headers(init.headers).get('Authorization')).toBe('Bearer renewed');
			return Response.json({id:'1',name:note.name});
		});
		await uploadOAuthFiles({...config,expires:0,renew},[note],upload as typeof fetch);
		expect(renew).toHaveBeenCalledTimes(1);
		expect(upload).toHaveBeenCalledTimes(1);
	});
	it('retries only the rejected note without replaying media', async () => {
		const renew=vi.fn(async()=>({token:'new',expires:Date.now()+3600000}));
		const upload=vi.fn().mockResolvedValueOnce(Response.json({id:'1',name:'pic.jpg'}))
			.mockResolvedValueOnce(new Response(null,{status:401})).mockResolvedValueOnce(Response.json({id:'2',name:note.name}));
		await uploadOAuthFiles({...config,renew},[note,{name:'pic.jpg',blob:new Blob(['pic'])}],upload);
		expect(upload).toHaveBeenCalledTimes(3);
		expect(upload.mock.calls[1][1].body).toBe(upload.mock.calls[2][1].body);
		expect(upload.mock.calls[2][1].headers.get('Authorization')).toBe('Bearer new');
	});
	it('never loops on 401 or replays uncertain network failures', async () => {
		const renew=vi.fn(async()=>({token:'new',expires:Date.now()+3600000}));
		const denied=vi.fn(async()=>new Response(null,{status:401}));
		await expect(uploadOAuthFiles({...config,renew},[note],denied)).rejects.toThrow('expired');
		expect(denied).toHaveBeenCalledTimes(2);
		const timeout=vi.fn(async()=>{throw new TypeError('timeout')});
		await expect(uploadOAuthFiles({...config,renew},[note],timeout)).rejects.toThrow('No Drive response');
		expect(timeout).toHaveBeenCalledTimes(1);
		expect(renew).toHaveBeenCalledTimes(1);
	});
});
