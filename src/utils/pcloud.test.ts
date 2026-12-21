import { describe, expect, it, vi } from 'vitest';
import { defaultPcloudFolder, exchangePcloudCode, normalizePcloudFolder, parsePcloudRequest, pcloudAuthorizationUrl, uploadPcloudFiles, verifyPcloudFolder, verifyPcloudWebDav } from './pcloud';
import { buildXClip, XPost } from './pcloud-x';

describe('pCloud File Request backup', () => {
	it('accepts the current pCloud fragment URL and preserves the complete Markdown upload', async () => {
		const destination = parsePcloudRequest('https://u.pcloud.com/#/puplink?code=Example1234', 'us');
		const upload = vi.fn(async (address: string, options: RequestInit) => {
			const url = new URL(address);
			expect(url.pathname).toBe('/uploadtolink');
			expect(url.searchParams.get('code')).toBe('Example1234');
			expect(url.searchParams.get('names')).toBe('Web Clipper');
			const files = (options.body as FormData).getAll('file') as File[];
			expect(files[0].name).toBe('Article.md');
			expect(await files[0].text()).toBe('---\ntitle: Article\n---\n\nContent');
			return new Response(JSON.stringify({ result: 0 }));
		});
		await uploadPcloudFiles(destination, [{ name: 'Article.md', blob: new Blob(['---\ntitle: Article\n---\n\nContent']) }], upload as typeof fetch);
		expect(upload).toHaveBeenCalledOnce();
	});

	it('writes the visible main and quoted X posts with independently readable media attachments', async () => {
		const post: XPost = {
			id: '222', url: 'https://x.com/author/status/222', handle: 'author', text: 'Visible main preview', truncated: true,
			links: ['https://example.com/'], media: [{ type: 'photo', url: 'https://pbs.twimg.com/media/main.png', alt: 'Main photo' }],
			quote: { id: '333', url: 'https://x.com/quote/status/333', handle: 'quote', text: 'Visible quoted preview', links: [], media: [{ type: 'video', url: 'blob:https://x.com/video', poster: 'https://pbs.twimg.com/media/preview.png' }] }
		};
		const fetcher = vi.fn(async () => new Response(new Uint8Array([137, 80, 78, 71]), { headers: { 'content-type': 'image/png' } }));
		const files = await buildXClip(post, fetcher as typeof fetch);
		const markdown = await files[0].blob.text();
		expect(files).toHaveLength(3);
		expect(markdown).toContain('Visible main preview');
		expect(markdown).toContain('Visible quoted preview');
		expect(markdown).toContain('Visible preview');
		expect(markdown).toContain(files[1].name);
		expect(markdown).toContain(files[2].name);
		expect(markdown).toContain('Video on X');
		expect(fetcher).toHaveBeenCalledTimes(2);
	});
});

describe('direct pCloud folder upload', () => {
	it('defaults to WebArchive and validates a configurable nested destination without losing the folder ID', async () => {
		expect(defaultPcloudFolder).toBe('/WebArchive');
		expect(normalizePcloudFolder('Obsidian/Vault/Clippings/')).toBe('/Obsidian/Vault/Clippings');
		expect(() => normalizePcloudFolder('/Obsidian/../Other')).toThrow();
		const fetcher = vi.fn(async (address: string, options: RequestInit) => {
			const url = new URL(address);
			expect(url.origin).toBe('https://api.pcloud.com');
			expect(url.pathname).toBe('/listfolder');
			expect(url.searchParams.get('path')).toBe('/Obsidian/Vault/Clippings');
			expect(options.headers).toEqual({ Authorization: 'Bearer ExampleAccessToken' });
			return new Response(JSON.stringify({ result: 0, metadata: { isfolder: true, id: 'd9007199254740993' } }));
		});
		const destination = await verifyPcloudFolder('ExampleAccessToken', 'us', 'Obsidian/Vault/Clippings', fetcher as typeof fetch);
		expect(destination.folderId).toBe('9007199254740993');
		expect(destination.folderPath).toBe('/Obsidian/Vault/Clippings');
		const upload = vi.fn(async (address: string, options: RequestInit) => {
			const url = new URL(address);
			expect(url.pathname).toBe('/uploadfile');
			expect(url.searchParams.get('folderid')).toBe(destination.folderId);
			expect(url.searchParams.get('renameifexists')).toBe('1');
			expect(url.searchParams.get('names')).toBeNull();
			expect(url.searchParams.get('code')).toBeNull();
			expect(options.headers).toEqual({ Authorization: 'Bearer ExampleAccessToken' });
			const files = (options.body as FormData).getAll('file') as File[];
			expect(await files[0].text()).toBe('Markdown clip');
			return new Response(JSON.stringify({ result: 0, metadata: [{ name: 'Article (2).md' }] }));
		});
		expect(await uploadPcloudFiles(destination, [{ name: 'Article.md', blob: new Blob(['Markdown clip']) }], upload as typeof fetch)).toEqual(['Article (2).md']);
	});

	it('uses the official authorization code flow without storing the app secret in the URL', async () => {
		const authorize = new URL(pcloudAuthorizationUrl('ExampleClient'));
		expect(authorize.origin).toBe('https://my.pcloud.com');
		expect(authorize.searchParams.get('response_type')).toBe('code');
		expect(authorize.searchParams.get('client_id')).toBe('ExampleClient');
		expect(authorize.searchParams.has('redirect_uri')).toBe(false);
		const fetcher = vi.fn(async (address: string, options: RequestInit) => {
			expect(address).toBe('https://eapi.pcloud.com/oauth2_token');
			expect((options.body as URLSearchParams).get('client_secret')).toBe('ExampleSecret');
			expect((options.body as URLSearchParams).get('code')).toBe('ExampleCode');
			return new Response(JSON.stringify({ result: 0, access_token: 'ExampleToken' }));
		});
		expect(await exchangePcloudCode('eu', 'ExampleClient', 'ExampleSecret', 'ExampleCode', fetcher as typeof fetch)).toBe('ExampleToken');
	});
});

describe('pCloud WebDAV', () => {
	it('verifies the folder and uploads directly with Basic authorization, preserving attachments and handling note conflicts', async () => {
		const verify = vi.fn(async (address: string, options: RequestInit) => {
			expect(address).toBe('https://ewebdav.pcloud.com/Obsidian/Vault/Clippings%20%26%20Notes/');
			expect(options.method).toBe('PROPFIND');
			expect(new Headers(options.headers).get('Authorization')).toBe('Basic ' + btoa('person@example.com:example:password'));
			expect(new Headers(options.headers).get('Depth')).toBe('0');
			return new Response('<D:multistatus xmlns:D="DAV:"><D:response><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response></D:multistatus>', { status: 207 });
		});
		const destination = await verifyPcloudWebDav('person@example.com', 'example:password', 'eu', '/Obsidian/Vault/Clippings & Notes', verify as typeof fetch);
		const uploads: string[] = [];
		const upload = vi.fn(async (address: string, options: RequestInit) => {
			const name = decodeURIComponent(new URL(address).pathname.split('/').pop()!);
			uploads.push(name);
			expect(options.method).toBe('PUT');
			expect(new Headers(options.headers).get('If-None-Match')).toBe('*');
			expect(options.redirect).toBe('error');
			return new Response(null, { status: name === 'Note.md' ? 412 : 201 });
		});
		expect(await uploadPcloudFiles(destination, [{ name: 'Note.md', blob: new Blob(['![image](photo.png)']) }, { name: 'photo.png', blob: new Blob(['image']) }], upload as typeof fetch)).toEqual(['Note (2).md', 'photo.png']);
		expect(uploads).toEqual(['photo.png', 'Note.md', 'Note (2).md']);
	});

	it('reports rejected authorization and missing folders before saving credentials', async () => {
		const rejected = vi.fn(async () => new Response(null, { status: 401 }));
		await expect(verifyPcloudWebDav('user@example.com', 'secret', 'us', '/WebArchive', rejected as typeof fetch)).rejects.toThrow('authorization failed');
		const missing = vi.fn(async () => new Response(null, { status: 404 }));
		await expect(verifyPcloudWebDav('user@example.com', 'secret', 'us', '/WebArchive', missing as typeof fetch)).rejects.toThrow('does not exist');
	});

	it('reports a WebDAV upload timeout with the filename and emits progress before uploading', async () => {
		const destination = { mode: 'webdav' as const, username: 'user@example.com', password: 'secret', region: 'us' as const, folderPath: '/WebArchive', backupOnSave: false };
		const upload = vi.fn(async () => { throw new DOMException('Timeout', 'TimeoutError'); });
		const progress = vi.fn();
		await expect(uploadPcloudFiles(destination, [{ name: 'Note.md', blob: new Blob(['text']) }], upload as typeof fetch, progress)).rejects.toThrow('timed out uploading Note.md');
		expect(progress).toHaveBeenCalledWith('Uploading Markdown (1/1)…');
	});
});
