import { describe, expect, it, vi } from 'vitest';
import { parsePcloudRequest, uploadPcloudFiles } from './pcloud';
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
