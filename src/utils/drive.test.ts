import { describe, expect, it, vi } from 'vitest';
import { buildXClip, XPost } from './drive-x';

describe('Drive X clips', () => {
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

import { driveNoteName } from './drive';

it('normalizes note names for Drive', () => {
	expect(driveNoteName('Name/with:punctuation.md')).toBe('Name with punctuation.md');
	expect(driveNoteName('  ')).toBe('Web clip.md');
});
